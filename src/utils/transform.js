/**
 * 坐标系转换（T1.1）
 *
 * 三套坐标系，务必分清：
 * - WGS84：GPS 卫星原始坐标，国际通用
 * - GCJ02：国测局「火星坐标」，在 WGS84 基础上加偏，**仅在国内生效**，高德 / 腾讯使用
 * - BD09 ：百度在 GCJ02 之上又加密一层，百度使用
 *
 * 为什么这件事必须由前端做：唤起高德 / 腾讯的 URI scheme 不需要任何开发者 key，
 * 所以「跳过去点位准不准」100% 落在前端。BD09 原样传给高德，市区常见偏移数百米，
 * 且代码层面没有任何报错（图能画、App 能跳、只是点错位）——这类静默错误最难查。
 *
 * 本文件的验收线（对应 docs/todo-v3.md T1.1）：
 * 1. 纯函数：无第三方依赖、无网络、无 DOM —— 违反则跨端与网页移植一起作废
 * 2. 往返一致：bd09 → gcj02 → bd09 误差 < 1e-6 度
 * 3. 境外不加偏：outOfChina 为 true 时 wgs84ToGcj02 必须原样返回
 * 4. 能逐行讲清：公式是公开逆向的国测局偏移算法，请自己实现（会议第 44、66 行明令禁止 AI 生成交付代码）
 *
 * 实现提示（不给答案，只给方向）：
 * - 国测局算法的核心是两个「偏移分量函数」，输入是把经纬度减去基准点(105,35)后的量，
 *   输出是纬度和经度各自的偏移增量，里面用到 sin / cos 的几个特定频率项，以及开方。
 * - BD09 与 GCJ02 之间是「极坐标下的对数 + 角度偏移」关系：先转成极坐标（半径 + theta），
 *   加减一个常量角度，再乘以一个对数半径修正项，最后回到直角。反向同理。
 * - 记住各家的经纬度顺序，这是最容易写错的地方：本模块统一 **经度在前 (lng, lat)**。
 */

// Krasovsky 1940 椭球参数（国测局加偏所用，注意不是 WGS84 的参数）
export const A = 6378245.0
// 偏心率平方
export const EE = 0.00669342162296594323

export const PI = Math.PI

/**
 * 是否在中国范围之外（粗矩形判定即可满足本项目；港澳台与南海的精细边界属已知简化，
 * 若将来要支持境外导航，这里是要重新评估的点）
 * @param {number} lng 经度
 * @param {number} lat 纬度
 * @returns {boolean} true 表示不需要加偏
 */
export function outOfChina(lng, lat) {
	return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271
}

/**
 * 纬度偏移分量
 * TODO(T1.1) 由你实现：输入已减去基准点后的 x=经度增量、y=纬度增量
 * @returns {number} 纬度方向的偏移量（单位：度，需再乘尺度因子）
 */
export function transformLat(x, y) {
	throw new Error('TODO(T1.1): 实现 transformLat')
}

/**
 * 经度偏移分量
 * TODO(T1.1) 由你实现
 * @returns {number} 经度方向的偏移量
 */
export function transformLng(x, y) {
	throw new Error('TODO(T1.1): 实现 transformLng')
}

/**
 * WGS84 → GCJ02（境外原样返回）
 * TODO(T1.1) 由你实现：算出偏移增量后，注意要按纬度换算成实际距离尺度
 */
export function wgs84ToGcj02(lng, lat) {
	if (outOfChina(lng, lat)) return { lng, lat }
	throw new Error('TODO(T1.1): 实现 wgs84ToGcj02 的加偏计算')
}

/**
 * GCJ02 → WGS84（近似反算：正向算一次再取差，精度低于正向，够用）
 * TODO(T1.1) 由你实现
 */
export function gcj02ToWgs84(lng, lat) {
	if (outOfChina(lng, lat)) return { lng, lat }
	throw new Error('TODO(T1.1): 实现 gcj02ToWgs84')
}

/**
 * BD09 → GCJ02（百度坐标交给高德 / 腾讯前必须走这一步）
 * TODO(T1.1) 由你实现
 * @param {number} bdLng 百度经度
 * @param {number} bdLat 百度纬度
 * @returns {{lng:number, lat:number}}
 */
export function bd09ToGcj02(bdLng, bdLat) {
	throw new Error('TODO(T1.1): 实现 bd09ToGcj02')
}

/**
 * GCJ02 → BD09（若将来主地图改成高德、而某处仍需喂百度时使用）
 * TODO(T1.1) 由你实现
 */
export function gcj02ToBd09(gcjLng, gcjLat) {
	throw new Error('TODO(T1.1): 实现 gcj02ToBd09')
}

/**
 * 内核归一化入口：把外部下发的坐标统一转成目标厂商所需坐标系
 * （这一段是分派逻辑，不是算法本体，已实现；你要填的是上面那几个函数）
 * @param {{lng:number, lat:number}} point 原始坐标点
 * @param {'wgs84'|'gcj02'|'bd09'} from 后端声明的坐标系（对应接口里的 coord 字段）
 * @param {'wgs84'|'gcj02'|'bd09'} to 目标厂商要求的坐标系
 * @returns {{lng:number, lat:number}}
 */
export function convert(point, from, to) {
	if (!point || typeof point.lng !== 'number' || typeof point.lat !== 'number') {
		throw new Error('convert: 坐标必须为 {lng, lat} 数字')
	}
	if (from === to) return { lng: point.lng, lat: point.lat }
	let { lng, lat } = point
	// 先统一落到 GCJ02 这个中间基准，再转出去
	if (from === 'bd09') {
		({ lng, lat } = bd09ToGcj02(lng, lat))
	} else if (from === 'wgs84') {
		({ lng, lat } = wgs84ToGcj02(lng, lat))
	}
	if (to === 'bd09') return gcj02ToBd09(lng, lat)
	if (to === 'wgs84') return gcj02ToWgs84(lng, lat)
	return { lng, lat }
}
