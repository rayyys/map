/**
 * 柱状图 spec 层断言集 —— src/utils/chart.js 的验收工具（阶段 3 / T4.4，选型改判 ECharts 后新增）
 *
 *   npm run check:chart
 *
 * 判据设计沿用 providers.spec.js 的原则：**不写「我记得 ECharts 参数长这样」这种会记错的标准答案**，
 * 而用三类自洽判据 —— 跨源一致性（与 drill.distinctEntities 比）、结构自洽（key 唯一、轴序同长）、
 * 症状断言（率值不能 sum 出 170 这种荒谬值）。
 *
 * 夹具用 parse() 现算 agg 而不是手填 —— 手填等于测「我假设 mdparse 会给什么」，
 * 而不是测「它真给了什么」。真实体量部分直接读 weekly-report.md，与 bigdoc.spec.js 同一份源。
 */

import { parse, toNumber } from '../mdparse.js'
import { createDrill, distinctEntities } from '../drill.js'
import {
	buildBar,
	toEChartsOption,
	toDomBars,
	canMorph,
	morphState,
	pickBand,
	EMPTY_SPEC,
	overlapRatio,
	entityKey,
	layerGroupId,
	fmtValue,
	niceTicks
} from '../chart.js'
import { WEEKLY_REPORT_MD } from '../../mock/weekly-report.js'

/** 内联 md → table 对象，agg 由 inferAgg 真算 */
const mk = (md) => parse(md).blocks.filter((b) => b.type === 'table')[0].table

const MD_SUM = `
| 站点 | 周次 | 单量 |
|:--|:--|--:|
| A仓 | W38 | 100 |
| A仓 | W39 | 200 |
| B仓 | W38 | 30 |
`

const MD_RATIO = `
| 站点 | 周次 | 完成率 |
|:--|:--|--:|
| A仓 | W38 | 90% |
| A仓 | W39 | 80% |
| B仓 | W38 | 70% |
| B仓 | W39 | 100% |
`

/**
 * 「不可求和」但**不是百分数**的列 —— v24 抓出的真 bug 形态。
 * `inferAgg` 靠列名（客单/单价/人均…）判它 ratio 是对的，错的是 chart 曾把 ratio 一律等价成 ×100 标 %，
 * 于是 `62.7 元` 被画成 `6,270%`。这一组钉的是两件不同的事能不能分开。
 */
const MD_AVG_PLAIN = `
| 站点 | 周次 | 客单价 |
|:--|:--|--:|
| A仓 | W38 | 60 |
| A仓 | W39 | 70 |
| B仓 | W38 | 20 |
`

/** 同一列里既有 `90%` 又有 `0.8` —— 形态混杂时不能假装它们是同一种量 */
const MD_MIX_RATIO = `
| 站点 | 完成率 |
|:--|--:|
| A仓 | 90% |
| B仓 | 0.8 |
`

/** 含负值的列。下钻场景里亏损/环比差值真会出现，而轴下限以前一律给 0 */
const MD_NEG = `
| 站点 | 盈亏 |
|:--|--:|
| A仓 | -50 |
| B仓 | 10 |
`

const MD_TEXT = `
| 站点 | 周次 | 备注 |
|:--|:--|:--|
| A仓 | W38 | 正常 |
`

const MD_WIDE = (() => {
	const head = '| 区域 | 周次 | 单量 |\n|:--|:--|--:|\n'
	let body = ''
	for (let i = 0; i < 45; i++) body += `| R${i} | W38 | ${i + 1} |\n`
	return head + body
})()

export function run() {
	const out = []
	const push = (name, pass, detail) => out.push({ name, pass, detail })
	const eq = (name, got, want) =>
		push(name, got === want, `实际 ${JSON.stringify(got)} / 期望 ${JSON.stringify(want)}`)
	const ok = (name, cond, detail) => push(name, !!cond, detail)
	/**
	 * 取柱子一律走这里。直接 `.find(...).value` 的实现很脆：一旦 key 失去区分度（正是下面要验的变异），
	 * find 返回 undefined 会把整个 spec 带崩，结果是「靠异常抓到变异」——
	 * 断言集一条也没跑成，汇报时说不清到底守住了什么。
	 */
	const bandOf = (spec, k) => spec.bands.find((b) => b.key === k) || { value: null }

	// ---------- 一、入参与结构 ----------
	let threw = null
	try {
		buildBar({ columns: 1 })
	} catch (e) {
		threw = e.message
	}
	ok('非表格入参抛明确错误（不能静默出空图）', threw && /columns|表格/.test(threw), `实际：${threw}`)

	const tSum = mk(MD_SUM)
	const sSum = buildBar(tSum)
	eq('A仓 单量按 sum 聚合 = 300', bandOf(sSum, 'A仓').value, 300)
	eq('B仓 只有一行也能进 bands', bandOf(sSum, 'B仓').value, 30)
	eq('柱数 = 实体数而不是行数', sSum.bands.length, 2)
	eq('meta 记录了折叠关系（3 行 → 2 柱）', `${sSum.meta.rowCount}/${sSum.meta.bandCount}`, '3/2')

	// 与 drill 的实体去重交叉比对：两处必须说同一件事
	const parsed = parse(WEEKLY_REPORT_MD)
	const bigTable = parsed.blocks.filter((b) => b.type === 'table')[1].table
	const sBig = buildBar(bigTable, { childOf: () => false })
	eq(
		'★ 柱数 == distinctEntities（跟源一致：上百行必须折叠成实体数）',
		sBig.bands.length,
		distinctEntities(bigTable).length
	)
	ok(
		'柱高是跨周期的聚合结果而不是某一行的值（sum 列必须 ≥ 该实体任意单行）',
		(() => {
			const yi = bigTable.columns.indexOf(sBig.y.name)
			const b = sBig.bands[0]
			const rowVals = bigTable.rows
				.filter((r) => entityKey(r[0]) === b.key)
				.map((r) => toNumber(r[yi]))
				.filter(Boolean)
				.map((c) => c.value)
			return rowVals.length && b.value >= Math.max(...rowVals) - 1e-9
		})(),
		`首柱 ${sBig.bands[0].value} / 该实体最大单行 ${Math.max(
			...bigTable.rows
				.filter((r) => entityKey(r[0]) === sBig.bands[0].key)
				.map((r) => (toNumber(r[bigTable.columns.indexOf(sBig.y.name)]) || { value: 0 }).value)
		)}`
	)
	eq(
		'★ 柱值 == 独立重算该实体各行的累加（跨源比对，不靠我拍的量级）',
		(() => {
			const yi = bigTable.columns.indexOf(sBig.y.name)
			const b = sBig.bands[0]
			const manual = bigTable.rows
				.filter((r) => entityKey(r[0]) === b.key)
				.reduce((a, r) => {
					const c = toNumber(r[yi])
					return a + (c ? c.value : 0)
				}, 0)
			return Math.abs(manual - b.value) < 1e-6
		})(),
		true
	)
	eq('折叠后 collapsed 标记为真', sBig.meta.collapsed, true)

	const keys = sBig.bands.map((b) => b.key)
	eq('key 无重复（重复会让柱子互相覆盖）', new Set(keys).size, keys.length)
	eq(
		'同一张表跑两次 key 序列完全相同（确定性，动画才有的比）',
		JSON.stringify(buildBar(bigTable, { childOf: () => false }).bands.map((b) => b.key)),
		JSON.stringify(keys)
	)

	// ---------- 二、身份与归一化边界 ----------
	eq('entityKey 只做 trim', entityKey('  杭州  '), '杭州')
	ok(
		'★ 不同实体必须得到不同 key（撞 key 会让两组数据静默合成一根柱子）',
		entityKey('A仓') !== entityKey('B仓') && entityKey('杭州') !== entityKey('杭州站'),
		`A仓→${entityKey('A仓')} / B仓→${entityKey('B仓')} / 杭州→${entityKey('杭州')} / 杭州站→${entityKey('杭州站')}`
	)
	ok(
		'★ entityKey 不得削后缀：「杭州市」与「杭州」必须是两个 key',
		entityKey('杭州市') !== entityKey('杭州'),
		`「杭州市」→${entityKey('杭州市')} / 「杭州」→${entityKey('杭州')}`
	)
	const tSuffix = mk(`
| 实体 | 单量 |
|:--|--:|
| 杭州 | 1 |
| 杭州市 | 2 |
`)
	eq('同名前后缀实体不会被并进一根柱子', buildBar(tSuffix).bands.length, 2)

	// ---------- 三、率值与正交维度（本项目的两条老坑，换图层不会自动消失）----------
	const sRatio = buildBar(mk(MD_RATIO))
	eq('率值列的聚合方式必须是 avg 不是 sum', sRatio.y.mode, 'avg')
	ok(
		'★ 率值未加 sum（加总 A仓 会得到 170 这种荒谬值，真实均值 85）',
		sRatio.bands.every((b) => b.value === null || b.value <= 100),
		sRatio.bands.map((b) => `${b.key}=${b.value}`).join(' ')
	)
	eq('首柱是 85（90 与 80 的均值，按百分数给）', sRatio.bands[0].value, 85)
	ok(
		'★ 量纲自洽：unit 是 % 时柱高必须是百分数而不是 0~1 小数（否则标签静默错 100 倍）',
		sRatio.y.unit !== '%' || sRatio.bands.every((b) => b.value === null || b.value > 1),
		`unit=${sRatio.y.unit} scale=${sRatio.y.scale} 首柱=${sRatio.bands[0].value} rawValue=${sRatio.bands[0].rawValue}`
	)
	ok(
		'警告里点明「未加权均值」（不声明就是骗人）',
		sRatio.warnings.some((w) => /未加权/.test(w)),
		sRatio.warnings.join(' | ')
	)
	ok(
		'带周次列 → 必须声明周期维度会丢失',
		sRatio.warnings.some((w) => /周期|丢失/.test(w)),
		sRatio.warnings.join(' | ')
	)
	ok(
		'Y 列自动跳过纯文本列（备注列不可求和）',
		(() => {
			try {
				buildBar(mk(MD_TEXT))
				return false
			} catch (e) {
				return /数值列/.test(e.message)
			}
		})(),
		'应当因「没有可画柱状的数值列」而明确报错，不是画出一根空图'
	)

	// ---------- 四、轴与刻度 ----------
	eq('★ baseline 恒为 0（截断轴会把 5% 的差画成两倍高）', sSum.baseline, 0)
	eq('yAxis.min 也是 0（投影后不能丢）', toEChartsOption(sSum).yAxis.min, 0)
	ok('刻度顶格 ≥ 最大柱高（柱子不会顶出画布）', sSum.ticks.top >= 300, `top=${sSum.ticks.top}`)
	ok('刻度步长为正', sSum.ticks.step > 0, `step=${sSum.ticks.step}`)
	eq('全零表不炸（niceTicks(0) 给 1）', niceTicks(0).top, 1)
	eq('负数入参不炸', niceTicks(-5).top, 1)

	// ---------- 五、ECharts 投影：跨层序列化是这个方案最容易死的地方 ----------
	const opt = toEChartsOption(sBig)
	const roundTrip = JSON.parse(JSON.stringify(opt))
	const diffKeys = (a, b, path = '') => {
		if (a === b) return ''
		if (a && b && typeof a === 'object' && typeof b === 'object') {
			const ka = Object.keys(a)
			// 序列化最常丢的是「值为 undefined 的字段」，所以先比键个数再比内容
			if (ka.length !== Object.keys(b).length) return `${path}[键数 ${ka.length}≠${Object.keys(b).length}]`
			return ka.map((k) => diffKeys(a[k], b[k], `${path}.${k}`)).find((s) => s) || ''
		}
		return `${path}(${JSON.stringify(a)}→${JSON.stringify(b)})`
	}
	ok(
		'★ option 可 JSON 往返且不丢字段（App 端经 renderjs 传视图层会序列化，函数会被静默丢弃）',
		diffKeys(opt, roundTrip) === '',
		diffKeys(opt, roundTrip) ? `丢在 ${diffKeys(opt, roundTrip)}` : '全部字段可序列化'
	)
	ok('option 内不含任何函数', !JSON.stringify(opt).includes('function'), 'formatter 请由壳挂')
	eq(
		'xAxis.data 与 bands 同序（下标回查不会错位）',
		opt.xAxis.data.join('|'),
		sBig.bands.map((b) => b.label).join('|')
	)
	eq(
		'★ series.itemId 用的是数据 key 不是下标（否则动画会说谎）',
		opt.series[0].data[0].itemId,
		sBig.bands[0].key
	)
	/*
	 * v27 把开关从根 option（死键，无人读）搬到 series（真读取点）并开了 clone；
	 * v28 又把它关了，但**必须关在真位置上** —— 这条断言守的是后半件事：
	 * 「关掉」如果只写在根 option，图上照旧在分裂而没人知道（v21~v26 就是这么活的）。
	 * 开关的取舍理由不在断言里，在 chart.js 的注释与 docs/learn-chart.md 5.6（带实测数字）。
	 */
	ok(
		'★ 分裂补间必须是关的，而且关在 series 级真读取点（根 option 那个死键不存在）',
		!!opt.series[0].universalTransition && opt.series[0].universalTransition.enabled === false && opt.universalTransition === undefined,
		`series=${JSON.stringify(opt.series[0].universalTransition)} / root=${JSON.stringify(opt.universalTransition)}`
	)
	/*
	 * 「要顺不要炫」这个决定的加固：anim.enabled 只许管「动不动画」，
	 * 不许顺便把 morph 分裂带活 —— 否则只要有人为了开关动画改了 anim，分裂就静悄悄回来了。
	 */
	ok(
		'★ 即使 anim.enabled=true 也不得把分裂补间带活（两者是两个独立决定）',
		toEChartsOption({ ...sBig, animation: { enabled: true, duration: 260 } }).series[0].universalTransition.enabled === false &&
			toEChartsOption({ ...sBig, animation: { enabled: true, duration: 260 } }).animation === true,
		JSON.stringify(toEChartsOption({ ...sBig, animation: { enabled: true, duration: 260 } }).series[0].universalTransition)
	)
	ok(
		'★ 关了动画的 spec 不该拿到开着的开关（EMPTY_SPEC 走的是同一张投影）',
		(toEChartsOption(EMPTY_SPEC).series[0].universalTransition || {}).enabled === false,
		JSON.stringify(toEChartsOption(EMPTY_SPEC).series[0].universalTransition)
	)
	/*
	 * 死键清扫（v28）。这条直接对应本仓踩了四次的同一类错：
	 * 根级 universalTransition、data[].hl、spec.animation.stagger、根级 animationDelay ——
	 * 全都是「断言绿着、图上没效果」。字段已删，这条钉它不许以死键形式回来；
	 * 而动画必须真的还开着（落到 echarts 真读的 animation/animationDurationUpdate 上）。
	 */
	ok(
		'★ 死键不得复活：option 无 animationDelay、spec.animation 无 stagger，但动画字段本体必须在',
		!('animationDelay' in opt) &&
			!('stagger' in sBig.animation) &&
			!('stagger' in EMPTY_SPEC.animation) &&
			opt.animation === true &&
			typeof opt.animationDurationUpdate === 'number',
		`option.animation=${opt.animation} / durationUpdate=${opt.animationDurationUpdate} / spec.animation=${JSON.stringify(sBig.animation)}`
	)
	/*
	 * 这条以前钉的是 `d.hl.opacity < 1`，而 hl 是个**死键**（全仓没任何地方读它）：
	 * 断言绿着，图上却从来没压暗过。现在钉 echarts 真读取的 `itemStyle`。
	 */
	ok(
		'不可下钻的柱子带描边（钉 echarts 真读取的 itemStyle，不是没人读的 hl）',
		opt.series[0].data.every((d, i) => (sBig.bands[i].drillable ? !(d.itemStyle || {}).borderWidth : (d.itemStyle || {}).borderWidth > 0)),
		JSON.stringify(opt.series[0].data.map((d) => d.itemStyle))
	)
	ok(
		'★ 任何柱子都不得自带 opacity<1（进出动画的透明度归库管；压暗一律用描边，见 lab.vue .bars-bar.dim）',
		opt.series[0].data.every((d) => (d.itemStyle || {}).opacity === undefined || (d.itemStyle || {}).opacity === 1),
		JSON.stringify(opt.series[0].data.map((d) => (d.itemStyle || {}).opacity))
	)
	/*
	 * 这是一条**参数区间**守卫，不是症状守卫，得说清它守的是什么：
	 * v28 关掉分裂后，跨层过渡只剩「每根柱各自从基线长高」的纵向位移，
	 * 500ms 是给跳槽位飞行定的，留在现在只会显得拖沓；而低于 200ms 用户看不清长高过程。
	 * 它挡不住「时长在区间内但还是难看」（那只能靠眼睛 + scripts/anim-probe.js），
	 * 但能挡住把它改回旧值时没人问一句。
	 */
	ok(
		'★ 关分裂后只剩纵向位移，duration 必须落在 200–350ms（500 是跳槽位飞行时代的值）',
		buildBar(bigTable).animation.duration >= 200 && buildBar(bigTable).animation.duration <= 350,
		`duration=${buildBar(bigTable).animation.duration}`
	)
	eq('45 行表柱数就是 45（无周期列时不折叠）', buildBar(mk(MD_WIDE)).bands.length, 45)

	// ---------- 六、canMorph：这条直接决定动画语不语义正确 ----------
	const prev = buildBar(mk(MD_SUM))
	const sameRowsDiffCol = buildBar(mk(MD_SUM), { yCol: '单量' })
	ok('同一批实体（换列/刷新）允许逐柱过渡', canMorph(prev, sameRowsDiffCol), 'key 序列相同')
	const next = buildBar(bigTable, { childOf: () => false })
	// 用真实下钻一层来验：父层（大区表）与子层（某大区下的城市）必然换了一批实体
	const d = createDrill(parsed)
	const parentSpec = buildBar(d.current().table, { childOf: (l) => d.childOf(l) })
	const first = parentSpec.bands.find((b) => b.drillable)
	let morphAcrossLevels = null
	if (first && d.enter(first.label, null).ok) {
		morphAcrossLevels = { prev: parentSpec, next: buildBar(d.current().table), label: first.label }
		d.popTo(0)
	}
	ok(
		'★ 真实下钻一层后禁止逐柱过渡（换了一批实体）',
		morphAcrossLevels ? canMorph(morphAcrossLevels.prev, morphAcrossLevels.next) === false : null,
		morphAcrossLevels
			? `由「${morphAcrossLevels.label}」进入下一层，父 ${morphAcrossLevels.prev.bands.length} 柱 / 子 ${morphAcrossLevels.next.bands.length} 柱`
			: '未找到可下钻行（属夹具问题，待补）'
	)
	const sameLenDiffKey = {
		type: 'bar',
		bands: next.bands.map((b, i) => ({ ...b, key: `X${i}` }))
	}
	ok(
		'★★ 柱数相同但实体不同 —— 必须判 false（这是最阴险的情况，长度比较会被骗）',
		canMorph(next, sameLenDiffKey) === false,
		`prev=${next.bands.map((b) => b.key).join(',')} / next=X0..X${next.bands.length - 1}`
	)
	ok('柱数不同判 false', canMorph(prev, { type: 'bar', bands: [prev.bands[0]] }) === false, '1 vs 2')
	ok('入参缺失判 false 不抛错', canMorph(null, prev) === false && canMorph(prev, null) === false, '')
	ok(
		'同实体但顺序变了判 false（宁可少动也不乱动）',
		canMorph(prev, { type: 'bar', bands: [...prev.bands].reverse() }) === false,
		'排序变化会让第 i 根柱子对应到别的实体'
	)

	// ---------- 七、重叠度 ----------
	const childLike = { type: 'bar', bands: [{ key: '华东' }, { key: '某某' }] }
	ok(
		'overlapRatio 能算出父子层实体重叠（华东那根柱子是唯一延续的）',
		Math.abs(overlapRatio({ type: 'bar', bands: [{ key: '华东' }, { key: '华南' }] }, childLike) - 0.5) <
			1e-9,
		'期望 0.5'
	)
	eq('父子层无交集时重叠为 0', overlapRatio({ type: 'bar', bands: [{ key: '甲' }] }, childLike), 0)
	eq('入参缺失时重叠为 0 不抛错', overlapRatio(null, childLike), 0)

	// ---------- 八、空态与残缺入参（v21 自检新增）----------
	/*
	 * 这一节的存在理由是一个真崩过的路径：buildBar 的早退分支只返了 5 个字段，
	 * 而 toEChartsOption 在**另一个 computed** 里裸调，读到 spec.animation.enabled 就抛 TypeError
	 * —— 渲染期异常等于白屏。当时 45 条全绿，因为它只投影过有数据的 spec。
	 *
	 * 还要记一条实测事实：parse() 对「只有表头没有数据行」的表会把 agg 判成 label，
	 * 于是它走的是 pickColumns 抛错分支而不是这里的早退分支 —— 两条空表路径行为不同，
	 * 早退分支必须手工构造 table 对象才测得到。本节破例不用 mk() 就是这个原因。
	 */
	const T_ROWS_EMPTY = {
		columns: ['城市', '单量'],
		rows: [],
		agg: [{ name: '城市', agg: 'label' }, { name: '单量', agg: 'sum' }]
	}
	const T_KEY_EMPTY = {
		columns: ['城市', '单量'],
		rows: [['', '5'], ['  ', '6']],
		agg: [{ name: '城市', agg: 'label' }, { name: '单量', agg: 'sum' }]
	}
	for (const [nm, tt] of [['rows 为空', T_ROWS_EMPTY], ['首列全空', T_KEY_EMPTY]]) {
		const s = buildBar(tt)
		ok(
			`${nm}：早退 spec 字段齐全（x/y/ticks/animation 都得在）`,
			!!(s.x && s.y && s.ticks && s.animation) && s.baseline === 0 && s.axisMin === 0,
			Object.keys(s).join(',')
		)
		let e2 = null
		try {
			toEChartsOption(s)
		} catch (e) {
			e2 = e.message
		}
		push(`${nm}：★ 投影不抛错（抛了就整页白屏）`, e2 === null, `实际：${e2}`)
		ok(`${nm}：bands 为空且带一句能看懂的 warning`, s.bands.length === 0 && s.warnings.length > 0, JSON.stringify(s.warnings))
	}
	const noThrow = (fn) => {
		try {
			fn()
			return true
		} catch (e) {
			return false
		}
	}
	ok('EMPTY_SPEC 可直接投影', noThrow(() => toEChartsOption(EMPTY_SPEC)), '')
	ok('残缺 spec（空对象）投影不抛', noThrow(() => toEChartsOption({})), '')
	ok('null 入参投影不抛', noThrow(() => toEChartsOption(null)), '')

	// ---------- 九、轴下限：必须含 0，但不等于下限是 0 ----------
	const sNeg = buildBar(mk(MD_NEG))
	ok('非负数据轴下限仍为 0（原「不截断轴」语义不变）', sSum.axisMin === 0, `axisMin=${sSum.axisMin}`)
	ok('含负值时轴下限向下包住它（负柱不会被整条裁掉）', sNeg.axisMin <= -50, `axisMin=${sNeg.axisMin}`)
	ok('轴仍包含 0（这不是截断轴）', sNeg.baseline === 0 && sNeg.ticks.top >= 10, `top=${sNeg.ticks.top}`)
	ok('含负值要说得出来，不能让人以为是没数据', sNeg.warnings.some((w) => /负值/.test(w)), JSON.stringify(sNeg.warnings))
	push('投影后的 yAxis.min 等于 axisMin（负值不会被轴下界吃掉）', toEChartsOption(sNeg).yAxis.min === sNeg.axisMin, `${toEChartsOption(sNeg).yAxis.min} vs ${sNeg.axisMin}`)

	// ---------- 十、Y 列取不到数不能是一张安静的空图 ----------
	const T_NOVAL = {
		columns: ['城市', '单量'],
		rows: [['A', '—'], ['B', 'N/A']],
		agg: [{ name: '城市', agg: 'label' }, { name: '单量', agg: 'sum' }]
	}
	const T_PARTIAL = {
		columns: ['城市', '单量'],
		rows: [['A', '—'], ['B', '30'], ['C', '70']],
		agg: [{ name: '城市', agg: 'label' }, { name: '单量', agg: 'sum' }]
	}
	const sNoval = buildBar(T_NOVAL)
	const sPartial = buildBar(T_PARTIAL)
	push('实体进 bands 但值为 null（不静默丢行）', sNoval.bands.length === 2 && sNoval.bands.every((b) => b.value === null), JSON.stringify(sNoval.bands))
	/*
	 * 判据必须区分「全空」与「部分空」两套文案。上一版这里写的是 /取不到数值/，
	 * 而两个分支的话术都含这四个字 —— 变异测试把全空分支短路后断言照样绿，
	 * 那是断言自己的 bug，不是实现的问题。
	 */
	ok('全空要说清「图会是空的」，不能只用部分空那句充数', sNoval.warnings.some((w) => /图会是空的/.test(w)), JSON.stringify(sNoval.warnings))
	ok('部分空要说清几个排到末尾', sPartial.warnings.some((w) => /1 个实体取不到数值/.test(w) && /排到末尾/.test(w)), JSON.stringify(sPartial.warnings))
	push('部分空时 null 柱真的排在最后（不是丢掉）', sPartial.bands[sPartial.bands.length - 1].value === null && sPartial.bands[0].value === 70, JSON.stringify(sPartial.bands.map((b) => [b.key, b.value])))

	// ---------- 十一、投影层归位（v21）----------
	const oSum = toEChartsOption(sSum)
	const oRate = toEChartsOption(sRatio)
	ok('tooltip 结构由协议层给，不再只在壳里硬写', !!oSum.tooltip && oSum.tooltip.trigger === 'axis' && oSum.tooltip.confine === true, JSON.stringify(oSum.tooltip))
	push('series.name 带上列名（否则 tooltip 会印出 undefined: 300）', oSum.series[0].name === '单量', `实际：${oSum.series[0].name}`)
	/*
	 * v21 浏览器实测把这条从「开 containLabel」反成「不得写 containLabel」：
	 * echarts 6.1 里它是 legacy 开关，写了会打警告并降级成只算 axisLabel（不算轴名），
	 * 不写则走默认 outerBoundsMode:'auto' —— 本来就不会裁大数值轴标签。
	 */
	ok('grid 不写已废弃的 containLabel，但边距仍是数字（靠 echarts 6 默认 outerBounds 收边）', oSum.grid.containLabel === undefined && typeof oSum.grid.left === 'number', JSON.stringify(oSum.grid))
	ok('X 轴标签交给 echarts 判重叠而不是写死跳格', oSum.xAxis.axisLabel.interval === 'auto' && oSum.xAxis.axisLabel.hideOverlap === true, JSON.stringify(oSum.xAxis.axisLabel))
	ok('非率值列的 axisLabel 里没有 formatter 键（undefined 会被序列化吞掉，破坏往返不丢字段）', !('formatter' in oSum.yAxis.axisLabel), JSON.stringify(oSum.yAxis.axisLabel))
	ok('率值列的 Y 轴带 %（量纲只修一半等于没修）', oRate.yAxis.axisLabel.formatter === '{value}%', JSON.stringify(oRate.yAxis.axisLabel))
	ok('单位跟着 data item 走而不是开自定义顶层 option 字段', oRate.series[0].data[0].unit === '%' && !('_unit' in oRate), JSON.stringify(oRate.series[0].data[0]))

	// ---------- 十二、点击载荷不能只信下标 ----------
	/*
	 * 从逻辑层改了 spec 到视图层重绘完成之间有一个窗口，期间回传的 dataIndex 是旧图的。
	 * 拿它去查新 bands 就是「点杭州、进了宁波」——不报错的数据错。
	 */
	const BANDS = [{ key: '杭州', label: '杭州' }, { key: '宁波', label: '宁波' }]
	eq('pickBand 按 itemId 命中（即使 i 不一致也以身份为准）', (pickBand(BANDS, { i: 1, key: '杭州' }) || {}).key, '杭州')
	push('★ 旧层残留时拒接而不是按下标猜', pickBand(BANDS, { i: 0, key: '广州' }) === null, 'key 找不到却按 i 取，就是数据错')
	eq('pickBand 兼容纯下标载荷', (pickBand(BANDS, 1) || {}).key, '宁波')
	eq('pickBand 下标越界返回 null', pickBand(BANDS, 9), null)
	eq('pickBand bands 不是数组返回 null', pickBand(null, 0), null)
	eq('pickBand 空载荷返回 null', pickBand(BANDS, null), null)

	// ---------- 十三、morph 四态（第四态 divide 见第十七组）----------
	const PAIR = { type: 'bar', bands: [{ key: 'a' }, { key: 'b' }] }
	eq('同批同序 = same', morphState(PAIR, { type: 'bar', bands: [{ key: 'a' }, { key: 'b' }] }), 'same')
	eq('★ 同批仅换序 = reorder（实体集没变，不能报成「实体集变了」）', morphState(PAIR, { type: 'bar', bands: [{ key: 'b' }, { key: 'a' }] }), 'reorder')
	eq('含不同实体 = different', morphState(PAIR, { type: 'bar', bands: [{ key: 'a' }, { key: 'c' }] }), 'different')
	eq('柱数不等 = different', morphState(PAIR, { type: 'bar', bands: [{ key: 'a' }] }), 'different')
	ok('canMorph 与 morphState===same 同口径', canMorph(PAIR, PAIR) === true && canMorph(PAIR, { type: 'bar', bands: [{ key: 'b' }, { key: 'a' }] }) === false, '')

	// ---------- 十四、显示口径（v21 浏览器实测补）----------
	/*
	 * 浏览器里看到完成率列的 tooltip 印 `96.1667%`，而轴上是 0%/25%/50%。
	 * value 带 toFixed(4) 是给柱高用的，不能拿去直接给人看；
	 * 而“留几位”属于数据语义，写在壳里就等于每个壳各自一套，所以放到协议层。
	 */
	eq('fmtValue 率值最多留 2 位（就是实测到 96.1667% 那一条）', fmtValue(96.1667, '%'), '96.17%')
	eq('fmtValue 千级整数加千分位', fmtValue(38100, ''), '38,100')
	eq('fmtValue 负值保住符号（不能因为取绝对值就把亏损画成正数）', fmtValue(-1234.567, ''), '-1,235')
	push('fmtValue 对 null/undefined/Infinity 一律给 —，不给空串也不给 NaN',
		fmtValue(null, '%') === '—' && fmtValue(undefined, '') === '—' && fmtValue(Infinity, '') === '—',
		`实际 ${JSON.stringify([fmtValue(null, '%'), fmtValue(undefined, ''), fmtValue(Infinity, '')])}`)
	eq('率值 data item 带 text，tooltip 直接用它', oRate.series[0].data[0].text, '85%')
	push('取不到数的柱子 text 也是 —（不能显示成 undefined 或 0）',
		toEChartsOption(sNoval).series[0].data.every((d) => d.text === '—'),
		JSON.stringify(toEChartsOption(sNoval).series[0].data.map((d) => [d.value, d.text])))
	ok('text 是字符串而不是 undefined（JSON 往返不丢字段这条强不变量不能破）',
		typeof oSum.series[0].data[0].text === 'string', JSON.stringify(oSum.series[0].data[0]))

	// ---------- 十五、率值 ≠ 百分数（v24 写 learn-chart 时量出来的真 bug）----------
	/*
	 * 判据必须拆成两条：**「不可求和」由列名 + 值形态共同决定，「是百分数」只由值形态决定**。
	 * 合成一条就会把「客单价 62.7 元」画成 6,270% —— 静默错，两列数据看着都正常、不报错不崩。
	 * 这一组的来源不是「想到要测」，而是给文档写「换 Y 列会不会 reorder」这个例子时顺手量的。
	 */
	const tPlain = mk(MD_AVG_PLAIN)
	const sPlain = buildBar(tPlain)
	const oPlain = toEChartsOption(sPlain)
	ok(
		'前提成立：mdparse 真把「客单价」判成 ratio（否则下面全在测空气）',
		tPlain.agg.some((a) => a.name === '客单价' && a.agg === 'ratio'),
		JSON.stringify(tPlain.agg)
	)
	eq('★ 列名判 ratio 但格子里没有 % → scale 保持 1（旧实现这里是 100）', sPlain.y.scale, 1)
	eq('★ 同理 unit 是空串，不能凭列名给轴加 %', sPlain.y.unit, '')
	eq('柱高按原值取均值：A仓 = 65 而不是 6500', bandOf(sPlain, 'A仓').value, 65)
	ok(
		'必须留一条 warning 说破「只因列名被判为不可求和」（不声明就是骗人）',
		sPlain.warnings.some((w) => /只因列名/.test(w)),
		sPlain.warnings.join(' | ')
	)
	push(
		'投影侧同步：data item 不带 %、轴没有 formatter 键、tooltip 印 65',
		oPlain.series[0].data[0].unit === '' && oPlain.series[0].data[0].text === '65' && !('formatter' in oPlain.yAxis.axisLabel),
		JSON.stringify({ d: oPlain.series[0].data[0], y: oPlain.yAxis.axisLabel })
	)
	// 反向保护：修「不要乱 ×100」最容易顺手把真的百分数列也弄坏，所以另一边必须同时钉住
	ok(
		'★ 反向不误伤：格子真带 % 的列仍然 ×100 并标 %（完成率那半边不能被修坏）',
		sRatio.y.scale === 100 && sRatio.y.unit === '%',
		`scale=${sRatio.y.scale} unit=${JSON.stringify(sRatio.y.unit)}`
	)
	const sMix = buildBar(mk(MD_MIX_RATIO))
	push(
		'★ 形态混杂（一格 90%、一格 0.8）时按不带 % 画，且必须报警',
		sMix.y.scale === 1 && sMix.warnings.some((w) => /混杂/.test(w)),
		`scale=${sMix.y.scale} warn=${sMix.warnings.filter((w) => /只因列名|混杂/.test(w)).join(' | ')}`
	)
	const sBigPrice = buildBar(bigTable, { yCol: '客单价' })
	ok(
		'真实周报「客单价」列落在元的量级（<1000），不是被放大 100 倍的百分数',
		sBigPrice.y.unit === '' && sBigPrice.bands.every((b) => b.value === null || Math.abs(b.value) < 1000),
		sBigPrice.bands.slice(0, 3).map((b) => `${b.key}=${b.value}`).join(' ')
	)

	// ---------- 十六、第二个壳：DOM 投影必须与 echarts 壳说同一件事（v26）----------
	/*
	 * v16 起「选型可逆」只是设计意图 —— DOM 壳一行也没写过（见 learn-chart.md 3.2 与 14.0）。
	 * v25 用户定了「只做柱状图」，DOM 壳唯一致命短板（`<view>` 画不了折线）不存在了，这组把它落成代码。
	 * ★ 判据重心放在**跨壳一致性**而不是绝对值：两个壳各自独立读同一份 spec，只要有一处
	 *   口径不同（基线、单位、跳标签阈值）就红 —— 与第一组拿 drill.distinctEntities 交叉比
	 *   bands.length 是同一种做法。单壳自洽的断言只能证「它自洽」，不能证「两个壳同口径」。
	 */
	const dSum = toDomBars(sSum)
	const domRoundTrip = JSON.stringify(JSON.parse(JSON.stringify(dSum))) === JSON.stringify(dSum)
	ok('DOM 壳输出 JSON-safe（往返不增删字段；函数进来会被静默丢，这条防串味）', domRoundTrip, Object.keys(dSum).join(','))
	eq('bars 与 bands 同长同序 —— 壳里 @click 直接拿下标才安全', dSum.bars.map((b) => b.key).join(','), sSum.bands.map((b) => b.key).join(','))
	push(
		'★ 跨壳：DOM 的柱序必须等于 echarts 的 xAxis.data（两个壳共用同一个下标语义）',
		dSum.bars.map((b) => b.label).join('|') === oSum.xAxis.data.join('|'),
		JSON.stringify({ dom: dSum.bars.map((b) => b.label), ec: oSum.xAxis.data })
	)
	ok(
		'★ 跨壳：heightPct 与 echarts 柱值对同一个 span 成比例（heightPct = |v| / (top - axisMin) * 100）',
		dSum.bars.every((b, i) => {
			const v = oSum.series[0].data[i].value
			const span = sSum.ticks.top - sSum.axisMin
			return Math.abs(b.heightPct - (Math.abs(v) / span) * 100) < 1e-6
		}),
		JSON.stringify({ pct: dSum.bars.map((b) => b.heightPct), val: oSum.series[0].data.map((d) => d.value), top: sSum.ticks.top })
	)
	ok(
		'★ 两根柱的高度比 == 数值比（换壳不能改变视觉比例，那是最隐蔽的谎）',
		Math.abs(dSum.bars[0].heightPct * Math.abs(oSum.series[0].data[1].value) - dSum.bars[1].heightPct * Math.abs(oSum.series[0].data[0].value)) < 1e-6,
		`dom=${dSum.bars.map((b) => b.heightPct.toFixed(2))} ec=${oSum.series[0].data.map((d) => d.value)}`
	)
	// 含负值那一半：基线必须离开底边，否则「轴含 0」在 DOM 壳里又会被读成「下限是 0」（v21 同构错）
	const dNeg = toDomBars(sNeg)
	ok(
		'★ 含负值时基线不在 0%，且负柱从基线向下长（bottom + height 必须回到基线）',
		dNeg.baselinePct > 0 &&
			dNeg.bars.some((b) => b.value < 0 && b.bottom < dNeg.baselinePct && Math.abs(b.bottom + b.heightPct - dNeg.baselinePct) < 1e-6),
		JSON.stringify({ base: dNeg.baselinePct, bars: dNeg.bars.map((b) => [b.value, b.bottom, b.heightPct]) })
	)
	const dRate = toDomBars(sRatio)
	const oRateDom = toEChartsOption(sRatio)
	ok(
		'★ 跨壳 text 同口径：% 列的显示文本逐柱与 echarts 壳一致（留几位属于协议层，不得各壳一套）',
		dRate.bars.every((b, i) => b.text === oRateDom.series[0].data[i].text),
		JSON.stringify({ dom: dRate.bars.map((b) => b.text), ec: oRateDom.series[0].data.map((d) => d.text) })
	)
	const dPlain = toDomBars(sPlain)
	ok(
		'v24 那条静默错在第二个壳上同样不得重现：只因列名判 ratio 的列不能拿到 %',
		dPlain.y.unit === '' && dPlain.bars.every((b) => !/%/.test(b.text)),
		JSON.stringify({ unit: dPlain.y.unit, texts: dPlain.bars.map((b) => b.text) })
	)
	const dBig = toDomBars(buildBar(bigTable))
	push(
		'★ 跳标签阈值两处必须同判据（不一致会「一边斜排不重叠、一边糊成一片」）',
		dBig.rotate === toEChartsOption(buildBar(bigTable)).xAxis.axisLabel.rotate,
		`dom=${dBig.rotate} ec=${toEChartsOption(buildBar(bigTable)).xAxis.axisLabel.rotate} 柱数=${dBig.bars.length}`
	)
	let domThrow = null
	let dEmpty = null
	try {
		dEmpty = toDomBars(EMPTY_SPEC)
	} catch (e) {
		domThrow = e.message
	}
	ok(
		'EMPTY_SPEC 不抛错（v21 那条同构风险：投影在 computed 里裸调，一抛就是白屏）',
		domThrow === null && !!dEmpty && dEmpty.bars.length === 0 && dEmpty.grid.length === 0,
		domThrow || JSON.stringify(dEmpty && { bars: dEmpty.bars.length, grid: dEmpty.grid.length })
	)
	const dBroken = toDomBars({ type: 'bar', bands: [{ key: 'a', label: 'a', value: 5 }], ticks: { step: 1, top: 0 }, axisMin: 0, y: {} })
	ok(
		'★ span<=0 的畸形 spec 不得产出 NaN（NaN 进 style 是静默错：柱子全部塌成 0 高且不报错）',
		dBroken.bars.length === 0 && Number.isFinite(dBroken.baselinePct) && dBroken.grid.every((g) => Number.isFinite(g.pct)),
		JSON.stringify(dBroken)
	)
	const dNoval = toDomBars(sNoval)
	ok(
		'取不到值的柱子保留在 bars 里但 0 高、text 是 —（不能让它从图上消失，“消失”读起来像 0）',
		dNoval.bars.length === sNoval.bands.length && dNoval.bars.every((b) => b.heightPct === 0 && b.text === '—'),
		JSON.stringify(dNoval.bars)
	)
	ok(
		'grid 从 axisMin 铺到 top：首条在 0%、末条在 100%，条数不会失控（niceTicks 约 4~10 道）',
		dSum.grid.length >= 2 && dSum.grid.length <= 20 &&
			Math.abs(dSum.grid[0].pct) < 1e-6 && Math.abs(dSum.grid[dSum.grid.length - 1].pct - 100) < 1e-6,
		JSON.stringify(dSum.grid)
	)
	ok(
		'真实周报走 DOM 壳：柱数与 echarts 壳一致，且没有任何一根高度越界',
		dBig.bars.length === buildBar(bigTable).bands.length && dBig.bars.every((b) => b.heightPct >= 0 && b.heightPct <= 100),
		`dom=${dBig.bars.length} 最高=${Math.max(...dBig.bars.map((b) => b.heightPct))}`
	)
	/*
	 * v27：可点性提示以前只存在于 DOM 壳的 CSS（`.bars-bar.dim { opacity:.55 }`），
	 * echarts 壳里的 `hl` 是死键 —— 同一个事实在两个壳上长得不一样，而切壳按钮就在这个页面上，
	 * 它违反的是 v26 整组的立身之本。柱宽同理（CSS 56% vs barMaxWidth 28px）。
	 */
	ok(
		'★ 可点性提示跨壳一致：DOM 壳的 dim class 与 echarts 壳的描边同真同假',
		dSum.bars.length === oSum.series[0].data.length &&
			dSum.bars.every((b, i) => !!b.drillable === !((oSum.series[0].data[i] || {}).itemStyle || {}).borderWidth),
		`dom=${JSON.stringify(dSum.bars.map((b) => !!b.drillable))} ec=${JSON.stringify(oSum.series[0].data.map((d) => !!((d.itemStyle || {}).borderWidth)))}`
	)
	// 上一版这里写成 eq([a,b,c], [a,b,c])，两边是同一个表达式 —— 空断言，永远绿。
	// 改字面量后又红一次：eq 是严格 ===，两个数组永远不相等（报错里“实际/期望长得一样”就是它指纹）。
	// 所以这里必须拼成串再比。
	const domBarWidthCss = 56 // lab.vue `.bars-bar { width: 56% }`，改它必须同时改这里
	const ecW = oSum.series[0].barWidth
	eq(
		'★ 柱宽必须是百分比且与 DOM 壳同值（像素上限不随容器变，一边变粗一边不变）',
		[typeof ecW, /%$/.test(ecW || ''), parseFloat(ecW), oSum.series[0].barMaxWidth === undefined].join('|'),
		['string', true, domBarWidthCss, true].join('|')
	)

	// ---------- 十七、组身份：分裂补间唯一的对应依据（v27）----------
	/*
	 * 官网那个「一根柱子裂成 N 根」靠的不是开关而是**数据里的父子身份**：
	 * 父层每根柱带 childGroupId（我要裂成哪一组），子层整层带 groupId（我是谁的下一层）。
	 * ★ 这组的重心是**跨层比对**两侧能不能撞上：单看任何一层都永远自洽，而撞不上时的
	 *   失败方式是静默的 —— 不报错、不崩，只是柱子不再分裂、直接淡入（与第一组拿
	 *   distinctEntities 交叉比柱数是同一种做法：不靠自己写的期望值喂自己）。
	 */
	const giRoot = buildBar(tSum)
	eq('顶层 spec 的 groupId 必须是 root 而不是 undefined', giRoot.groupId, 'root')
	eq('EMPTY_SPEC 也带 groupId（v21 那条早退分支缺字段的同构坑：投影会拿到 undefined）', EMPTY_SPEC.groupId, 'root')
	ok(
		'空串/非字符串的 groupId 一律退回 root（echarts 对 falsy 会静默退回按下标配对）',
		buildBar(tSum, { groupId: '' }).groupId === 'root' && buildBar(tSum, { groupId: 7 }).groupId === 'root',
		`''→${buildBar(tSum, { groupId: '' }).groupId} / 7→${buildBar(tSum, { groupId: 7 }).groupId}`
	)
	const giParent = buildBar(tSum, { childOf: (l) => (l === 'A仓' ? { matchedBy: 'exact' } : false) })
	eq('可下钻柱的 childGroupId == entityKey(行标签)', giParent.bands.find((b) => b.key === 'A仓').childGroupId, entityKey('A仓'))
	eq('不可下钻柱的 childGroupId 是空串（键不能消失，也不能拿父身份凑数）', giParent.bands.find((b) => b.key === 'B仓').childGroupId, '')
	ok(
		'★ childGroupId 与 drillable 同真同假（一根不能点的柱子声称自己有下一层，就是让动画在说谎）',
		giParent.bands.every((b) => !!b.childGroupId === !!b.drillable),
		JSON.stringify(giParent.bands.map((b) => [b.key, b.drillable, b.childGroupId]))
	)
	/*
	 * ★ 专抓「图省事用子层标题算身份」的写法。drill.childOf 命中的是 section.title，
	 * 而行标签与标题可以不同名（「杭州市」/「杭州」）—— 一旦有一侧改用标题，两侧就错开，
	 * 而错开不报错。这条靠一个假 childOf（总是命中、但 section.title 与行标签故意不同）钉住取值来源。
	 */
	const giTrap = buildBar(tSum, { childOf: () => ({ matchedBy: 'exact', section: { title: '站点明细表' } }) })
	ok(
		'★ 子层标题与行标签不同名时，组身份仍取行标签而不是 section.title',
		giTrap.bands.every((b) => b.childGroupId === entityKey(b.label)),
		JSON.stringify(giTrap.bands.map((b) => [b.label, b.childGroupId]))
	)
	// 投影层：两个键必须真到 data item 上（到不了 = 写了等于没写）
	const giOpt = toEChartsOption(giParent)
	ok(
		'★ 投影把 groupId / childGroupId 带到每个 data item（只放在 series 级不构成对应关系）',
		giOpt.series[0].data.every((d) => typeof d.groupId === 'string' && typeof d.childGroupId === 'string'),
		JSON.stringify(giOpt.series[0].data.map((d) => [d.groupId, d.childGroupId]))
	)
	const giRT = JSON.parse(JSON.stringify(giOpt))
	ok(
		'两个新键能过 JSON 往返（App 端跨层靠序列化，键消失是静默错）',
		giRT.series[0].data.every(
			(d, i) => d.groupId === giOpt.series[0].data[i].groupId && d.childGroupId === giOpt.series[0].data[i].childGroupId
		),
		'往返后逐柱比对'
	)
	/*
	 * ★ 父侧身份也得真到 data item 上。上一条只管「两个键是不是字符串」，
	 * 所以把投影写成 `childGroupId: ''` 时它依旧绿 —— 而柱子的对应关系恰好就死在这一格上，
	 * 依旧不报错、只是不分裂。 v27 第一轮变异测试就是这个漏网发现的（见 mutate-chart.mjs）。
	 */
	ok(
		'★ 逐柱 childGroupId 与 spec 一致且至少一根非空（全给空串也是一种“合法字符串”）',
		giOpt.series[0].data.every((d, i) => d.childGroupId === giParent.bands[i].childGroupId) &&
			giOpt.series[0].data.some((d) => d.childGroupId !== ''),
		JSON.stringify({ opt: giOpt.series[0].data.map((d) => d.childGroupId), spec: giParent.bands.map((b) => b.childGroupId) })
	)
	/*
	 * ★ 真跨层：不拿算好的期望值喂自己，而是走页面实际使用的那条链 ——
	 * 父侧由 buildBar 从行标签算 childGroupId，子侧由页面把 crumbs 递给 layerGroupId 算 groupId。
	 * 两条完全不同的取值路径必须汇到同一个串上，否则分裂动画根本不会发生。
	 */
	const gx = createDrill(parsed)
	const gxParent = buildBar(gx.current().table, { childOf: (l) => gx.childOf(l) })
	const gxClicked = gxParent.bands.find((b) => b.drillable)
	let gxPair = null
	if (gxClicked && gx.enter(gxClicked.label, null).ok) {
		const cr = gx.breadcrumb()
		gxPair = {
			crumbs: cr.slice(),
			parent: gxClicked,
			// 与 lab.vue 走的是同一个函数（不是抄一遍它的表达式）：
			// 取值规则一旦住在页面里，这组断言就整组变成装饰 —— 改错了也没人红
			child: buildBar(gx.current().table, { groupId: layerGroupId(cr) })
		}
		gx.popTo(0)
	}
	ok(
		'★ 跨层：子层 groupId == 父层被点那根的 childGroupId（对不上就没分裂动画，而且不报错）',
		gxPair ? gxPair.child.groupId === gxPair.parent.childGroupId : null,
		gxPair
			? `由「${gxClicked.label}」进入下一层：父 childGroupId=${gxPair.parent.childGroupId} / 子 groupId=${gxPair.child.groupId}`
			: '未找到可下钻行（属夹具问题，待补）'
	)
	ok(
		'★ 跨层进图：子层每根柱的 groupId 都是被点那根的身份（不是只有一根带）',
		gxPair ? toEChartsOption(gxPair.child).series[0].data.every((d) => d.groupId === gxPair.parent.childGroupId) : null,
		gxPair ? `子柱数=${gxPair.child.bands.length}` : '未找到可下钻行'
	)
	eq('★ layerGroupId 取的是最后一个（当前层自己的面包屑名 = 上一层被点的那一行），不是倒数第二个（那是爷爷层）', layerGroupId(['全国', '华东', '杭州']), entityKey('杭州'))
	push(
		'★ 差一层是个真 bug（本组当场拓出来的）：取 crumbs[len-2] 会让子层挂到爷爷层/文档标题上，而失败不报错',
		layerGroupId(['全国', '华东']) !== layerGroupId(['全国', '华东', '杭州']),
		`两层=${layerGroupId(['全国', '华东'])} / 三层=${layerGroupId(['全国', '华东', '杭州'])}（drill.path[k].label 存的是“点哪一行进来的第 k 层”）`
	)
	eq('★ 顶层（crumbs 只有一层）算出来是 root，不能把顶层自己的标题当父身份', layerGroupId(gx.breadcrumb()), 'root')
	eq('只有一层与空 crumbs 都是 root', layerGroupId(['总部']) === 'root' && layerGroupId([]) === 'root' && layerGroupId(null) === 'root', true)
	eq('crumbs 里的行标签带空格时两侧仍撞上（layerGroupId 跑 entityKey，与 childGroupId 同口径）', layerGroupId(['总部', ' 华东 ']), entityKey('华东'))
	// 第四态 divide
	const DV_P = { type: 'bar', bands: [{ key: 'a', childGroupId: 'g1' }, { key: 'b', childGroupId: '' }] }
	eq('父的 childGroupId 对上子的 groupId = divide', morphState(DV_P, { type: 'bar', groupId: 'g1', bands: [{ key: 'x' }, { key: 'y' }] }), 'divide')
	eq('★ 柱数相同也判 divide（组身份必须排在长度比较之前，否则下钻永远被归成 different）', morphState(DV_P, { type: 'bar', groupId: 'g1', bands: [{ key: 'x' }] }), 'divide')
	eq('子层没带 groupId 时不误判 divide（退回原来的 different）', morphState(DV_P, { type: 'bar', bands: [{ key: 'x' }, { key: 'y' }] }), 'different')
	eq('父层没带 childGroupId（上一层是旧 spec）也不误判 divide', morphState({ type: 'bar', bands: [{ key: 'a' }] }, { type: 'bar', groupId: 'g1', bands: [{ key: 'x' }] }), 'different')
	ok('★ divide 不授「逐柱过渡」资格（一对多不是逐柱；canMorph 刻意仍只认 same）', canMorph(DV_P, { type: 'bar', groupId: 'g1', bands: [{ key: 'x' }, { key: 'y' }] }) === false, '')
	ok(
		'入参缺 bands 不抛错（空对空会退化到 same，不是 bug：没有柱就没有可过渡的东西，下钻链上碰不到这一支）',
		['same', 'reorder', 'divide', 'different'].indexOf(morphState({ type: 'bar' }, { type: 'bar', groupId: 'g1' })) >= 0,
		`实际=${morphState({ type: 'bar' }, { type: 'bar', groupId: 'g1' })}`
	)

	return out
}
