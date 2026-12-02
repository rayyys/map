/**
 * 统一的命令行断言跑批入口
 *
 *   npm run check          跑全部（transform + drill + bigdoc + providers + chart + lab2）
 *   npm run check:drill    只跑下钻小样例
 *   npm run check:bigdoc   跑 3538 行真实体量那份
 *   npm run check:transform 只跑坐标转换
 *   npm run check:providers 只跑三家 scheme URL 拼接（T2.1 / T2.5）
 *   npm run check:chart    只跑柱状图 spec 层（T4.4 / 阶段 3）
 *   npm run check:lab2     只跑试验台 lab2（md 解析 → 扁平 rows → 下钻 → option 投影）
 *
 * 另有 `npm run check:port`（`scripts/check-port.mjs`）—— 它不验“逻辑对不对”，
 * 而验“该搬的东西有没有搬漏”（纯函数没被污染、锚定还在、归一化还在）。
 * 两者互补：本脚本的 94 条对某些变异是瞎的（实测：删掉 inferAgg 的文本列名黑名单
 * 后本脚本全绿），具体见 docs/porting-checklist.md 第 5 节。
 *
 * 退出码：有失败项即 1，方便将来挂 CI 或 pre-push hook。
 *
 * 为什么要脚本而不是只在 lab 页点按钮：改一行代码要切浏览器刷新很慢，
 * 而这些断言全是纯 JS，Node 直接跑最快；lab 页那个按钮的价值是**给需求方看**，
 * 两者互补，不是替代关系。
 *
 * --experimental-default-type=module：root package.json 没有 "type" 字段，
 * Node 默认按 CommonJS 解析 .js，而 src 下用的是 ESM 语法。加这个标志即可，
 * 不去改 "type"（动了会干扰 uni-app 构建）。
 */

const name = process.argv[2] || 'all'

const SPECS = {
	transform: () => import('../src/utils/__tests__/transform.spec.js'),
	drill: () => import('../src/utils/__tests__/drill.spec.js'),
	bigdoc: () => import('../src/utils/__tests__/bigdoc.spec.js'),
	providers: () => import('../src/utils/__tests__/providers.spec.js'),
	chart: () => import('../src/utils/__tests__/chart.spec.js'),
	lab2: () => import('../src/composables/__tests__/lab2.spec.js')
}

const targets = name === 'all' ? Object.keys(SPECS) : [name]

if (!targets.every((t) => SPECS[t])) {
	console.error(`未知 spec：${name}，可选 ${Object.keys(SPECS).join(' / ')} / all`)
	process.exit(2)
}

let totalPass = 0
let totalFail = 0
let totalPending = 0

// 坐标转换那套跑完后额外打几个可直接拿去汇报的米数（断言只判对错，不给量级）
async function reportTransformExtras() {
	const t = await import('../src/utils/transform.js')
	const SAMPLES = [
		{ name: '杭州西湖(WGS84)', lng: 120.15, lat: 30.25 },
		{ name: '北京国贸(WGS84)', lng: 116.46, lat: 39.91 }
	]
	console.log('\n实测数值参考：')
	for (const p of SAMPLES) {
		const g = t.wgs84ToGcj02(p.lng, p.lat)
		// 1 度纬度约 111km，据此把度换算成米，便于跟人解释「偏了 500 米」
		const dMeters = Math.hypot(
			(g.lng - p.lng) * 111000 * Math.cos((p.lat * Math.PI) / 180),
			(g.lat - p.lat) * 111000
		)
		console.log(
			`  ${p.name} 加偏后 (${g.lng.toFixed(6)}, ${g.lat.toFixed(6)})，位移约 ${dMeters.toFixed(0)} 米`
		)
	}
}

for (const t of targets) {
	console.log(`\n===== ${t} =====`)
	let rows
	try {
		const mod = await SPECS[t]()
		rows = mod.run()
	} catch (e) {
		console.log(`  ✗ spec 自身抛出异常：${e.message}`)
		totalFail++
		continue
	}
	if (t === 'transform') await reportTransformExtras()
	for (const r of rows) {
		if (r.pass === null) {
			totalPending++
			console.log(`  ·  ${r.name}\n       ${r.detail}`)
		} else if (r.pass) {
			totalPass++
			console.log(`  ✓  ${r.name}\n       ${r.detail}`)
		} else {
			totalFail++
			console.log(`  ✗  ${r.name}\n       ${r.detail}`)
		}
	}
}

console.log(`\n合计：通过 ${totalPass} / 失败 ${totalFail} / 待补 ${totalPending}`)
process.exit(totalFail ? 1 : 0)
