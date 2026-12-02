/**
 * 变异测试：故意把 chart.js 改坏，确认 chart.spec.js 真的变红
 *
 *   npm run mutate:chart
 *
 * 为什么这个文件要**改源文件**，而 mutate-providers.mjs 不用：
 * providers 的守卫盯的是 PROVIDERS / MODE_MAP 这类**导出对象的数据**，运行时改属性就够；
 * chart.js 的守卫全在函数内部（entityKey 的实现、canMorph 的比较式、scale 的格子形态判据），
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
	// v21 改了锚点：canMorph 已拆成 morphState 三态，原来的 `prev.bands.every(...)` 不在那里了
	morph_by_length: [
		[/return b\.every\(\(x\) => set\.has\(x\.key\)\) \? 'reorder' : 'different'/, "return 'same'"]
	],
	// 守卫：率值列的聚合方式必须是 avg
	ratio_summed: [
		[/const mode = yAgg\.agg === 'ratio' \? 'avg' :/, "const mode = yAgg.agg === 'ratio' ? 'sum' :"]
	],
	// 守卫：量纲自洽（'90%' 是 0.9，不放大就静默错 100 倍）。v24 改了锚点：scale 不再由一行三元给出
	// ⚠ 锚点不能跳行写：本仓库源文件是 CRLF，`\n\t` 永远匹不上（首轮就是这里“注入失败”假报成守卫有效）
	ratio_not_scaled: [[/scale = 100/, 'scale = 1'], [/unit = '%'/, "unit = ''"]],
	// 守卫：★ v24 的真 bug 本体 —— 「不可求和」被当成「是百分数」，凭列名就 ×100 标 %
	scale_from_name_only: [
		[/let scale = 1/, "let scale = yAgg.agg === 'ratio' ? 100 : 1"],
		[/let unit = ''/, "let unit = yAgg.agg === 'ratio' ? '%' : ''"]
	],
	// 守卫：不数格子（等于判据退化回只看列名）
	pct_cells_not_counted: [[/if \(c\.ratio\) pctCells\+\+/, 'if (false) pctCells++']],
	// 守卫：全带 % 的判据不能写反（写成 false 就是「完成率那半边全塌」）
	pct_branch_disabled: [[/if \(numCells > 0 && pctCells === numCells\) \{/, 'if (false) {']],
	// 守卫：形态混杂必须报警，不能静默按其中一种画
	mixed_form_silent: [[/if \(pctCells > 0\) \{/, 'if (false) {']],
	// 守卫：轴下限必须含 0（截断轴会把 5% 的差画成两倍高）。v21 改了锚点：min 不再读 baseline
	baseline_truncated: [[/min: spec && spec\.axisMin != null \? spec\.axisMin : 0,/, 'min: null,']],
	// 守卫：option 可 JSON 往返（App 端经 renderjs 序列化会把函数静默丢掉）
	option_carries_function: [[/animationDelay: null,/, 'animationDelay: (i) => i * 15,']],

	// ---- 以下为 v21 自检新增守卫对应的变异 ----
	// 守卫：早退 spec 必须结构完整（v21 的真白屏 bug）
	empty_spec_incomplete: [
		[/\.\.\.EMPTY_SPEC,/, "type: 'bar',\n\t\t\tbands: [],\n\t\t\twarnings: ['本层没有可解析的数值行，已退回表格'],"]
	],
	// 守卫：含负值时轴下限要向下包住（恒 0 会把负柱整条裁掉）
	axis_min_always_zero: [
		[/const axisMin = min < 0 \? -Math\.ceil\(-min \/ ticks\.step\) \* ticks\.step : 0/, 'const axisMin = 0']
	],
	// 守卫：★ 旧层残留时 pickBand 要拒接，不能退回去按下标猜
	pick_falls_back_to_index: [
		[/return bands\.find\(\(b\) => b && b\.key === p\.key\) \|\| null/, 'return bands.find((b) => b && b.key === p.key) || bands[p.i] || null']
	],
	// 守卫：同批仅换序要能说出 reorder，不能一律报成「实体集变了」
	morph_no_reorder_state: [
		[/return b\.every\(\(x\) => set\.has\(x\.key\)\) \? 'reorder' : 'different'/, "return 'different'"]
	],
	// 守卫：grid 不得写 echarts 6 已废弃的 containLabel（v21 就是靠浏览器控制台的警告发现的）
	grid_reintroduce_contain_label: [
		[/grid: \{ left: 12, right: 14, top: 30, bottom: 12 \},/, 'grid: { left: 12, right: 14, top: 30, bottom: 12, containLabel: true },']
	],
	// 守卫：series.name 丢了就是 tooltip 里印出 undefined
	series_no_name: [[/name: y\.name \|\| '',/, "name: '',"]],
	// 守卫：一列都取不到数不能是一张安静的空图
	// （v21 第一轮这个变异漏网过：断言写的 /取不到数值/ 两个分支都命中，于是短路全空分支也能绿）
	null_all_no_warning: [[/if \(nullish === bands\.length\) \{/, 'if (false) {']],
	// 守卫：部分空也要说得出几个排到了末尾
	null_partial_no_warning: [[/else if \(nullish\) \{/, 'else if (false) {']],
	// 守卫：率值列的轴要带 %（量纲只修一半等于没修）
	unit_missing_on_axis: [
		[/unit \? \{ formatter: '\{value\}' \+ unit \} : \{\}/, '{}']
	],

	// ---- 以下为 v21 浏览器实测发现的「显示口径」守卫 ----
	// 守卫：显示文本只能留 2 位（实测到过的 96.1667% 就是这条没实现时输的）
	text_no_round: [[/String\(Number\(a\.toFixed\(2\)\)\)/, 'String(a)']],
	// 守卫：千级整数要加千分位（只钩这个片段是因为整条正则写进字面量里转义容易错）
	text_no_thousand_sep: [[/\/g, ','\)/, "/g, '')"]],
	// 守卫：取不到数得写成 —，不能是空串
	text_null_empty: [[/if \(v == null \|\| !isFinite\(v\)\) return '—'/, "if (v == null || !isFinite(v)) return ''"]],
	// 守卫：负号不能被 Math.abs 吃掉
	text_lost_sign: [[/\(v < 0 \? '-' : ''\) \+ s/, "'' + s"]],
	// 守卫：单位得在显示文本里（否则 tooltip 又回到 96.17 这种无量纲数字）
	text_no_unit: [[/\+ s \+ \(unit \|\| ''\)/, '+ s']],

	// ---- 以下为 v26 第二个壳（DOM 壳）对应的变异 ----
	// 守卫：span<=0 的退化闸。去掉后 NaN 进 style 是静默错（浏览器无视它，柱子全部塌掉且不报错）
	dom_span_guard_off: [[/const usable = bands\.length > 0 && span > 0/, 'const usable = bands.length > 0']],
	// 守卫：DOM 壳里的轴下限不能当 0（v21 那条同构错在第二个壳上的版本）
	dom_axis_min_dropped: [
		[/const pct = \(v\) => Math\.min\(100, Math\.max\(0, \(\(v - axisMin\) \/ span\) \* 100\)\)/, 'const pct = (v) => Math.min(100, Math.max(0, (v / span) * 100))']
	],
	// 守卫：负柱要从基线向下长，不能全部从基线向上
	dom_neg_bar_flipped: [[/bottom: v == null \|\| v >= 0 \? baselinePct : p,/, 'bottom: baselinePct,']],
	// 守卫：★ 跳标签阈值两个壳必须同判据（改完 DOM 壳仍是“自洽”的，只有交叉比对能抬出来）
	dom_rotate_threshold_split: [[/rotate: bars\.length > 6 \? 30 : 0,/, 'rotate: bars.length > 12 ? 30 : 0,']],
	// 守卫：第二个壳也不得凭列名给单位加 %（v24 那个静默错的 DOM 版本）
	dom_unit_hardcoded: [[/text: fmtValue\(v, unit\),/, "text: fmtValue(v, '%'),"]],
	// 守卫：柱高比例必须等于数值比例，换壳不能改变视觉上的倍数关系
	dom_height_doubled: [[/heightPct: v == null \? 0 : Math\.abs\(p - baselinePct\)/, 'heightPct: v == null ? 0 : Math.abs(p - baselinePct) * 2']],
	// 守卫：网格线要铺到 top，浮点边界少了容差就会丢最后一条（轴顶端没线）
	dom_grid_last_tick_lost: [[/v <= top \+ Math\.abs\(span\) \* 1e-9/, 'v < top']]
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
