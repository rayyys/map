/**
 * 变异测试：故意把 mock 数据的**生成规则**改坏，确认 bigdoc.spec.js 第十二组真的变红
 *
 *   npm run mutate:data
 *
 * 为什么需要这一份：bigdoc.spec.js 第十二组断的是「柱高有没有差异、周次有没有峰谷、
 * 父子量级接不接得上」，属于**夹具质量**断言。而 v23 之前正是这块没人管，
 * 才让「8 根柱一样高」一直活到用户用眼睛看出来。写完守卫不做变异测试，
 * 就等于不知道自己写的是一张永远绿的装饰（v14 已经记过一次这笔账）。
 *
 * 与 mutate-chart.mjs 的区别：那个改 chart.js，这个改生成器并且必须**重跑生成**，
 * 因为断言读的是产物 weekly-report.js，不是生成器源码。
 * 代价是多两个文件要复原，所以整个循环包在 try/finally 里
 * （不能用 `process.on('exit')` 兜底：exit 回调里禁跑 spawnSync）。
 */

import { readFileSync, writeFileSync } from 'fs'
import { spawnSync } from 'child_process'
import { fileURLToPath } from 'url'
import path from 'path'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..')
const GEN = path.join(HERE, 'gen-mock-doc.mjs')
const MD = path.join(ROOT, 'src', 'mock', 'weekly-report.md')
const JS = path.join(ROOT, 'src', 'mock', 'weekly-report.js')

const ORIGIN_GEN = readFileSync(GEN, 'utf8')
const ORIGIN_MD = readFileSync(MD)
const ORIGIN_JS = readFileSync(JS)

/** 变异表：每项是一串 [字面量, 替换]，全部命中才算注入成功（用字面量而不是正则，避免中文与转义） */
const MUTATIONS = {
	// 守卫：顶层柱高 > 5 倍 —— 抹平大区基数就等于回到 v22 的"一样高"
	flat_region_base: [
		['1000000', '260000'],
		['780000', '260000'],
		['620000', '260000'],
		['450000', '260000'],
		['380000', '260000'],
		['210000', '260000'],
		['130000', '260000'],
		['90000', '260000']
	],
	// 守卫：周次峰谷 > 1.8 倍 —— 把季节因子拉平，双 11 就消失了
	flat_season: [
		['0.82', '1.00'],
		['0.86', '1.00'],
		['0.92', '1.00'],
		['0.95', '1.00'],
		['1.08', '1.00'],
		['1.15', '1.00'],
		['1.55', '1.00'],
		['1.90', '1.00'],
		['1.35', '1.00'],
		['1.05', '1.00'],
		['1.12', '1.00'],
		['1.28', '1.00']
	],
	// 守卫：父子量级比 ∈ 0.65–1.60 —— 城市层乘 3 就等于下钻后总量凭空涨三倍
	child_scale_x3: [['weightAt(CITY_W, i)', 'weightAt(CITY_W, i) * 3']],
	// 守卫：完成率 P10–P90 差 > 15 个百分点 —— 去掉体量项，率值退化成"齐刷刷 9x%"
	flat_rate_band: [['96 - 22 * sizeRatio', '96 - 0 * sizeRatio']],
	// 守卫：行序与体量排名不同向 —— 拿掉 L1 抖动，实体出现顺序又变成从大到小（v23 第二版返工点）
	l1_no_jitter: [["* jitter('L1|' + e)", '* 1']]
}

const gen = () =>
	spawnSync(process.execPath, [GEN], { encoding: 'utf8', cwd: ROOT }).status === 0

const restore = () => {
	writeFileSync(GEN, ORIGIN_GEN, 'utf8')
	// 生成器复原后必须**重跑一次**：产物是生成器算出来的，只还原生成器不还原产物等于没复原
	gen()
}

let escaped = 0
const rows = []

try {
	for (const [name, subs] of Object.entries(MUTATIONS)) {
		let src = ORIGIN_GEN
		const missed = subs.filter(([from]) => !src.includes(from))
		if (missed.length) {
			rows.push({ name, verdict: '注入失败', note: `锚点没命中：${missed.map((x) => x[0]).join(' / ')} → 生成器可能已改动，需更新本脚本` })
			escaped++
			continue
		}
		for (const [from, to] of subs) src = src.split(from).join(to)
		writeFileSync(GEN, src, 'utf8')
		if (!gen()) {
			rows.push({ name, verdict: '生成失败', note: '改坏后连文档都产不出来，断言无从判断' })
			escaped++
			continue
		}

		const r = spawnSync(process.execPath, ['--experimental-default-type=module', path.join(HERE, 'check.mjs'), 'bigdoc'], {
			encoding: 'utf8',
			cwd: ROOT
		})
		const m = /通过 (\d+) \/ 失败 (\d+) \/ 待补 (\d+)/.exec(r.stdout || '')
		if (!m) {
			rows.push({ name, verdict: 'spec 未跑成', note: (r.stderr || r.stdout || '').split('\n')[0] })
			escaped++
			continue
		}
		const fail = Number(m[2])
		if (fail > 0) {
			rows.push({ name, verdict: `被抓到（失败 ${fail} 条）`, note: firstFails(r.stdout) })
		} else {
			rows.push({ name, verdict: '★ 漏网 —— 该守卫是装饰', note: '' })
			escaped++
		}
	}
} finally {
	restore()
}

/**
 * 复原自验：三个文件逐一字节比对。
 * 这里比 mutate-chart.mjs 多一层含义 —— 产物在跑完四个变异后应当与开工前完全一致，
 * 它同时证明了**生成器的确定性**（固定种子）；若不等，说明有人手改了 mock 产物或种子被挪动。
 */
const restored =
	Buffer.compare(readFileSync(GEN), Buffer.from(ORIGIN_GEN, 'utf8')) === 0 &&
	Buffer.compare(readFileSync(MD), ORIGIN_MD) === 0 &&
	Buffer.compare(readFileSync(JS), ORIGIN_JS) === 0

function firstFails(stdout) {
	return (stdout || '')
		.split('\n')
		.filter((l) => l.trim().startsWith('✗'))
		.slice(0, 3)
		.map((l) => l.trim())
		.join(' / ')
}

console.log('\n变异测试：把 mock 生成规则改坏，确认离散度断言真的变红\n')
for (const r of rows) {
	console.log(`  ${r.verdict.startsWith('被抓到') ? '✓' : '✗'}  ${r.name.padEnd(20)} ${r.verdict}`)
	if (r.note) console.log(`      ${r.note}`)
}
console.log(`\n${escaped === 0 ? '全部变异都被抓到，离散度守卫不是装饰。' : `有 ${escaped} 个变异漏网或注入失败，需补断言。`}`)
console.log(restored ? '生成器与两份产物均已逐字节复原。' : '★ 未复原！工作区里的 mock 与跑本脚本前不一致，请 git checkout src/mock 或重跑 npm run gen:mockdoc。')
process.exit(escaped || !restored ? 1 : 0)
