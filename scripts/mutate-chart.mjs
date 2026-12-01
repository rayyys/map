/**
 * 变异测试：故意把 chart.js 改坏，确认 chart.spec.js 真的变红
 *
 *   npm run mutate:chart
 *
 * 为什么这个文件要**改源文件**，而 mutate-providers.mjs 不用：
 * providers 的守卫盯的是 PROVIDERS / MODE_MAP 这类**导出对象的数据**，运行时改属性就够；
 * chart.js 的守卫全在函数内部（entityKey 的实现、canMorph 的比较式、scale 的三元），
 * 而 ESM 的 function/const 导出绑定是**只读**的，`m.entityKey = ...` 只会抛 TypeError。
 * 所以这里只能做源码级替换 —— 代价是必须保证复原，见下方 finally 与 exit 兜底。
 *
 * 每个变异都对应一条具体断言。如果某个变异全绿，说明那条守卫是装饰。
 */

import { readFileSync, writeFileSync } from 'fs'
import { spawnSync } from 'child_process'
import { fileURLToPath } from 'url'
import path from 'path'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const TARGET = path.join(HERE, '..', 'src', 'utils', 'chart.js')
const ORIGIN = readFileSync(TARGET, 'utf8')

/** 变异表：每项是一串 [正则, 替换] ，全部命中才算注入成功 */
const MUTATIONS = {
	// 守卫：key 无重复 / 下钻禁止逐柱过渡
	key_no_discriminator: [
		[/return String\(label == null \? '' : label\)\.trim\(\)/, 'return String(String(label == null ? \'\' : label).length)']
	],
	// 守卫：★★ 柱数相同但实体不同必须判 false（只比长度就会被骗，这是动画说谎的正身）
	morph_by_length: [
		[/return prev\.bands\.every\(\(b, i\) => b\.key === next\.bands\[i\]\.key\)/, 'return true']
	],
	// 守卫：率值列的聚合方式必须是 avg
	ratio_summed: [
		[/const mode = yAgg\.agg === 'ratio' \? 'avg' :/, "const mode = yAgg.agg === 'ratio' ? 'sum' :"]
	],
	// 守卫：量纲自洽（'90%' 是 0.9，不放大就静默错 100 倍）
	ratio_not_scaled: [[/const scale = yAgg\.agg === 'ratio' \? 100 : 1/, 'const scale = 1']],
	// 守卫：yAxis.min 也是 0（截断轴会把 5% 的差画成两倍高）
	baseline_truncated: [[/min: spec\.baseline,/, 'min: null,']],
	// 守卫：option 可 JSON 往返（App 端经 renderjs 序列化会把函数静默丢掉）
	option_carries_function: [[/animationDelay: null,/, 'animationDelay: (i) => i * 15,']]
}

const restore = () => writeFileSync(TARGET, ORIGIN, 'utf8')
process.on('exit', restore)

let escaped = 0
const rows = []

for (const [name, subs] of Object.entries(MUTATIONS)) {
	let src = ORIGIN
	const missed = subs.filter(([re]) => !re.test(src))
	if (missed.length) {
		rows.push({ name, verdict: '注入失败', note: '变异锚点没命中，源码可能已改动，需更新本脚本' })
		escaped++
		continue
	}
	for (const [re, to] of subs) src = src.replace(re, to)
	writeFileSync(TARGET, src, 'utf8')

	const r = spawnSync(process.execPath, ['--experimental-default-type=module', path.join(HERE, 'check.mjs'), 'chart'], {
		encoding: 'utf8',
		cwd: path.join(HERE, '..')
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

restore()

/**
 * 复原自验。别拿 `git diff src/utils/chart.js` 当证据 ——
 * 本仓库里 chart.js 是**未跟踪的新文件**，git diff 对它恒为空，“diff 干净”什么都不能说明。
 * 逐字节比一次才是真凭据，且不一致必须以非零退码报错（否则复原失败会被当成跑绿）。
 */
const restored = readFileSync(TARGET, 'utf8') === ORIGIN

function firstFails(stdout) {
	return (stdout || '')
		.split('\n')
		.filter((l) => l.trim().startsWith('✗'))
		.slice(0, 3)
		.map((l) => l.trim())
		.join(' / ')
}

console.log('\n变异测试：把 chart.js 改坏，确认断言真的变红\n')
for (const r of rows) {
	console.log(`  ${r.verdict.startsWith('被抓到') ? '✓' : '✗'}  ${r.name.padEnd(24)} ${r.verdict}`)
	if (r.note) console.log(`      ${r.note}`)
}
console.log(`\n${escaped === 0 ? '全部变异都被抓到，守卫不是装饰。' : `有 ${escaped} 个变异漏网或注入失败，需补断言。`}`)
console.log(restored ? 'chart.js 已逐字节复原。' : '★ chart.js 未复原！工作区里的 chart.js 与跑本脚本前不一致，请 git checkout 或手工回滚。')
process.exit(escaped || !restored ? 1 : 0)
