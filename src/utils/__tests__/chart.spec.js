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
	canMorph,
	overlapRatio,
	entityKey,
	niceTicks,
	MAX_ANIM_BANDS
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
	eq('下钻不默认开 morph', opt.universalTransition.enabled, false)
	ok(
		'不可下钻的柱子被压暗（视觉上要能区分能不能点）',
		opt.series[0].data.some((d) => d.hl.opacity < 1),
		'至少一根带 hl.opacity'
	)
	ok(
		`柱数 > ${MAX_ANIM_BANDS} 时逐柱 stagger 归零`,
		buildBar(mk(MD_WIDE)).animation.stagger === 0,
		`45 根柱 stagger=${buildBar(mk(MD_WIDE)).animation.stagger}`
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

	return out
}
