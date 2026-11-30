/**
 * transform.js 的零依赖断言集（T1.1 的验收工具）
 *
 * 为什么不用 vitest / jest：项目没有测试依赖，加依赖要走 npm；而这套断言全是纯数学，
 * 在 lab 页点一下按钮就能跑，H5 与真机都能看结果，三端通用。
 *
 * 断言设计原则：**不依赖任何可能记错的「标准答案」**，只用三类自洽判据：
 * 1. 往返一致性 —— 正着转再反着转必须回到原点（数学自洽，不需要外部真值）
 * 2. 偏移量级 —— 国内点必须偏，境外点必须不偏（防止整个算法写错）
 * 3. 权威对照 fixtures —— 由 T1.2 从高德 / 腾讯检索 API 拿真实坐标填进来，
 *    这才是唯一可信的外部真值来源，不靠记忆
 */

import {
	wgs84ToGcj02,
	gcj02ToWgs84,
	bd09ToGcj02,
	gcj02ToBd09,
	outOfChina
} from '../transform.js'

/** 国内测试点（经度在前）。数值本身不重要，重要的是它们都在加偏生效区域内 */
const CN_POINTS = [
	{ name: '杭州西湖', lng: 120.15, lat: 30.25 },
	{ name: '北京国贸', lng: 116.46, lat: 39.91 },
	{ name: '成都天府广场', lng: 104.07, lat: 30.57 }
]

/** 境外测试点：加偏不应生效 */
const ABROAD_POINTS = [
	{ name: '伦敦', lng: -0.1278, lat: 51.5074 },
	{ name: '东京', lng: 139.69, lat: 35.69 }
]

/**
 * 权威对照 fixtures —— TODO(T1.2)
 *
 * 取法：同一个 POI（例如「杭州西湖」）分别调
 *   - 百度地点检索 Web 服务 → 拿 BD09
 *   - 高德 Web 服务检索     → 拿 GCJ02
 *   - 腾讯 Web 服务检索     → 拿 GCJ02
 * 把三家原样返回的坐标填进来。bd09ToGcj02(百度点) 与高德点的差值就是转换误差。
 *
 * 阈值取 0.0005 度（约 50m）：闭式近似公式的误差远小于此，若超出说明实现有问题。
 */
const FIXTURES = [
	// { name: '杭州西湖', baidu: { lng: 0, lat: 0 }, amap: { lng: 0, lat: 0 }, qqmap: { lng: 0, lat: 0 } }
]

function near(a, b, tol) {
	return Math.abs(a - b) < tol
}

export function run() {
	const out = []
	const push = (name, pass, detail) => out.push({ name, pass, detail })

	// 1. BD09 ↔ GCJ02 往返一致
	for (const p of CN_POINTS) {
		try {
			const g = bd09ToGcj02(p.lng, p.lat)
			const back = gcj02ToBd09(g.lng, g.lat)
			push(
				`往返 BD09→GCJ02→BD09 · ${p.name}`,
				near(back.lng, p.lng, 1e-6) && near(back.lat, p.lat, 1e-6),
				`回到 (${back.lng.toFixed(8)}, ${back.lat.toFixed(8)})，容差 1e-6`
			)
		} catch (e) {
			push(`往返 BD09↔GCJ02 · ${p.name}`, false, e.message)
		}
	}

	// 2. WGS84 ↔ GCJ02 往返一致（反算是近似解，容差放宽）
	for (const p of CN_POINTS) {
		try {
			const g = wgs84ToGcj02(p.lng, p.lat)
			const back = gcj02ToWgs84(g.lng, g.lat)
			push(
				`往返 WGS84→GCJ02→WGS84 · ${p.name}`,
				near(back.lng, p.lng, 1e-4) && near(back.lat, p.lat, 1e-4),
				`回到 (${back.lng.toFixed(7)}, ${back.lat.toFixed(7)})，容差 1e-4`
			)
		} catch (e) {
			push(`往返 WGS84↔GCJ02 · ${p.name}`, false, e.message)
		}
	}

	// 3. 国内点必须产生偏移，且量级合理（约 50m ~ 2km）
	for (const p of CN_POINTS) {
		try {
			const g = wgs84ToGcj02(p.lng, p.lat)
			const dLng = Math.abs(g.lng - p.lng)
			const dLat = Math.abs(g.lat - p.lat)
			const okShift = dLng > 0.0005 && dLng < 0.02 && dLat > 0.0005 && dLat < 0.02
			push(`国内加偏量级合理 · ${p.name}`, okShift, `Δlng=${dLng.toFixed(5)} Δlat=${dLat.toFixed(5)}`)
		} catch (e) {
			push(`国内加偏量级 · ${p.name}`, false, e.message)
		}
	}

	// 4. 境外不加偏（这是 GCJ02 算法的已知边界，最容易漏）
	for (const p of ABROAD_POINTS) {
		try {
			const g = wgs84ToGcj02(p.lng, p.lat)
			push(
				`境外原样返回 · ${p.name}`,
				outOfChina(p.lng, p.lat) && g.lng === p.lng && g.lat === p.lat,
				`outOfChina=${outOfChina(p.lng, p.lat)}，返回 (${g.lng}, ${g.lat})`
			)
		} catch (e) {
			push(`境外原样返回 · ${p.name}`, false, e.message)
		}
	}

	// 5. BD09 与 GCJ02 之间也必须存在量级合理的差（防止 BD09 转换写成恒等）
	for (const p of CN_POINTS) {
		try {
			const g = bd09ToGcj02(p.lng, p.lat)
			const d = Math.abs(g.lng - p.lng) + Math.abs(g.lat - p.lat)
			push(`BD09 与 GCJ02 有差 · ${p.name}`, d > 0.0005 && d < 0.05, `合计偏移 ${d.toFixed(5)}`)
		} catch (e) {
			push(`BD09 与 GCJ02 有差 · ${p.name}`, false, e.message)
		}
	}

	// 6. 权威对照（有 fixtures 才跑）
	if (!FIXTURES.length) {
		push('权威对照 fixtures', null, '未填写，待 T1.2 用高德 / 腾讯检索结果回填后生效')
	} else {
		for (const f of FIXTURES) {
			try {
				const g = bd09ToGcj02(f.baidu.lng, f.baidu.lat)
				const d = Math.abs(g.lng - f.amap.lng) + Math.abs(g.lat - f.amap.lat)
				push(`对照高德真值 · ${f.name}`, d < 0.0005, `转换后与高德差值合计 ${d.toFixed(6)}（阈值 0.0005）`)
			} catch (e) {
				push(`对照高德真值 · ${f.name}`, false, e.message)
			}
		}
	}

	return out
}
