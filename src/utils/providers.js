/**
 * 地图厂商注册表（T2.1）
 *
 * 设计约束（对应 docs/todo-v3.md 前提 2 / 4 / 5）：
 * - 加一家只加对象，不改任何调用方 → 所有厂商差异必须封装在本文件内
 * - 候选永远全列：不做已装应用预检测，未装的那家由唤起失败兜底
 * - scheme 唤起不需要任何开发者 key；src / sourceApplication / referer 只是来源标识字符串
 * - 坐标统一按 provider.coord 声明的坐标系转换后再喂给该家（调用方不自己做转换）
 *
 * 三家对照（真机验证前视为「文档值」，T2.2 要逐个跑通并回填结论）：
 *
 * | 厂商 | Android 包名              | scheme                    | 坐标系 | 起点参数              | 终点参数                | 方式参数            | 经纬度顺序      |
 * |------|---------------------------|---------------------------|--------|-----------------------|-------------------------|---------------------|-----------------|
 * | 百度 | com.baidu.BaiduMap        | baidumap://map/direction  | bd09   | origin=name:x\|latlng | destination=name:x\|latlng | mode=driving...  | lat,lng（纬度在前）|
 * | 高德 | com.autonavi.minimap      | amapuri://route/plan/     | gcj02  | sid/sname/slat/slon   | did/dname/dlat/dlon     | t=0驾车 1公交 2步行 | lat/lon 拆成两个参数 |
 * | 腾讯 | com.tencent.map           | qqmap://map/routeplan     | gcj02  | from/fromcoord        | to/tocoord              | type=drive/bus/walk | lat,lng（纬度在前）|
 *
 * 官方文档：
 * - 百度 URI API《路线规划》 https://lbsyun.baidu.com/index.php?title=webapi/uri/api-direction
 * - 高德 URI API             https://lbs.amap.com/api/amap-mobile/guide/android/route
 * - 腾讯 URI API             https://lbs.qq.com/webApi/uriV1/uri-guide/uri-route
 */

import { convert } from './transform.js'
import { URI_SRC } from '@/config.js'

/** 内部统一基准：现有链路（百度检索 + 百度静态图）产出 BD09，改动源时只改这一行 */
export const CANONICAL_COORD = 'bd09'

/**
 * 出行方式映射表。各家枚举不等价，缺项时按 fallback 降级并在文案里说明（T2.5）。
 * 值属「文档值」，真机确认后请回填结论。
 */
export const MODE_MAP = {
	driving: { baidu: 'driving', amap: '0', qqmap: 'drive' },
	transit: { baidu: 'transit', amap: '1', qqmap: 'bus' },
	walking: { baidu: 'walking', amap: '2', qqmap: 'walk' },
	ride: { baidu: 'riding', amap: '3', qqmap: null, fallback: 'walk' }
}

/**
 * 厂商注册表。direction / marker / webFallback 的 URL 拼接由你实现（T2.1 的核心工作量），
 * 拼完在 lab 页点「预览」肉眼检查参数顺序，再点「唤起」做真机验证（T2.2）。
 */
export const PROVIDERS = [
	{
		id: 'baidu',
		name: '百度地图',
		coord: 'bd09',
		pkgName: 'com.baidu.BaiduMap',
		/**
		 * 路线规划 scheme。现有实现可参考 src/utils/mapJump.js 的 buildDirectionUri（已真机验证过）
		 * TODO(T2.1) 迁过来，并改为「坐标先按 CANONICAL_COORD → this.coord 转换」
		 */
		direction({ to, from, mode }) {
			throw new Error('TODO(T2.1): 实现 baidu.direction')
		},
		marker({ to }) {
			throw new Error('TODO(T2.1): 实现 baidu.marker（只有终点，无路线语义时用）')
		},
		webFallback({ to, from, mode }) {
			throw new Error('TODO(T2.1): 实现 baidu.webFallback（output=html 的网页版）')
		}
	},
	{
		id: 'amap',
		name: '高德地图',
		coord: 'gcj02',
		pkgName: 'com.autonavi.minimap',
		direction({ to, from, mode }) {
			throw new Error('TODO(T2.1): 实现 amap.direction（注意 slat/slon 是两个独立参数，且 dev=0 表示已是 GCJ02）')
		},
		marker({ to }) {
			throw new Error('TODO(T2.1): 实现 amap.marker')
		},
		webFallback({ to, from, mode }) {
			throw new Error('TODO(T2.1): 实现 amap.webFallback；若实测该 URI 页需要 key，降级为打开官网或省略此档')
		}
	},
	{
		id: 'qqmap',
		name: '腾讯地图',
		coord: 'gcj02',
		pkgName: 'com.tencent.map',
		direction({ to, from, mode }) {
			throw new Error('TODO(T2.1): 实现 qqmap.direction（referer 必填，type 见 MODE_MAP）')
		},
		marker({ to }) {
			throw new Error('TODO(T2.1): 实现 qqmap.marker')
		},
		webFallback({ to, from, mode }) {
			throw new Error('TODO(T2.1): 实现 qqmap.webFallback')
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
 * 弹层选项文案（showActionSheet 放不了图标，信息只能靠文字承载，见 T2.4）
 * @param {string} lastUsedId 上次成功唤起的那家，来自本地 storage，不依赖设备检测
 * @returns {string[]} 顺序即弹层顺序，与 PROVIDERS 一一对应
 */
export function buildSheetItems(lastUsedId) {
	const items = PROVIDERS.map(p => {
		const suffix = p.id === lastUsedId ? '（上次使用）' : ''
		return p.name + suffix
	})
	// 兜底档常驻最后一项；showActionSheet 项数上限待 T2.3 实测确认
	items.push('用网页版打开')
	return items
}

/**
 * 选择并唤起（T2.4 的入口，编排逻辑由你实现）
 *
 * 必须覆盖的行为，逐条对照 docs/todo-v3.md T2.4 验收：
 * 1. 弹层固定全列，不因检测隐藏任何选项
 * 2. scheme 唤起 → 失败回调 / 超时未 onHide → 该家 webFallback → 仍失败给安装提示
 * 3. 唤起成功与否靠页面 onHide / onShow 推断，Android 各 ROM 的失败回调不保证触发
 * 4. 用户取消静默处理，不弹 error toast
 * 5. 连点卡片防重复弹出
 * 6. 记住上次成功项（本地 storage），排在第一位
 * 7. 预留 alwaysAsk 布尔：会议第 16 行原文是「仅未安装时弹」，将来改口径只翻这个值
 * 8. mode 不被该家支持时，文案里写明降级（T2.5）
 */
export function openMapPicker({ poi, mode, origin }) {
	throw new Error('TODO(T2.4): 实现 openMapPicker')
}
