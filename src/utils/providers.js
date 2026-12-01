/**
 * 地图厂商注册表（T2.1 / T2.4 / T2.5 已实现，T2.2 真机结论待回填）
 *
 * 设计约束（对应 docs/todo-v3.md 前提 2 / 4 / 5）：
 * - 加一家只加对象，不改任何调用方 → 所有厂商差异必须封装在本文件内
 * - 候选永远全列：不做已装应用预检测，未装的那家由唤起失败兜底
 * - scheme 唤起不需要任何开发者 key；src / sourceApplication / referer 只是来源标识字符串
 * - 坐标统一按 provider.coord 声明的坐标系转换后再喂给该家（调用方不自己做转换）
 *
 * 三家对照（下表属「文档值」，参数名与经纬度顺序按各家官方文档拼，
 * **真机逐家跑通前不得当作已验证事实** —— 见 T2.2）：
 *
 * | 厂商 | Android 包名              | scheme                    | 坐标系 | 起点参数              | 终点参数                   | 方式参数            | 经纬度顺序      |
 * |------|---------------------------|---------------------------|--------|-----------------------|----------------------------|---------------------|-----------------|
 * | 百度 | com.baidu.BaiduMap        | baidumap://map/direction  | bd09   | origin=name:x\|latlng | destination=name:x\|latlng | mode=driving...     | lat,lng（纬度在前）|
 * | 高德 | com.autonavi.minimap      | amapuri://route/plan/     | gcj02  | sname/slat/slon       | dname/dlat/dlon            | t=0驾车 1公交 2步行 3骑行 | lat/lon 拆成两个参数 |
 * | 腾讯 | com.tencent.map           | qqmap://map/routeplan     | gcj02  | from/fromcoord        | to/tocoord                 | type=drive/bus/walk | lat,lng（纬度在前）|
 *
 * 官方文档：
 * - 百度 URI API《路线规划》 https://lbsyun.baidu.com/index.php?title=webapi/uri/api-direction
 * - 高德 URI API             https://lbs.amap.com/api/amap-mobile/guide/android/route
 * - 腾讯 URI API             https://lbs.qq.com/webApi/uriV1/uri-guide/uri-route
 *
 * ⚠ 本文件可被 Node 直接 import（断言依赖这点）：
 *   所有 uni / plus / document 调用都关在函数体内且被条件编译注释包裹，模块顶层零副作用。
 *   断言只调 direction / marker / webFallback / buildSheetItems 这些纯拼接函数，
 *   不要调 openMapPicker —— 它在 Node 里会因 uni 未定义而抛错。
 */

import { convert } from './transform.js'
import { URI_SRC } from './constants.js'

/** 内部统一基准：现有链路（百度检索 + 百度静态图）产出 BD09，改动源时只改这一行 */
export const CANONICAL_COORD = 'bd09'

/** 唤起成功判定超时：这段时间内页面没切到后台，就认为目标 App 不存在，走网页兜底 */
const LAUNCH_TIMEOUT = 1200

/** 记住上次成功唤起的那家；只由「真的切出去了」这一条路径写入 */
const LAST_KEY = 'map_last_provider'

/** 出行方式中文名，用于弹层降级文案与标题 */
export const MODE_LABEL = {
	driving: '自驾',
	transit: '公交',
	walking: '步行',
	ride: '骑行'
}

/** 连点卡片防重复弹出；在 showActionSheet 的 complete 里复位 */
let sheetOpen = false

/**
 * 出行方式映射表。各家枚举不等价，缺项时按 fallback 降级并在文案里说明（T2.5）。
 * 值属「文档值」，真机确认后请回填结论。
 * ⚠ fallback 必须填**内部 mode 键**（walking），不是某家的枚举值（walk）。
 * 写成 'walk' 的后果已实际踩过：resolveMode 返回 'walk' 再去查 MODE_MAP.walk 得 undefined，
 * 于是回退成 driving —— 用户选了骑行、文案写着按步行，**跳过去却是驾车**，全程无报错。
 * MODE_LABEL[fb] 也会跟着变成 undefined。
 */
export const MODE_MAP = {
	driving: { baidu: 'driving', amap: '0', qqmap: 'drive' },
	transit: { baidu: 'transit', amap: '1', qqmap: 'bus' },
	walking: { baidu: 'walking', amap: '2', qqmap: 'walk' },
	ride: { baidu: 'riding', amap: '3', qqmap: null, fallback: 'walking' }
}

/** 高德网页版 navigation 的 mode 与 scheme 的 t 是两套枚举，单独列 */
const AMAP_WEB_MODE = { driving: 'car', transit: 'bus', walking: 'walk', ride: 'ride' }

const enc = encodeURIComponent

/**
 * 内部工具：把 {lng,lat} 按该家所需坐标系转换后输出「纬度在前」的字符串。
 * 6 位小数约 0.1m，再多就是无意义噪声。
 * 用固定 id 而不是 this.id —— 对象方法可能被解构调用，this 会丢（lab 页踩过同类坑）。
 */
function latlng(point, providerId) {
	const c = toProviderCoord(point, providerId)
	return `${c.lat.toFixed(6)},${c.lng.toFixed(6)}`
}

/** 内部工具：取该家某方式的实际枚举，未知方式统一回退驾车而不是抛错（卡片不该因脏 mode 白屏） */
function modeEnum(providerId, mode) {
	const entry = MODE_MAP[mode] || MODE_MAP.driving
	return entry[providerId]
}

/** 入参守卫：poi 缺 name 或缺数字坐标时给明确错误，不要让 NaN 拼进 URL */
function needPoint(p, who) {
	if (!p || typeof p.lng !== 'number' || typeof p.lat !== 'number' || !isFinite(p.lng) || !isFinite(p.lat)) {
		throw new Error(`${who}: 目的地坐标非法，需为 { name, lng, lat } 数字（当前 ${JSON.stringify(p)}）`)
	}
	return p
}

/**
 * 厂商注册表。加一家 = 加一个对象，调用方（map-card / openMapPicker）一行不改。
 * direction / marker / webFallback 均返回 URL 字符串，纯函数、不碰 uni。
 */
export const PROVIDERS = [
	{
		id: 'baidu',
		name: '百度地图',
		coord: 'bd09',
		pkgName: 'com.baidu.BaiduMap',
		supportedModes: ['driving', 'transit', 'walking', 'ride'],
		/**
		 * 路线规划 scheme。迁自 src/utils/mapJump.js 的 buildDirectionUri（那条已真机验证过），
		 * 差别是这里坐标先过 toProviderCoord —— baidu 是 bd09→bd09，等值直通。
		 */
		direction({ to, from, mode = 'driving' }) {
			needPoint(to, 'baidu.direction')
			const dest = `name:${enc(to.name)}|latlng:${latlng(to, 'baidu')}`
			const org = from && from.name
				? `origin=name:${enc(from.name)}|latlng:${latlng(from, 'baidu')}&`
				: ''
			return `baidumap://map/direction?${org}destination=${dest}&mode=${modeEnum('baidu', mode)}&coord_type=bd09ll&src=${URI_SRC}`
		},
		marker({ to }) {
			needPoint(to, 'baidu.marker')
			return `baidumap://map/marker?location=${latlng(to, 'baidu')}`
				+ `&title=${enc(to.name)}&content=${enc(to.address || '')}&coord_type=bd09ll&src=${URI_SRC}`
		},
		webFallback({ to, from, mode = 'driving' }) {
			needPoint(to, 'baidu.webFallback')
			const dest = `name:${enc(to.name)}|latlng:${latlng(to, 'baidu')}`
			const org = from && from.name
				? `origin=name:${enc(from.name)}|latlng:${latlng(from, 'baidu')}&`
				: ''
			// output=html 是百度 Web 服务 URI 的固定写法，免 key（有 key 也只是提配额）
			return `https://api.map.baidu.com/direction?${org}destination=${dest}&mode=${modeEnum('baidu', mode)}&coord_type=bd09ll&output=html&src=${URI_SRC}`
		}
	},
	{
		id: 'amap',
		name: '高德地图',
		coord: 'gcj02',
		pkgName: 'com.autonavi.minimap',
		supportedModes: ['driving', 'transit', 'walking', 'ride'],
		direction({ to, from, mode = 'driving' }) {
			needPoint(to, 'amap.direction')
			const d = toProviderCoord(to, 'amap')
			// dev=0 声明传入已是 GCJ02；漏掉它高德会再偏一次，症状与「转换函数写错」一模一样
			let u = `amapuri://route/plan/?sourceApplication=${enc(URI_SRC)}`
				+ `&dname=${enc(to.name)}&dlat=${d.lat.toFixed(6)}&dlon=${d.lng.toFixed(6)}`
				+ `&dev=0&t=${modeEnum('amap', mode)}`
			if (from && from.name) {
				const f = toProviderCoord(from, 'amap')
				// 高德起终点是四个独立参数，不是百度那种 name|latlng 复合值
				u += `&sname=${enc(from.name)}&slat=${f.lat.toFixed(6)}&slon=${f.lng.toFixed(6)}`
			}
			return u
		},
		marker({ to }) {
			needPoint(to, 'amap.marker')
			const c = toProviderCoord(to, 'amap')
			return `amapuri://viewMap?sourceApplication=${enc(URI_SRC)}&poiname=${enc(to.name)}`
				+ `&lat=${c.lat.toFixed(6)}&lon=${c.lng.toFixed(6)}&dev=0`
		},
		webFallback({ to, from, mode = 'driving' }) {
			needPoint(to, 'amap.webFallback')
			const d = toProviderCoord(to, 'amap')
			// uri.amap.com 是「经度在前」，与 scheme 的 dlat/dlon 顺序相反 —— 最容易写错的一处
			const org = from && from.name
				? (() => { const f = toProviderCoord(from, 'amap'); return `&from=${f.lng.toFixed(6)},${f.lat.toFixed(6)},${enc(from.name)}` })()
				: ''
			return `https://uri.amap.com/navigation?to=${d.lng.toFixed(6)},${d.lat.toFixed(6)},${enc(to.name)}`
				+ `${org}&mode=${AMAP_WEB_MODE[mode] || AMAP_WEB_MODE.driving}&coordinate=gaode&callnative=0&src=${URI_SRC}`
		}
	},
	{
		id: 'qqmap',
		name: '腾讯地图',
		coord: 'gcj02',
		pkgName: 'com.tencent.map',
		// 腾讯路线规划无骑行，ride 由 resolveMode 降为 walk，并在弹层文案里说明（T2.5）
		supportedModes: ['driving', 'transit', 'walking'],
		direction({ to, from, mode = 'driving' }) {
			needPoint(to, 'qqmap.direction')
			const t = modeEnum('qqmap', resolveMode('qqmap', mode).mode)
			let u = `qqmap://map/routeplan?type=${t}&to=${enc(to.name)}&tocoord=${latlng(to, 'qqmap')}`
			if (from && from.name) {
				u = `qqmap://map/routeplan?type=${t}&from=${enc(from.name)}&fromcoord=${latlng(from, 'qqmap')}`
					+ `&to=${enc(to.name)}&tocoord=${latlng(to, 'qqmap')}`
			}
			// referer 在 scheme 里是来源标识，不是密钥
			return `${u}&referer=${enc(URI_SRC)}`
		},
		marker({ to }) {
			needPoint(to, 'qqmap.marker')
			return `qqmap://map/geocoder?coord=${latlng(to, 'qqmap')}&referer=${enc(URI_SRC)}`
		},
		webFallback({ to, mode = 'driving' }) {
			needPoint(to, 'qqmap.webFallback')
			// ⚠ 待 T0.2 实测：apis.map.qq.com/uri/v1 的 referer 要求是**开发者 key**，
			// 与 scheme 不同。若实测无 key 打不开，把本行整体换成官网首页：
			//   return `https://map.qq.com/`
			return `https://apis.map.qq.com/uri/v1/routeplan?type=${modeEnum('qqmap', resolveMode('qqmap', mode).mode)}`
				+ `&to=${enc(to.name)}&tocoord=${latlng(to, 'qqmap')}&referer=${enc(URI_SRC)}`
		}
	}
]

/**
 * 把内部坐标转成某家要求的坐标系（已实现，这是分派不是算法）
 * @param {{lng:number,lat:number}} point 内部基准坐标
 * @param {string} providerId
 */
export function toProviderCoord(point, providerId) {
	const p = findProvider(providerId)
	return convert(point, CANONICAL_COORD, p.coord)
}

export function findProvider(id) {
	const p = PROVIDERS.find(x => x.id === id)
	if (!p) throw new Error(`未知地图提供方: ${id}`)
	return p
}

/**
 * 某家实际能用的出行方式（T2.5）：不支持则按 MODE_MAP[mode].fallback 降级。
 * @returns {{mode:string, degraded:boolean}} mode 为该家可用的键
 */
export function resolveMode(providerId, mode) {
	const p = findProvider(providerId)
	if (p.supportedModes.includes(mode)) return { mode, degraded: false }
	// 该家不支持 → 用降级方式；没有声明 fallback 就落到步行（三家都有步行）
	const fb = (MODE_MAP[mode] || {}).fallback || 'walking'
	return { mode: fb, degraded: true }
}

/** 上次使用的那家排到最前；其余保持 PROVIDERS 原序。候选数量恒等于三家（不筛不置灰） */
function orderedProviders(lastUsedId) {
	const hit = PROVIDERS.filter(p => p.id === lastUsedId)
	return hit.concat(PROVIDERS.filter(p => p.id !== lastUsedId))
}

/** 弹层最后一项的文案：不对应任何厂商，只开网页 */
export const WEB_ITEM_LABEL = '用网页版打开'

/**
 * 弹层的单一真相源：一行 = 一个候选，id 与 label 同一次生成。
 * 必须共用这里，不要在 buildSheetItems / buildSheetIds 各排一次序 ——
 * 分两处写就会出「文案显示高德、点下去跳腾讯」这种不报错的错（本轮已实际踩过）。
 */
function sheetRows(lastUsedId, mode) {
	return orderedProviders(lastUsedId).map(p => {
		let label = p.name
		if (p.id === lastUsedId) label += '（上次使用）'
		if (mode && !p.supportedModes.includes(mode)) {
			const fb = resolveMode(p.id, mode).mode
			label += `（不支持${MODE_LABEL[mode]}，按${MODE_LABEL[fb]}打开）`
		}
		return { id: p.id, label }
	}).concat([{ id: null, label: WEB_ITEM_LABEL }])
}

/**
 * 弹层选项文案（showActionSheet 放不了图标，信息只能靠文字承载，见 T2.4）
 * @param {string} lastUsedId 上次成功唤起的那家，来自本地 storage，不依赖设备检测
 * @param {string} [mode] 当前出行方式，用于写降级说明（T2.5）
 * @returns {string[]} 顺序与 buildSheetIds 严格一一对应
 */
export function buildSheetItems(lastUsedId, mode) {
	return sheetRows(lastUsedId, mode).map(r => r.label)
}

/**
 * 与 buildSheetItems 同序的 id 列表，最后一项固定为 null 表示「用网页版打开」。
 * 单独导出是为了让「文案顺序」和「索引→厂商」这两个视图共用同一次排序：
 * 两边各排一次是典型静默错源（选高德结果跳腾讯，不报错）。
 */
export function buildSheetIds(lastUsedId) {
	return sheetRows(lastUsedId).map(r => r.id)
}

/** 读上次成功使用的那家；只走本地 storage，不做已装检测（前提 4） */
function readLastUsed() {
	try {
		return uni.getStorageSync(LAST_KEY) || ''
	} catch (e) {
		return ''
	}
}

/** 打开一个 URL（scheme 或 https），跨端 */
function openUrl(url) {
	// #ifdef APP-PLUS
	try { plus.runtime.openURL(url) } catch (e) { /* 交给上层兜底 */ }
	// #endif
	// #ifdef H5
	window.location.href = url
	// #endif
}

/**
 * 唤起某家 scheme，失败/超时则打开该家网页版。
 * 成功与否的判定依据是「页面有没有切到后台」：外部 App 起来必然触发 onAppHide，
 * 而各家 ROM 的 openURL 失败回调不保证触发（docs/todo-v3.md T2.4 第 3 条）。
 * @param {{lat:number,lng:number}} mpPoint 小程序内置位置页用的坐标（GCJ02）
 * @param {(ok:boolean)=>void} done ok=true 表示成功跳出去了
 */
function launch(scheme, webUrl, mpPoint, done) {
	let handedOff = false
	let settled = false
	let timer = null
	const finish = (ok) => {
		if (settled) return
		settled = true
		if (timer) clearTimeout(timer)
		done(ok)
	}

	// #ifdef APP-PLUS
	// uni.onAppHide 从 3.4.5+ 才有；旧运行时不能因它不存在就整个跳转挂掉，故先探测再挂
	const watchHide = typeof uni.onAppHide === 'function'
	const onHide = () => { handedOff = true }
	if (watchHide) uni.onAppHide(onHide)
	const toWeb = () => {
		if (handedOff || settled) return
		if (watchHide && uni.offAppHide) uni.offAppHide(onHide)
		// 没切出去 → 大概率没装，打开该家网页版；网页版能不能成属 T0.2 待实测
		openUrl(webUrl)
		uni.showToast({ title: '未检测到该地图 App，已打开网页版', icon: 'none' })
		finish(false)
	}
	try {
		// 少数 ROM 会给失败回调，给了就别干等 1.2s；不给则靠下面超时
		plus.runtime.openURL(scheme, toWeb)
	} catch (e) {
		toWeb()
		return
	}
	timer = setTimeout(toWeb, LAUNCH_TIMEOUT)
	// #endif

	// #ifdef H5
	// H5 没有 onAppHide，用 document.hidden 推断（与 mapJump.js 已验证的写法一致）
	try {
		const iframe = document.createElement('iframe')
		iframe.style.display = 'none'
		iframe.src = scheme
		document.body.appendChild(iframe)
		setTimeout(() => document.body.removeChild(iframe), 3000)
	} catch (e) { /* 某些浏览器禁 iframe 跳转，继续走超时兜底 */ }
	timer = setTimeout(() => {
		// 页面已不可见 = 外部 App 起来了；H5 拿不到任何唤起结果回调，只能这么推
		if (document.hidden) return finish(true)
		openUrl(webUrl)
		finish(false)
	}, LAUNCH_TIMEOUT)
	// #endif

	// #ifdef MP-WEIXIN || MP-ALIPAY
	// 小程序禁止拉起第三方 App，降级为内置位置页。
	// 坐标取 convert 结果而不是从 URL 反解：反解的正则极易误命中 dlat= 里的 lat=，
	// 命中后半截空字符串会把纬度当经度用 —— 又是一个不报错的错
	uni.showModal({ title: '提示', content: '小程序内无法打开外部地图，已改用内置地图', showCancel: false })
	uni.openLocation({ latitude: mpPoint.lat, longitude: mpPoint.lng })
	finish(true)
	// #endif
}

/**
 * 选择并唤起：点卡片 → 底部弹层三家 + 网页版 → 选中才跳（T2.4）
 *
 * 已覆盖的行为，对照 docs/todo-v3.md T2.4 验收：
 * 1. 弹层固定全列，不因检测隐藏任何选项 ✓
 * 2. scheme → 失败/超时 → 该家 webFallback ✓（打开网页版并提示）
 * 3. 成功与否靠 onAppHide 推断，不依赖各家不保证触发的失败回调 ✓
 * 4. 用户取消静默处理，不弹 error toast ✓
 * 5. 连点卡片防重复弹出 ✓（sheetOpen 标志 + complete 复位）
 * 6. 记住上次成功项，排到第一位 ✓（仅成功才写 storage，兜底不算成功）
 * 7. alwaysAsk 布尔开关在此预留，将来「仅未安装时弹」只翻这个值 ✓
 * 8. mode 不被该家支持时文案写明降级 ✓（buildSheetItems）
 */
export function openMapPicker({ poi, mode = 'driving', origin = null, alwaysAsk = true } = {}) {
	needPoint(poi, 'openMapPicker')

	// 不弹窗的形态：直接用上次的（没记录过就用第一家）
	if (!alwaysAsk) {
		const id = readLastUsed() || PROVIDERS[0].id
		return pickAndLaunch(id, poi, mode, origin)
	}
	if (sheetOpen) return
	sheetOpen = true

	const lastUsed = readLastUsed()
	// 两个视图共用同一次排序，否则点「高德地图」可能跳腾讯
	const ids = buildSheetIds(lastUsed)
	const items = buildSheetItems(lastUsed, mode)
	uni.showActionSheet({
		// title 在 H5 端会被忽略、iOS 有/无展示待 T2.3 实测；没有也不影响功能
		title: `去「${poi.name}」· ${MODE_LABEL[mode] || '自驾'}`,
		itemList: items,
		success: (res) => {
			const id = ids[res.tapIndex]
			if (!id) {
				// 最后一项「用网页版打开」不对应厂商：退到上次使用的那家（没记过就用第一家）
				const webId = readLastUsed() || PROVIDERS[0].id
				openUrl(findProvider(webId).webFallback({ to: poi, from: origin, mode }))
				return
			}
			pickAndLaunch(id, poi, mode, origin)
		},
		fail: () => { /* 用户取消：静默，不弹 error（T2.4 第 4 条） */ },
		complete: () => { sheetOpen = false }
	})
}

/** 选中某家后的编排：拼 scheme → 唤起 → 成功则记住这家 */
function pickAndLaunch(providerId, poi, mode, origin) {
	const p = findProvider(providerId)
	const useMode = resolveMode(providerId, mode).mode
	let scheme, web
	try {
		scheme = p.direction({ to: poi, from: origin, mode: useMode })
		web = p.webFallback({ to: poi, from: origin, mode: useMode })
	} catch (e) {
		uni.showToast({ title: e.message, icon: 'none' })
		return
	}
	launch(scheme, web, convert(poi, CANONICAL_COORD, 'gcj02'), (ok) => {
		if (ok) {
			try { uni.setStorageSync(LAST_KEY, providerId) } catch (e) { /* 存储失败不影响跳转 */ }
		}
	})
}
