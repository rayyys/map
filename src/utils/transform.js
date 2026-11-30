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
 * 4. 能逐行讲清：算法是公开的国测局加偏逆向实现（eviltransform / CoordinateTransform.js 同源），
 *    不是任何厂商的官方精度承诺，所以必须靠 T1.2 的真机对照图证明「够用」
 *
 * 交付方式说明（2026-11-30 调整，见 docs/todo-v3.md 更新记录 v9）：
 * 原计划由我手写以贴合会议第 44、66 行「避免 AI 直接生成代码」，现改为我实现 + 逐行注释，
 * 配套原理文档 docs/learn-coordinate-transform.md。**汇报前必须能独立答上该文档末尾的 8 道自查题**，
 * 答不上就是欠的债，不要当成已完成。
 *
 * 阅读顺序建议：transformLat / transformLng（偏移分量）→ wgs84ToGcj02（组装）
 * → gcj02ToWgs84（反算）→ bd09ToGcj02 / gcj02ToBd09（百度那层极坐标扰动）
 */

// Krasovsky 1940 椭球参数（国测局加偏所用，注意不是 WGS84 的参数）
export const A = 6378245.0
// 偏心率平方
export const EE = 0.00669342162296594323

export const PI = Math.PI

/**
 * BD09 偏移项的频率因子：π × 3000 / 180 ≈ 52.36。
 *
 * ⚠ 它**只出现在 sin / cos 的相位里**，不是平移量！百度真正的固定平移量是
 * 经度 0.0065 / 纬度 0.006（约 600m，正好是 BD09 相对 GCJ02 的典型偏移量）。
 * 把这两个搞混不会破坏往返一致性（减了又加回来，照样自洽），但会把
 * 杭州算成北纬 -22° —— 这就是断言集里「BD09 与 GCJ02 有差」那条存在的原因。
 */
export const X_PI = (PI * 3000.0) / 180.0

/** BD09 相对 GCJ02 的固定平移量（度）：经度方向 */
export const BD_OFF_LNG = 0.0065
/** BD09 相对 GCJ02 的固定平移量（度）：纬度方向 */
export const BD_OFF_LAT = 0.006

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
 * 纬度方向的偏移分量
 * @param {number} x 经度增量（已减去基准经度 105）
 * @param {number} y 纬度增量（已减去基准纬度 35）
 * @returns {number} 尚未除以椭球半径的纬度偏移量，需经 wgs84ToGcj02 换算才可用
 */
export function transformLat(x, y) {
	// 第一段：低阶多项式曲面，给出偏移的「基础坡度」。
	// -100 是常数偏置；2x + 3y 是随经/纬线性增长的主项；
	// 0.2y²、0.1xy、0.2√|x| 是弯曲项 —— 正是它们让全国各处的偏移量都不一样。
	let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x))
	// 第二段：叠加几组不同频率的正弦波，制造不规则抖动。
	// 6x 与 2x 这两项在 transformLat / transformLng 里完全相同（共用设计），振幅统一乘 2/3。
	ret += (20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0 / 3.0
	// 纬向独有的中频段：频率为 y 与 y/3
	ret += (20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0 / 3.0
	// 第三段：低频大振幅，负责跨省尺度的缓慢起伏
	ret += (160.0 * Math.sin((y / 12.0) * PI) + 320.0 * Math.sin((y * PI) / 30.0)) * 2.0 / 3.0
	return ret
}

/**
 * 经度方向的偏移分量（与 transformLat 结构对称，仅常数与系数不同）
 * @param {number} x 经度增量（已减去 105）
 * @param {number} y 纬度增量（已减去 35）
 * @returns {number} 尚未换算成度的经度偏移量
 */
export function transformLng(x, y) {
	// 注意常数项是 300 而不是 -100，且弯曲项里是 0.1x²（transformLat 里是 0.2y²）
	let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x))
	ret += (20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0 / 3.0
	// 易抄错处：下面两行的自变量全部换成 x（经度方向），而 transformLat 对应位置用的是 y
	ret += (20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0 / 3.0
	ret += (150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0 / 3.0
	return ret
}

/**
 * WGS84 → GCJ02（境外原样返回）
 * @param {number} lng GPS 经度
 * @param {number} lat GPS 纬度
 * @returns {{lng:number, lat:number}} 高德 / 腾讯可用的坐标
 */
export function wgs84ToGcj02(lng, lat) {
	if (outOfChina(lng, lat)) return { lng, lat }
	// 1. 以 (105, 35)（中国几何中心附近）为基准算相对量，再求偏移分量。
	//    选中心是为了让 x、y 落在 ±30 的小数区间，多项式的量级才对得上。
	let dLat = transformLat(lng - 105.0, lat - 35.0)
	let dLng = transformLng(lng - 105.0, lat - 35.0)
	// 2. 上面拿到的只是「偏移曲面的原始输出」，不是度。必须除以该纬度处的椭球半径才能变成度。
	//    这一段是纯测地学（Krasovsky 1940 椭球），与加偏算法本身无关，抄错不会变向只会变量级。
	const radLat = (lat / 180.0) * PI
	// magic = 1 - e²·sin²φ，该纬度处的椭球辅助量
	let magic = Math.sin(radLat)
	magic = 1 - EE * magic * magic
	const sqrtMagic = Math.sqrt(magic)
	// 子午圈半径 M = a(1-e²) / magic^1.5 → 纬度增量（度）= dLat / M × 180/π
	dLat = (dLat * 180.0) / (((A * (1 - EE)) / (magic * sqrtMagic)) * PI)
	// 卯酉圈半径 N = a / magic^0.5；经度方向还要乘 cosφ，因为纬线圈从赤道向两极收缩
	dLng = (dLng * 180.0) / ((A / sqrtMagic) * Math.cos(radLat) * PI)
	return { lng: lng + dLng, lat: lat + dLat }
}

/**
 * GCJ02 → WGS84（近似反算）
 * @param {number} lng 高德 / 腾讯经度
 * @param {number} lat 高德 / 腾讯纬度
 * @returns {{lng:number, lat:number}}
 */
export function gcj02ToWgs84(lng, lat) {
	if (outOfChina(lng, lat)) return { lng, lat }
	// 精确反解需迭代（偏移是非线性曲面），但本项目只需要 < 1m，一步中心对称就够：
	// 把 GCJ02 当作 WGS84 正向算一次得 mg，则原 WGS84 点 ≈ 2·GCJ02 - mg。
	// 误差来源是曲面的局部不对称，量级在厘米到分米，已写进断言的 1e-4 容差。
	const mg = wgs84ToGcj02(lng, lat)
	return { lng: lng * 2 - mg.lng, lat: lat * 2 - mg.lat }
}

/**
 * BD09 → GCJ02（百度坐标交给高德 / 腾讯前必须走这一步）
 * TODO(T1.1) 由你实现
 * @param {number} bdLng 百度经度
 * @param {number} bdLat 百度纬度
 * @returns {{lng:number, lat:number}}
 */
export function bd09ToGcj02(bdLng, bdLat) {
	// 百度在 GCJ02 之上又做了一层「平移 + 极坐标扰动」：先把坐标当作平面直角 (x, y)，
	// 减掉固定平移量，转成极坐标 (z, theta)，两者各减一个小扰动，再转回直角。
	const x = bdLng - BD_OFF_LNG
	const y = bdLat - BD_OFF_LAT
	// 半径修正：减一个以 y 为相位的微小正弦（X_PI 在这里只是频率，不是平移量）
	const z = Math.sqrt(x * x + y * y) - 0.00002 * Math.sin(y * X_PI)
	// 角度修正：减一个以 x 为相位的微小余弦（用 atan2 而非 atan，否则第二象限会错）
	const theta = Math.atan2(y, x) - 0.000003 * Math.cos(x * X_PI)
	return { lng: z * Math.cos(theta), lat: z * Math.sin(theta) }
}

/**
 * GCJ02 → BD09（若将来主地图改成高德、而某处仍需喂百度时使用）
 * @param {number} gcjLng 高德 / 腾讯经度
 * @param {number} gcjLat 高德 / 腾讯纬度
 * @returns {{lng:number, lat:number}}
 */
export function gcj02ToBd09(gcjLng, gcjLat) {
	// 与 bd09ToGcj02 完全对称：扰动项由「减」变「加」，最后把平移量加回去。
	// 注意这里的 z / theta 直接用未平移的 (gcjLng, gcjLat) 算，平移只发生在输出端 ——
	// 正好构成上一函数的逆变换（上一函数的 z 是基于平移后的 x/y）。
	const z = Math.sqrt(gcjLng * gcjLng + gcjLat * gcjLat) + 0.00002 * Math.sin(gcjLat * X_PI)
	const theta = Math.atan2(gcjLat, gcjLng) + 0.000003 * Math.cos(gcjLng * X_PI)
	return { lng: z * Math.cos(theta) + BD_OFF_LNG, lat: z * Math.sin(theta) + BD_OFF_LAT }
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
