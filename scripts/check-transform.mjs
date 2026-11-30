/**
 * 在命令行跑 T1.1 的坐标转换断言，不用开浏览器
 *
 * 用法：npm run check:transform
 * 退出码：有失败项则为 1（方便将来挂到 CI 或 git hook）
 *
 * 为什么要这个文件：lab 页的「运行断言」需要 H5 或真机环境，改一行代码要切窗口刷新；
 * 而这套断言全是纯数学，Node 直接就能跑，写完立刻知道哪条没过。
 *
 * --experimental-default-type=module 的作用：root package.json 没有 "type" 字段，
 * Node 默认把 .js 当 CommonJS，而 src 下的模块用的是 ESM 的 export 语法，
 * 加这个标志让 .js 按 ESM 解析，从而无需为跑测试去改项目配置（改 "type" 会影响 uni-app 构建）。
 */

const spec = await import('../src/utils/__tests__/transform.spec.js')
const transform = await import('../src/utils/transform.js')

const rows = spec.run()

let pass = 0
let fail = 0
let pending = 0
for (const r of rows) {
	if (r.pass === null) {
		pending++
		console.log(`  -  ${r.name}\n       ${r.detail}`)
	} else if (r.pass) {
		pass++
		console.log(`  ✓  ${r.name}\n       ${r.detail}`)
	} else {
		fail++
		console.log(`  ✗  ${r.name}\n       ${r.detail}`)
	}
}

// 附带打印几个实际数值，汇报时「偏移了多少米」要有据可查，不能只说「看起来对」
console.log('\n实测数值参考：')
const SAMPLES = [
	{ name: '杭州西湖(WGS84)', lng: 120.15, lat: 30.25 },
	{ name: '北京国贸(WGS84)', lng: 116.46, lat: 39.91 }
]
for (const p of SAMPLES) {
	const g = transform.wgs84ToGcj02(p.lng, p.lat)
	// 1 度纬度约 111km，据此把度换算成米，便于跟人解释「偏了 500 米」
	const dMeters = Math.hypot(
		(g.lng - p.lng) * 111000 * Math.cos((p.lat * Math.PI) / 180),
		(g.lat - p.lat) * 111000
	)
	console.log(
		`  ${p.name} 加偏后 (${g.lng.toFixed(6)}, ${g.lat.toFixed(6)})，位移约 ${dMeters.toFixed(0)} 米`
	)
}

console.log(`\n通过 ${pass} / 失败 ${fail} / 待填 ${pending}`)
process.exit(fail ? 1 : 0)
