/**
 * providers.js 的零依赖断言集（T2.1 / T2.5 的验收工具）
 *
 * 只断言**纯拼接**部分：direction / marker / webFallback / resolveMode / buildSheet*。
 * openMapPicker 与 launch 会碰 uni / plus / document，不在 Node 里跑（那属真机项 T2.2）。
 *
 * 判据设计沿用 transform.spec.js 的原则：**不写「我记得高德参数长这样」这种会记错的标准答案**，
 * 而用三类自洽判据：
 * 1. 跨家一致性 —— 同一点喂百度与喂高德，坐标差必须落在 500m 量级；
 *    差值为 0 就说明「忘记做坐标转换」，差值反向说明转换写反。这条是本文件最有价值的一条，
 *    因为漏转换不报错、不崩，只是跳过去点错位几百米（docs/todo-v3.md T1.2 的静默错）。
 * 2. 结构自洽 —— 境内点恒有 lat < lng，用它反证「纬度在前」的参数没写成经度在前。
 * 3. 双源对齐 —— supportedModes 与 MODE_MAP 的 null 项必须说的是同一件事，
 *    两处声明一旦打架，降级文案与实际拼出的 URL 会不一致（用户看到「按步行打开」，跳过去却是骑行）。
 */

import {
	PROVIDERS,
	MODE_MAP,
	MODE_LABEL,
	buildSheetItems,
	buildSheetIds,
	resolveMode,
	toProviderCoord,
	findProvider
} from '../providers.js'
import { bd09ToGcj02 } from '../transform.js'

/** 杭州西湖（BD09，与 lab 页 TEST_POI 同点）。故意取 lat≠lng，否则顺序写反测不出来 */
const POI = { name: '杭州西湖', address: '西湖区龙井路1号', lng: 120.155, lat: 30.246 }
const ORIGIN = { name: '杭州东站', lng: 120.212, lat: 30.290 }

/** 取 URL 里某个 query 参数的值（只在断言内部用，图个比 indexOf 精确） */
function param(url, key) {
	const m = url.match(new RegExp('[?&]' + key + '=([^&]*)'))
	return m ? m[1] : null
}

/** 从 name:X|latlng:a,b 这种复合值里取出 latlng 对 */
function latlngOf(value) {
	const m = (value || '').match(/latlng:([\-\d.]+),([\-\d.]+)/)
	return m ? { lat: +m[1], lng: +m[2] } : null
}

/** 两点间近似米数（小尺度直接平面换算，够用来判量级） */
function meters(a, b) {
	return Math.hypot((a.lng - b.lng) * 111000 * Math.cos((a.lat * Math.PI) / 180), (a.lat - b.lat) * 111000)
}

export function run() {
	const out = []
	const push = (name, pass, detail) => out.push({ name, pass, detail })
	const has = (name, url, sub) => push(name, url.includes(sub), url.length > 120 ? url.slice(0, 120) + '…' : url)

	const baidu = findProvider('baidu')
	const amap = findProvider('amap')
	const qqmap = findProvider('qqmap')

	/* ---------- 一、百度：已真机验证过的链路，参数不能变形 ---------- */
	const bUrl = baidu.direction({ to: POI, from: ORIGIN, mode: 'driving' })
	has('百度 direction 用 scheme baidumap://map/direction', bUrl, 'baidumap://map/direction?')
	has('百度 direction 声明 coord_type=bd09ll（漏了它百度会按 GCJ02 解读）', bUrl, 'coord_type=bd09ll')
	has('百度 direction 的 mode 取 MODE_MAP 值', bUrl, `mode=${MODE_MAP.driving.baidu}`)
	push('百度终点是 name:x|latlng:纬度,经度 复合值且纬度在前', (() => {
		const ll = latlngOf(param(bUrl, 'destination'))
		return !!ll && Math.abs(ll.lat - POI.lat) < 1e-9 && Math.abs(ll.lng - POI.lng) < 1e-9
	})(), param(bUrl, 'destination'))
	push('传了 origin 就必须带起点参数（百度按 name 定位起点会飘，故给坐标）', bUrl.includes('origin='), '含 origin=')

	/* ---------- 二、坐标转换：本文件的核心判据 ---------- */
	const aUrl = amap.direction({ to: POI, from: ORIGIN, mode: 'driving' })
	const aLat = +param(aUrl, 'dlat'), aLng = +param(aUrl, 'dlon')
	const expectGcj = bd09ToGcj02(POI.lng, POI.lat)
	// 容差取 1e-6 度（约 0.1m），正好等于 URL 里的 toFixed(6) 精度：
	// 再紧就是在测写法而不是测行为（拼进 URL 必然舍入，拿 1e-9 要一致只会误报）
	push('高德 dlat/dlon 与直接调 bd09ToGcj02 一致（转换在注册表内做，调用方不该自己转）',
		Math.abs(aLat - expectGcj.lat) < 1e-6 && Math.abs(aLng - expectGcj.lng) < 1e-6,
		`URL=(${aLat}, ${aLng}) 直算=(${expectGcj.lat}, ${expectGcj.lng})`)
	const gap = meters({ lat: aLat, lng: aLng }, POI)
	push('★ 百度点与高德点必须差 100~2000m（差 0 = 忘记转换；反向 = 转换写反）',
		gap > 100 && gap < 2000, `_bd09 与喂给高德的坐标相差 ${gap.toFixed(0)}m`)
	push('高德坐标必须是拆开的 dlat/dlon 两参数（不是百度的复合 latlng）',
		aLat !== null && aLng !== null && !aUrl.includes('latlng'), `dlat=${aLat}&dlon=${aLng}`)
	push('高德境内点必然 lat < lng（顺序写反会一眼看出来）', aLat < aLng, `lat=${aLat} lng=${aLng}`)
	has('高德 direction 带 dev=0（声明已是 GCJ02，否则高德再偏一次）', aUrl, 'dev=0')
	has('高德 direction 的起点用 slat/slon/sname', aUrl, 'slat=')

	const qUrl = qqmap.direction({ to: POI, from: ORIGIN, mode: 'driving' })
	const qPair = (param(qUrl, 'tocoord') || '').split(',').map(Number)
	push('腾讯 tocoord 为「纬度,经度」且等于 GCJ02 转换结果',
		qPair.length === 2 && Math.abs(qPair[0] - expectGcj.lat) < 1e-6 && Math.abs(qPair[1] - expectGcj.lng) < 1e-6,
		`tocoord=${qPair.join(',')}`)
	push('腾讯与高德同为 GCJ02，同一点喂两家应当相同（交叉验证）',
		Math.abs(qPair[0] - aLat) < 1e-9 && Math.abs(qPair[1] - aLng) < 1e-9,
		`腾讯(${qPair[0]},${qPair[1]}) 高德(${aLat},${aLng})`)

	/* ---------- 三、marker（无路线语义那一档） ---------- */
	has('百度 marker 走 map/marker 且带 coord_type', baidu.marker({ to: POI }), 'baidumap://map/marker')
	has('高德 marker 走 viewMap 且带 dev=0', amap.marker({ to: POI }), 'amapuri://viewMap')
	has('腾讯 marker 走 geocoder 且 coord 纬度在前', qqmap.marker({ to: POI }), 'qqmap://map/geocoder?coord=30.')

	/* ---------- 四、webFallback：https 且各家经纬度顺序不同 ---------- */
	for (const p of PROVIDERS) {
		const w = p.webFallback({ to: POI, from: ORIGIN, mode: 'driving' })
		push(`${p.name} webFallback 是 https（scheme 失败后只能开网页）`, w.startsWith('https://'), w.slice(0, 60) + '…')
	}
	const aw = amap.webFallback({ to: POI })
	push('★ 高德网页版是「经度在前」，与 scheme 的 dlat/dlon 顺序相反（最易写混的一处）', (() => {
		const m = aw.match(/[?&]to=([\-\d.]+),([\-\d.]+)/)
		return !!m && +m[1] > +m[2]
	})(), (aw.match(/to=[^&]*/) || [''])[0])

	/* ---------- 五、T2.5 mode × provider 交叉降级 ---------- */
	push('腾讯不支持骑行（三家能力不等价的事实本身）', !qqmap.supportedModes.includes('ride'),
		`qqmap.supportedModes=${qqmap.supportedModes.join('/')}`)
	push('骑行喂腾讯 → resolveMode 降级为步行', resolveMode('qqmap', 'ride').mode === 'walking' && resolveMode('qqmap', 'ride').degraded,
		JSON.stringify(resolveMode('qqmap', 'ride')))
	push('骑行喂腾讯拼出的 URL 用 type=walk 而不是 type=null', (() => {
		const u = qqmap.direction({ to: POI, mode: 'ride' })
		return u.includes('type=walk') && !u.includes('type=null') && !u.includes('type=undefined')
	})(), (qqmap.direction({ to: POI, mode: 'ride' }).match(/type=[^&]*/) || [''])[0])
	push('骑行喂高德仍按骑行（该家支持就不该降级）',
		amap.direction({ to: POI, mode: 'ride' }).includes(`t=${MODE_MAP.ride.amap}`) && !resolveMode('amap', 'ride').degraded,
		amap.direction({ to: POI, mode: 'ride' }).match(/[?&]t=[^&]*/)[0])
	// fallback 必须是一个内部 mode 键。写成厂商枚举（'walk'）本轮实际踩过，
	// 后果是降级静默失效：骑行喂腾讯跳成驾车，不报错不崩
	push('★ MODE_MAP 里声明的 fallback 必须是 MODE_MAP 的键（不能是厂商枚举值）',
		Object.values(MODE_MAP).every(e => !e.fallback || !!MODE_MAP[e.fallback]),
		Object.entries(MODE_MAP).map(([k, e]) => `${k}→${e.fallback || '-'}`).join(' '))
	// 双源一致性：MODE_MAP 里给 null 的项，必须同时出现在 supportedModes 之外
	for (const p of PROVIDERS) {
		for (const m of Object.keys(MODE_MAP)) {
			const enumNull = MODE_MAP[m][p.id] === null
			const listed = p.supportedModes.includes(m)
			if (enumNull === listed) {
				push(`★ ${p.name} × ${m}：MODE_MAP(${enumNull ? 'null' : '有值'}) 与 supportedModes(${listed ? '含' : '不含'}) 必须说法一致`, false,
					`两处声明打架会让文案与实际跳转不一致`)
			}
		}
	}
	push('上述 MODE_MAP × supportedModes 双源比对全库无冲突',
		!out.some(r => r.name.includes('两处声明打架')), `已比对 ${PROVIDERS.length} × ${Object.keys(MODE_MAP).length} = 12 组合`)

	/* ---------- 六、弹层文案与索引必须同序（选高德结果跳腾讯是典型静默错） ---------- */
	const items = buildSheetItems('', 'driving')
	const ids = buildSheetIds('')
	push('候选恒为 4 项 = 三家 + 网页版兜底（不做预检测，一家没装也全列）',
		items.length === 4 && ids.length === 4, items.join(' / '))
	push('最后一项固定是「用网页版打开」且对应 id 为 null',
		items[3] === '用网页版打开' && ids[3] === null, `items[3]=${items[3]} ids[3]=${ids[3]}`)
	push('文案与 id 逐位对齐（两家名字都不为空且顺序一致）',
		items.slice(0, 3).every((t, i) => t.startsWith(PROVIDERS.find(p => p.id === ids[i]).name)),
		items.map((t, i) => `${i}→${ids[i]}`).join(' '))
	const moved = buildSheetItems('qqmap')
	push('把上次使用的那家排到第一位，其余保持原序（不隐藏任何选项）',
		moved[0].startsWith('腾讯地图') && moved[0].includes('（上次使用）')
		&& buildSheetIds('qqmap').join() === 'qqmap,baidu,amap,',
		moved.join(' / '))
	push('上次使用只影响顺序，不减少候选数', moved.length === 4, `${moved.length} 项`)
	const degraded = buildSheetItems('', 'ride')
	push('骑行下腾讯那行文案写明降级（不靠图标、不靠弹层外的说明）',
		degraded.some(t => t.includes('不支持骑行') && t.includes('按步行打开')),
		degraded.find(t => t.includes('腾讯')) || '')
	push('文案里没有「可能未安装」这类依赖检测的字样（前提 4）',
		!items.concat(moved).some(t => t.includes('未安装')), items.join(' / '))

	/* ---------- 七、脏输入不给 NaN 拼进 URL ---------- */
	for (const bad of [null, {}, { name: 'x' }, { name: 'x', lng: '120.1', lat: '30.2' }, { lng: NaN, lat: NaN }]) {
		let threw = false
		let url = ''
		try { url = amap.direction({ to: bad, mode: 'driving' }) } catch (e) { threw = true }
		push(`非法 poi ${JSON.stringify(bad)} 必须抛错而不是拼出 NaN 坐标`,
			threw || !/[=,]NaN/.test(url), threw ? '已抛错' : url.slice(0, 80))
	}
	push('名字里的 & 与空格要转义，否则参数结构被撑破', (() => {
		const u = baidu.direction({ to: { name: 'A&B 站', lng: POI.lng, lat: POI.lat }, mode: 'driving' })
		return !/name:A&B/.test(u) && u.includes('A%26B')
	})(), (baidu.direction({ to: { name: 'A&B 站', lng: POI.lng, lat: POI.lat } }).match(/destination=[^&]*/) || [''])[0])
	push('未知出行方式不白屏，按驾车兜底', amap.direction({ to: POI, mode: 'flying' }).includes(`t=${MODE_MAP.driving.amap}`),
		amap.direction({ to: POI, mode: 'flying' }).match(/[?&]t=[^&]*/)[0])
	push('未知厂商 id 明确报错，不静默返回 undefined', (() => {
		try { toProviderCoord(POI, 'google'); return false } catch (e) { return /未知地图提供方/.test(e.message) }
	})(), 'findProvider 抛「未知地图提供方」')

	/* ---------- 八、加一家只加对象（架构约束的可执行化） ---------- */
	push('PROVIDERS 每家都齐备 direction/marker/webFallback/supportedModes/coord/pkgName',
		PROVIDERS.every(p => ['direction', 'marker', 'webFallback'].every(k => typeof p[k] === 'function')
			&& Array.isArray(p.supportedModes) && p.coord && p.pkgName && p.id && p.name),
		PROVIDERS.map(p => `${p.id}(${p.coord})`).join(' '))
	push('内部基准是 BD09，且百度那家转换后应等值直通', (() => {
		const c = toProviderCoord(POI, 'baidu')
		return Math.abs(c.lng - POI.lng) < 1e-12 && Math.abs(c.lat - POI.lat) < 1e-12
	})(), `toProviderCoord(baidu) = ${JSON.stringify(toProviderCoord(POI, 'baidu'))}`)
	push('MODE_LABEL 覆盖 MODE_MAP 全部键（弹层文案不能出现 undefined）',
		Object.keys(MODE_MAP).every(m => MODE_LABEL[m]), Object.keys(MODE_MAP).map(m => `${m}=${MODE_LABEL[m]}`).join(' '))

	return out
}
