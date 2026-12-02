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
	// 守卫：option 可 JSON 往返（App 端经 renderjs 序列化会把函数静默丢）
	// v28 换锚点：原来钉的是 `animationDelay: null`，而那个字段本身就是死键、已删
	option_carries_function: [[/animationDurationUpdate: anim\.duration,/, 'animationDurationUpdate: () => anim.duration,']],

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
	dom_grid_last_tick_lost: [[/v <= top \+ Math\.abs\(span\) \* 1e-9/, 'v < top']],

	// ---- 以下为 v27 组身份（分裂补间）对应的变异 ----
	// 守卫：★ 子层身份必须取行标签。图省事改用子层 section.title 是最自然的错写法，
	// 而它不报错、不崩，只是两侧错开、柱子直接淡入 —— 十七组那个假 childOf 就是为这条准备的
	child_groupid_from_title: [
		[/b\.childGroupId = entityKey\(b\.label\)/, "b.childGroupId = entityKey((hit.section && hit.section.title) || b.label)"]
	],
	// 守卫：不可下钻的柱子不能声称自己有下一层（空串不能换成一个真值）
	child_groupid_on_all_bands: [[/childGroupId: '',/, "childGroupId: 'ghost',"]],
	// 守卫：★ crumbs 差一层 —— 这不是编的，是 v27 写 layerGroupId 时真踩的错（跨层断言当场把它抬出来的）
	layer_groupid_off_by_one: [[/cr\[cr\.length - 1\]/, 'cr[cr.length - 2]']],
	// 守卫：子层必须真的带父身份，不能整层都报 root
	layer_groupid_always_root: [[/return cr\.length > 1 \? entityKey\(cr\[cr\.length - 1\]\) : 'root'/, "return 'root'"]],
	// 守卫：groupId 拿不到时退回 root 而不能是 undefined（undefined 会在序列化里整键消失）
	group_id_default_dropped: [
		[/const groupId = typeof opts\.groupId === 'string' && opts\.groupId !== '' \? opts\.groupId : 'root'/, 'const groupId = opts.groupId']
	],
	// 守卫：两个键必须真到 data item 上（series 级开开关不构成对应关系）
	// 锚点靠相邻两行写：data item 里 groupId 与 childGroupId 之间只有缩进，没注释
	group_id_not_carried: [[/groupId,\r?\n(\t+)childGroupId:/, 'childGroupId: $1']],
	child_group_id_hardcoded: [[/childGroupId: typeof b\.childGroupId === 'string' \? b\.childGroupId : ''/, "childGroupId: ''"]],
	// 守卫：morph 开关位置必须在 series（真读取点）。只把「关」写在根 option 的话，
	// 图上照旧在分裂而代码看着是关着的 —— v21~v26 那次虚假安全感的实体，v28 仍然需要它
	morph_switch_at_wrong_level: [
		[/universalTransition: \{ enabled: !!anim\.enabled && MORPH_DIVIDE, divideShape: 'clone' \},/, ''],
		[/animationDurationUpdate: anim\.duration,/, "animationDurationUpdate: anim.duration,\n\t\tuniversalTransition: { enabled: false, divideShape: 'clone' },"]
	],
	// 守卫：第四态 divide 不能被长度比较抢在前面（下钻前后柱数几乎必然不同）
	divide_state_missing: [[/if \(b\.length > 0 && next\.groupId != null && next\.groupId !== ''\) \{/, 'if (false) {']],

	// ---- 以下为 v27 复验「为什么官网丝滑、我们割裂」三条参数改动对应的变异 ----
	// 守卫：可点性提示必须落在 echarts 真读取的 itemStyle 上。
	// 退回死键 hl 就是之前的真实状态：断言全绿、图上毫无效果 —— 这条变异就是那次虚假安全感的实体
	hint_back_to_dead_key: [
		[/itemStyle: b\.drillable \? \{\} : \{ borderColor: '#b9c4d6', borderWidth: 1, borderType: 'dashed' \}/, "hl: b.drillable ? { opacity: 1 } : { opacity: 0.55 }"]
	],
	// 守卫：动画期间不许自带透明度（进出动画的 opacity 归库管，自带半透会被覆盖、也会弄脏压暗语义）
	bar_alpha_polluted: [
		[/\{ borderColor: '#b9c4d6', borderWidth: 1, borderType: 'dashed' \}/, "{ borderColor: '#b9c4d6', borderWidth: 1, opacity: 0.55 }"]
	],
	// 守卫：柱宽退回像素上限就是两个壳一边变粗一边不变（DOM 壳是 width:56%）
	bar_width_pixels: [
		[/barWidth: '56%',/, 'barMaxWidth: 28,']
	],

	// ---- 以下为 v28「关分裂、要顺不要炫」这个决定对应的变异 ----
	// 守卫：分裂总开关必须是关的。这条直接对应本版的决定本身
	morph_divide_turned_back_on: [
		[/const MORPH_DIVIDE = false/, 'const MORPH_DIVIDE = true']
	],
	// 守卫：anim.enabled 只许管动不动画，不许顺手把分裂带活
	morph_tied_to_anim_enabled: [
		[/enabled: !!anim\.enabled && MORPH_DIVIDE,/, 'enabled: !!anim.enabled,']
	],
	// 守卫：时长上限。500ms 是跳槽位飞行时代定的，关分裂后只会被看得拖沓
	duration_too_slow_for_growin: [
		[/duration: 260/, 'duration: 500']
	],
	// 守卫：时长下限。太短等于一闪而过，用户看不出是“长高”而不是“刷新”
	duration_invisible: [
		[/duration: 260/, 'duration: 60']
	],
	// 守卫：已删的 stagger 不许以死键形式回来（从没人消费，钉住它只会给虚假安全感）
	stagger_dead_key_back: [
		[/duration: 260/, 'duration: 260,\n\t\t\tstagger: 15']
	],
	// 守卫：已删的根级 animationDelay 不许回来（注释曾承诺「由壳补」而壳一行没补）
	animation_delay_dead_key_back: [
		[/animationDurationUpdate: anim\.duration,/, 'animationDelay: null,\n\t\tanimationDurationUpdate: anim.duration,']
	]
}

const restore = () => writeFileSync(TARGET, ORIGIN, 'utf8')
process.on('exit', restore)

let escaped = 0
const rows = []

/**
 * ★ 基线预检（v27 加，因为我当场踩中了它）：先拿未变异的源码完整跑一次 check。
 * 不预检的话，一旦断言文件自己语法错 / 本来就有红，每个变异都会因为“失败 > 0”被报成
 * “全被抓到”—— 43 个绿色结论全部零信息。基线不绿就压根不该往下跑。
 */
const base = spawnSync(process.execPath, ['--experimental-default-type=module', path.join(HERE, 'check.mjs'), 'chart'], {
	encoding: 'utf8',
	cwd: path.join(HERE, '..')
})
const bm = /通过 (\d+) \/ 失败 (\d+) \/ 待补 (\d+)/.exec(base.stdout || '')
if (!bm) {
	console.log('基线预检失败：未变异的源码都跑不出断言结果，变异测试的结论无效。')
	console.log((base.stderr || base.stdout || '').split('\n').slice(0, 4).join('\n'))
	process.exit(1)
}
if (Number(bm[2]) > 0) {
	console.log(`★ 基线不绿（未变异就失败 ${bm[2]} 条）：先修断言本身，否则每个变异都会被“本来就在红”伪装成被抓到。`)
	console.log(firstFails(base.stdout))
	process.exit(1)
}
console.log(`基线预检通过：${bm[1]} 条全绿，下面的“被抓到”才有意义。\n`)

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
