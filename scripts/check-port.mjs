/**
 * 样板房完整性自检（T7.5 的配套工具）
 *
 *   npm run check:port
 *
 * 它要解决的问题很具体：**把样板搬进新仓库时，最容易丢的东西不会报错。**
 * 注释会被改写、文档会被略读、`toNumber` 的正联会被"顺手优化"回子串匹配 ——
 * 代码看着更干净，但 v12 那个 `W38 → 38` 的静默错就回来了。
 *
 * 所以这个脚本只干一件事：**把"不能丢"变成可执行的断言**。
 * 在新仓库里跑一次，红了就说明搬漏了。
 *
 * 设计上的两条自律：
 * 1. **不依赖任何 demo 文件**（不 import `src/mock/*`、不 import lab 页），
 *    夹具全部内联。否则它会因为"新项目故意没搬 mock"而报假红。
 * 2. **能测行为就不测文本**。不去 grep 源码里有没有那串正则字面量 ——
 *    重写实现是合法的，丢掉语义才不合法。所以判据一律是 `toNumber('W38') === null`
 *    这种调用结果。
 */

import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const rel = (...p) => join(ROOT, ...p)
/**
 * 动态 import 必须走 file:// URL。直接传 `d:\\26dtf\\...` 绝对路径在 Windows 上会挂
 * （实跑报 `Only URLs with a scheme in: file, data, and node`），
 * 而这类错在只测过 macOS/Linux 的脚本里很常见 —— 本脚本自己就是受害者。
 */
const importMod = (...p) => import(pathToFileURL(rel(...p)).href)

const out = []
const push = (group, name, pass, detail) => out.push({ group, name, pass: !!pass, detail })

/* ================= 内联夹具：两层下钻 + 一条正交周期维度 =================
 * 刻意包含全部四种"脏"形态：千分位、% 率值、- 与 — 缺数、带后缀的实体名。
 * 少任何一种，下面对应的不变量就变成空断言（永远绿，什么都保不住）。
 */
const FIXTURE = [
	'# 运营报告',
	'',
	'## 全国',
	'| 大区 | 周次 | 订单数 | 完成数 | 完成率 | 日期 |',
	'|:--|:--|--:|--:|--:|:--|',
	'| 华东 | W38 | 1,100 | 1,078 | 98.0% | 20260918 |',
	'| 华东 | W39 | 1,200 | 1,176 | 98.0% | 20260925 |',
	'',
	'## 华东',
	'| 城市 | 周次 | 订单数 | 完成数 | 完成率 |',
	'|:--|:--|--:|--:|--:|',
	'| 杭州市 | W38 | 600 | 588 | 98.0% |',
	'| 杭州市 | W39 | 600 | 582 | 97.0% |',
	'',
	'## 杭州',
	'| 站点 | 周次 | 订单数 | 完成数 | 完成率 |',
	'|:--|:--|--:|--:|--:|',
	'| 1号仓 | W38 | 300 | 291 | 97.0% |',
	'| 1号仓 | W39 | 300 | 288 | 96.0% |',
	'| 2号仓 | W38 | 200 | - | — |',
	''
].join('\n')

/* ================= 一、文件必须存在（缺文件是最常见的搬漏） ================= */
const REQUIRED = [
	'src/utils/mdparse.js',
	'src/utils/drill.js',
	'src/utils/transform.js',
	'src/utils/chart.js',
	'src/utils/__tests__/drill.spec.js',
	'src/utils/__tests__/bigdoc.spec.js',
	'src/utils/__tests__/transform.spec.js',
	'src/utils/__tests__/chart.spec.js',
	'scripts/check.mjs'
]
for (const f of REQUIRED) {
	push('结构', `${f} 存在`, existsSync(rel(...f.split('/'))), existsSync(rel(...f.split('/'))) ? '' : '这个文件是断言网的载体，缺了整个自检就失去意义')
}

/* ================= 二、纯度假设：逻辑层不得碰 DOM / uni =================
 * 这是"同一套代码要能移植网页与三端"的唯一前提，一旦破口就同时毁掉两端。
 * 先剥注释再匹配 —— 否则 `mdparse.js` 文档注释里那句"App 端没有 document"
 * 会被当成违规（实测就误报过），假红比没红更糟。
 */
function stripComments(src) {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/^[ \t]*\/\/.*$/gm, '')
		.split('\n')
		.filter((l) => !/^\s*(\*|\/\/)/.test(l))
		.join('\n')
}

const FORBIDDEN = [
	[/\bdocument\b/, 'document（App 逻辑层是 jscore，没有它）'],
	[/\bwindow\b/, 'window'],
	[/\buni\s*\./, 'uni.*（进逻辑层就毁掉网页移植）'],
	[/\bplus\s*\./, 'plus.*'],
	[/\binnerHTML\b/, 'innerHTML'],
	[/(^|[^.\w])require\s*\(/, 'require()（与 ESM 混用会在打包端炸）']
]
for (const f of ['src/utils/mdparse.js', 'src/utils/drill.js', 'src/utils/transform.js', 'src/utils/chart.js']) {
	if (!existsSync(rel(...f.split('/')))) continue
	const code = stripComments(readFileSync(rel(...f.split('/')), 'utf8'))
	const hits = FORBIDDEN.filter(([re]) => re.test(code)).map(([, d]) => d)
	push('纯度', `${f.split('/').pop()} 零 DOM / 零 uni 依赖`, hits.length === 0, hits.length ? `命中：${hits.join('、')}` : '')
}

/* ================= 三、★ 静默丢失清单（本脚本的核心价值） =================
 * 每一条都是"丢了不会报错、只会让数字悄悄错"的东西，全部用行为判据。
 */
let behaviorRan = true
try {
	const { parse, toNumber, splitRow } = await importMod('src/utils/mdparse.js')
	const { createDrill, normLabel, naiveSum, weightedRatio } = await importMod('src/utils/drill.js')

	// 1) toNumber 必须**锚定**。写成非锚定的 /-?\d+(\.\d+)?/ 也能跑、也不报错，
	//    但 'W38' 会变成 38 —— 这就是 v12 抓到的那个 bug 的回归位。
	push('静默位', 'toNumber 锚定：W38 / 1号仓 / 2小时 不是数字',
		toNumber('W38') === null && toNumber('1号仓') === null && toNumber('2小时') === null,
		`实际 ${JSON.stringify([toNumber('W38'), toNumber('1号仓'), toNumber('2小时')])}`)
	// 2) 但纯数字不能被误伤，否则数值列整列判废、图表变空表
	push('静默位', 'toNumber 仍认千分位与 %', toNumber('39,874').value === 39874 && toNumber('97.6%').ratio === true,
		`千分位→${toNumber('39,874') && toNumber('39,874').value}；%→${toNumber('97.6%') && toNumber('97.6%').value}`)
	push('静默位', '四种缺数写法一律 null（不是 0）',
		['-', '—', '', 'N/A'].every((s) => toNumber(s) === null),
		`实测 ${JSON.stringify(Object.fromEntries(['-', '—', '', 'N/A'].map((s) => [s || '∅', toNumber(s)])))}`)

	// 3) 转义竖线：漏了这步，含 | 的备注列会把整行列数切错
	push('静默位', 'splitRow 正确处理 \\| 转义', splitRow('| a \\| b | c |').join('§') === 'a | b§c',
		`实际 ${JSON.stringify(splitRow('| a \\| b | c |'))}`)

	const parsed = parse(FIXTURE)
	const t = (title) => parsed.sections.find((s) => s.title === title).tables[0]
	const aggOf = (tb, col) => (tb.agg.find((a) => a.name === col) || {}).agg

	// 4) 列名黑名单优先级高于值形态。
	//    上面那行「周次=label」并不能单独守住这条 —— toNumber 锚定之后 W38 本来就不是数字，
	//    把黑名单整段删掉照样红不了。所以必须额外钉一个**值全是纯数字、但语义上绝不能求和**的列：
	//    「日期」= 20260918。它是唯一能单独抓住“删黑名单”这种变异的形态。
	// 5) 同理，完成率靠列名关键词判 ratio，不验就会退化成 sum。
	push('静默位', 'inferAgg：全数字的「日期」列不得判 sum（黑名单闸真的在工作）',
		aggOf(t('全国'), '日期') === 'label' && t('全国').agg.find((a) => a.name === '日期').type === 'label',
			`日期=${aggOf(t('全国'), '日期')}（值为 20260918 这种纯数字，靠列名黑名单挡）`)
	push('静默位', 'inferAgg：周次=label 且 完成率=ratio', aggOf(t('全国'), '周次') === 'label' && aggOf(t('全国'), '完成率') === 'ratio',
		`周次=${aggOf(t('全国'), '周次')} 完成率=${aggOf(t('全国'), '完成率')}`)

	// 6) 下钻的两级匹配必须区分 exact / normalized，UI 靠它决定要不要标"靠归一化对上"
	const drill = createDrill(parsed)
	const r1 = drill.enter('华东')
	push('静默位', '精确命中标题时 matchedBy=exact', r1.ok && drill.current().matchedBy === 'exact',
		`ok=${r1.ok} matchedBy=${drill.current().matchedBy}`)
	const r2 = drill.enter('杭州市', { period: 'W39' })
	push('静默位', '「杭州市」能靠归一化命中「杭州」', r2.ok && drill.current().matchedBy === 'normalized',
		`ok=${r2.ok} matchedBy=${drill.current().matchedBy} 层=${drill.current().section.title}`)

	// 7) 周期维度会丢失是**约定的必然结果**，但 ctx 必须被记下来并在 UI 说破；
	//    悄悄丢掉的话，用户会以为看到的是 W39 的数据
	push('静默位', 'enter(label, ctx) 保留上下文且不影响定位',
		drill.current().context && drill.current().context.period === 'W39',
		`context=${JSON.stringify(drill.current().context)}`)
	push('静默位', 'normLabel 削后缀（否则上面那条归一化命中不了）', normLabel('杭州市') === normLabel('杭州'),
		`normLabel(杭州市)=${normLabel('杭州市')}`)

	// 8) 率值不可加：这俩函数是"下钻后数字对不对"的判据本身
	const ht = t('杭州')
	const sum = naiveSum(ht, '完成率')
	const weighted = weightedRatio(ht, '完成数', '订单数')
	push('静默位', 'naiveSum 仍能暴露荒谬（率值相加 > 1）', sum > 1, `完成率相加=${(sum * 100).toFixed(1)}%`)
	push('静默位', 'weightedRatio 走分子分母各自求和', weighted > 0 && weighted < 1,
		`加权=${(weighted * 100).toFixed(2)}%（真实值应为 ${(291 + 288) / (300 + 300 + 200) * 100}% 量级）`)

	// 9) 脏数据必须进 warnings 而不是抛异常或静默吞掉
	drill.popTo(0)
	const dirty = parse('| A | B |\n|:--|:--|\n| 1 | 2 | 3 |\n')
	push('静默位', '行列不齐记 warnings 且不 throw', dirty.warnings.length >= 1, `warnings=${dirty.warnings.length} 条`)
} catch (e) {
	behaviorRan = false
	push('静默位', '行为断言可执行', false, `抛出异常：${e.message}`)
}

/* ================= 三·b、图表件的搬运不变量（v21 自检补） =================
 * 每一条都对应一个「搬漏不会报错、搬错也不会报错」的静默位：
 * 1. 少导出 EMPTY_SPEC（或早退分支字段不全）→ 投影读 spec.animation.enabled 抛 TypeError
 *    → 因为是渲染期异常，App 端表现是**整页白屏**。v21 实测踩到的就是这条。
 * 2. 少 pickBand → 视图层点击只能回传下标；spec 已换而图未重绘完时会用旧下标查新 bands，
 *    用户看到的现象是「点杭州，进了宁波」。
 * 3. renderjs 壳若用了官方禁止的卸载钩子，或把错误文本写进图表挂载容器，
 *    前者静默不执行、后者一次赋值清掉 canvas —— 两种都不会有任何报错。
 */
try {
	const cm = await importMod('src/utils/chart.js')
	push('静默位', 'chart.js 导出空态与点击解析（EMPTY_SPEC / pickBand / morphState）+ 第二个壳的投影 toDomBars + 组身份取值 layerGroupId',
		!!(cm.EMPTY_SPEC && cm.pickBand && cm.morphState && cm.toDomBars && cm.layerGroupId),
		`实际导出：${Object.keys(cm).sort().join(', ')}`)
	push('静默位', '空表投影不抛错（v21 白屏回归位）', (() => {
		try {
			const empty = {
				columns: ['城市', '单量'],
				rows: [],
				agg: [{ name: '城市', agg: 'label' }, { name: '单量', agg: 'sum' }]
			}
			return Array.isArray(cm.toEChartsOption(cm.buildBar(empty)).series)
		} catch {
			return false
		}
	})(), 'toEChartsOption(buildBar(空表)) 必须返回可序列化 option，抛错等于整页白屏')
	push('静默位', 'pickBand 认 key 优先、空载荷不抛、对不上时不按下标猜',
		cm.pickBand([{ key: 'a' }, { key: 'b' }], { key: 'b' }).key === 'b' &&
		cm.pickBand([{ key: 'a' }], null) === null &&
		cm.pickBand([{ key: 'a' }], { key: 'zzz', i: 0 }) === null,
		'退回按下标兜底 = 旧层残留时乱指实体；`typeof null === "object"` 也会在空载荷上抛')
	/*
	 * ★ v26 新增：两个壳必须说同一件事。搬仓库时最容易丢的不是 DOM 壳本身，
	 * 而是「它跟 echarts 壳同口径」这件事 —— toDomBars 单独看着总是自洽的，
	 * 只有拿同一份 spec 去比两个壳的输出才能发现它们分岔了。
	 */
	push('静默位', '★ 跨壳一致性：toDomBars 柱高比例 == toEChartsOption 柱值比例', (() => {
		try {
			const t = {
				columns: ['城市', '单量'],
				rows: [['杭州', '300'], ['宁波', '30']],
				agg: [{ name: '城市', agg: 'label' }, { name: '单量', agg: 'sum' }]
			}
			const s = cm.buildBar(t)
			const d = cm.toDomBars(s)
			const o = cm.toEChartsOption(s)
			const span = s.ticks.top - s.axisMin
			return d.bars.length === o.series[0].data.length &&
				d.bars.every((b, i) => Math.abs(b.heightPct - (Math.abs(o.series[0].data[i].value) / span) * 100) < 1e-6)
		} catch (e) {
			return false
		}
	})(), '换壳改变视觉比例是最隐蔽的谎；同一判据在 chart.spec.js 第十六组也有，这条只防搬仓库时整个漏掉')
} catch (e) {
	push('静默位', 'chart.js 可加载', false, e.message)
}

/* ================= 三·c、lab2（Markdown 解析 → uni-echarts 下钻）的搬运不变量 =================
 *
 * 这一节是给 v29 那轮成果上锁的。它要钉的东西有个共同点：**搬漏了不报错，只白屏或只静默**。
 * 两个真跑出来的运行期故障各占一条 ★：
 * 1. `injection "Symbol(UniEcharts.echarts)" not found` —— dev 下 vite 把 `uni-echarts/shared`
 *    预打包成 node_modules/.vite/deps/uni-echarts_shared.js，那份自带一个 Symbol；组件本体走源码
 *    引另一个 Symbol ⇒ inject 落空 ⇒ setOption 里读 registerPreprocessor 抛错 ⇒ canvas 全透明。
 *    这条**在 Node 里不可测**（没有 inject 这一步），只能守构建配置文本，见下面那条 ★。
 * 2. `Maximum recursive updates exceeded` —— 页面表现是「明细表数字全对、但点了不动、面包屑不变」，
 *    起因是 currentData 的 computed 里回写 pathStack。这条**可以行为测**，所以有那条 ★ 递归回归位。
 *
 * 与三/三·b 同样的自律：夹具内联（不 import src/mock/*），能测行为就不测文本。
 */
const FIXTURE2 = [
	'# 全国',
	'| 大区 | 上级 | 订单数 | 完成数 | 完成率 |',
	'|:--|:--|--:|--:|--:|',
	'| 华东 | 全国 | 1,240 | 1,190 | 96.0% |',
	'| 华南 | 全国 | 980 | 940 | 95.9% |',
	'',
	'## 华东',
	'| 城市 | 上级 | 订单数 | 完成数 | 完成率 |',
	'|:--|:--|--:|--:|--:|',
	'| 上海 | 华东 | 700 | 680 | 97.1% |',
	'| 杭州 | 华东 | 540 | 510 | 94.4% |',
	'',
	'### 杭州',
	'| 站点 | 上级 | 订单数 | 完成数 | 完成率 |',
	'|:--|:--|--:|--:|--:|',
	'| 1号仓 | 杭州 | 300 | 291 | 97.0% |',
	'| 2号仓 | 杭州 | 240 | - | — |',
	''
].join('\n')

/* 只有比率列、且格子全带 % 的表：用来钉「量纲由格子决定」这条在 lab2 投影里也成立 */
const FIXTURE2_RATE = [
	'# 全国',
	'| 大区 | 上级 | 完成率 |',
	'|:--|:--|--:|',
	'| 华东 | 全国 | 96.0% |',
	'| 华南 | 全国 | 95.9% |',
	''
].join('\n')

/* 列名带「率」但格子不带 % 的表：写成 ×100 就会把 62.7 画成 6,270%（三·b 同一条教训的另一端） */
const FIXTURE2_FAKE_RATE = [
	'# 全国',
	'| 大区 | 上级 | 客单价 |',
	'|:--|:--|--:|',
	'| 华东 | 全国 | 62.7 |',
	'| 华南 | 全国 | 48.3 |',
	''
].join('\n')

const LAB2_REQ = [
	'src/composables/useMarkdownParser.js',
	'src/composables/useDrillDown.js',
	'src/components/drill-chart/DrillChart.vue',
	'src/composables/__tests__/lab2.spec.js'
]
for (const f of LAB2_REQ) {
	const ok = existsSync(rel(...f.split('/')))
	push('结构', `${f} 存在（lab2 可搬件）`, ok, ok ? '' : 'lab2 这条路线的逻辑件，缺了就没有下钻')
}
// 逻辑层纯度同样适用于 lab2：这两个 composable 一旦碰 DOM/uni，App 端 jscore 直接崩
for (const f of ['src/composables/useMarkdownParser.js', 'src/composables/useDrillDown.js']) {
	if (!existsSync(rel(...f.split('/')))) continue
	const code = stripComments(readFileSync(rel(...f.split('/')), 'utf8'))
	const hits = FORBIDDEN.filter(([re]) => re.test(code)).map(([, d]) => d)
	push('纯度', `${f.split('/').pop()} 零 DOM / 零 uni 依赖`, hits.length === 0, hits.length ? `命中：${hits.join('、')}` : '')
}

let lab2Ran = true
try {
	const mp = await importMod('src/composables/useMarkdownParser.js')
	const dd = await importMod('src/composables/useDrillDown.js')

	// 1) 自定义渲染器拦 table token：拿到的是文档顺序的表，且每张知道自己挂在哪个小标题下。
	//    有人改回「先 lexer 再自己遍历 tokens」也会全绿，但 section 归属会开始错位 —— 所以连 section 一起验。
	const p2 = mp.parseMarkdownTables(FIXTURE2)
	push('静默位', 'lab2 拦 table token：3 张表 · 文档顺序 · section 归属正确',
		p2.stats.tables === 3 && p2.tables.map((t) => t.section).join('§') === '全国§华东§杭州' &&
		p2.tables.every((t) => t.columns.length === 5 && t.rows.length === 2),
		`表数=${p2.stats.tables}，section=${JSON.stringify(p2.tables.map((t) => t.section))}`)

	// 2) 用户规范第 3 条：md 格子全是字符串，进 ECharts 前必须 Number()。
	//    写成 `value: row[yi]` 也能画图，H5 与 App 却会各自解释 '1,240' —— 而且都不报错。
	const flat = mp.toFlatRows(p2.tables)
	push('静默位', '★ lab2 数值清洗：rows[].value 只能是 number 或 null，不能是字符串',
		flat.rows.length === 6 && flat.rows.every((r) => r.value === null || typeof r.value === 'number'),
		`实际类型：${flat.rows.map((r) => `${r.name}=${r.value === null ? 'null' : typeof r.value}`).join(' ')}`)
	push('静默位', 'lab2 千分位取到值（1,240 → 1240）',
		(flat.rows.find((r) => r.name === '华东') || {}).value === 1240,
		`华东=${JSON.stringify((flat.rows.find((r) => r.name === '华东') || {}).value)}`)
	// 缺数必须留行 + null + 留痕：丢行会让「柱子少了一根」变成没人报警的静默错
	// （拿同一批表换指定值列为「完成数」，2号仓 那一格就是 '-'）
	const miss = mp.toFlatRows(p2.tables, { valueCol: '完成数' })
	push('静默位', 'lab2 值列取不到数：保留行 + value=null + 记 warning（不丢行也不补 0）',
		miss.rows.length === 6 && (miss.rows.find((r) => r.name === '2号仓') || {}).value === null &&
		miss.warnings.some((w) => /取不到/.test(w)),
		`rows=${miss.rows.length} 2号仓 value=${JSON.stringify((miss.rows.find((r) => r.name === '2号仓') || {}).value)} warnings=${JSON.stringify(miss.warnings)}`)
	push('静默位', 'lab2 旁格缺数不污染主值（2号仓 订单数=240 而 完成数=null）',
		flat.rows.length === 6 && (flat.rows.find((r) => r.name === '2号仓') || {}).value === 240 &&
		(flat.rows.find((r) => r.name === '2号仓') || {}).metrics['完成数'] === null,
		JSON.stringify((flat.rows.find((r) => r.name === '2号仓') || {}).metrics))

	// 3) ★ 递归更新回归位。初版在 currentData 里调 syncRoot() 回写 pathStack，
	//    computed 依赖了自己写的 ref ⇒ 一次求值触发一次重算 ⇒「数据全对但点了不动」。
	//    这条只验「反复求值之后栈的引用与长度都没动」，正是那次修复的可执行表达。
	const d2 = dd.useDrillDown(flat.rows)
	const stack0 = d2.pathStack.value
	void d2.currentData.value
	void d2.currentData.value
	void d2.breadcrumb.value
	void d2.isRoot.value
	void d2.maxDepth.value
	push('静默位', '★ lab2 递归更新回归位：反复求值派生态不得回写 pathStack',
		d2.pathStack.value === stack0 && d2.pathStack.value.length === 1 && d2.breadcrumb.value.length === 1,
		`栈引用是否同一=${d2.pathStack.value === stack0}，栈长=${d2.pathStack.value.length}（回写栈 = Maximum recursive updates exceeded）`)
	push('静默位', 'lab2 根名由数据派生（rootName / breadcrumb[0] 都是「全国」）',
		d2.rootName.value === '全国' && d2.breadcrumb.value.join('§') === '全国' && d2.isRoot.value === true,
		`rootName=${JSON.stringify(d2.rootName.value)} roots=${d2.tree.value.roots.length}`)
	push('静默位', 'lab2 树连通（多根=文档写歪，附录表会抢根位）',
		d2.tree.value.roots.length === 1 && d2.tree.value.collisions.length === 0 && d2.maxDepth.value >= 3,
		`roots=${d2.tree.value.roots.length} collisions=${JSON.stringify(d2.tree.value.collisions)} maxDepth=${d2.maxDepth.value}`)

	// 4) 下钻/返回的语义：栈、面包屑、当前层数据必须同时跟着变
	const e1 = d2.drillDown({ name: '华东' })
	push('静默位', 'lab2 drillDown 压栈后 currentData 换成下一层（上海/杭州）',
		e1.ok === true && d2.depth.value === 2 && d2.breadcrumb.value.join('§') === '全国§华东' &&
		d2.currentData.value.map((r) => r.name).sort().join('§') === '上海§杭州',
		`ok=${JSON.stringify(e1)} 层=${JSON.stringify(d2.currentData.value.map((r) => r.name))}`)
	push('静默位', 'lab2 下一层仍标得出谁能继续点（上海不可钻 / 杭州可钻）',
		d2.currentData.value.every((r) => (r.name === '杭州') === !!r.drillable),
		JSON.stringify(d2.currentData.value.map((r) => `${r.name}:${r.drillable}`)))
	push('静默位', 'lab2 防回环（再点「全国」必须给原因而不是把栈拉长）',
		d2.drillDown({ name: '全国' }).reason === 'loop' && d2.depth.value === 2,
		`depth=${d2.depth.value}`)
	const back1 = d2.goBack()
	push('静默位', 'lab2 goBack 弹栈回根层级且 isRoot 复位', back1.ok === true && d2.isRoot.value === true,
		JSON.stringify(back1))
	push('静默位', 'lab2 根层级 goBack 返回原因而不是把栈清成空',
		d2.goBack().reason === 'root' && d2.pathStack.value.length === 1, `栈长=${d2.pathStack.value.length}`)
	const e2 = d2.drillDown({ name: '1号仓' })
	push('静默位', 'lab2 点到叶子要给 no_child 原因（点了没反应会被当成坏了）', e2.ok === false && e2.reason === 'no_child',
		JSON.stringify(e2))
	d2.reset()

	// 5) 投影层：option 结构 + Number 清洗 + 量纲 + 动画位（用户第 4 步的三条硬要求）
	const bar = dd.toBarOption(d2.currentData.value)
	push('静默位', 'lab2 投影给得出 xAxis/yAxis/series，且 series 数值是 number',
		bar.option.xAxis.data.length === bar.nums.length && bar.option.yAxis.type === 'value' &&
		bar.option.series[0].data.length === bar.nums.length && bar.nums.length >= 2 &&
		bar.option.series[0].data.every((p) => p.value === null || typeof p.value === 'number'),
		`series 长度=${bar.option.series[0].data.length} nums=${JSON.stringify(bar.nums)}`)
	// 按需引入没装 TitleComponent：option 里出现 title 这个键就报
	// 「Component title is used but not imported」（实测 H5 命中过），删掉那行才是对的
	push('静默位', '★ lab2 投影不写 title 键（未引入 TitleComponent，写了只刷控制台）',
		!('title' in bar.option), `实际键：${Object.keys(bar.option).sort().join(', ')}`)
	push('静默位', 'lab2 动画位配齐（animationEasing / 更新时长都要有，下钻才丝滑）',
		!!bar.option.animationEasing && !!bar.option.animationEasingUpdate && bar.option.animationDurationUpdate > 0,
		`${bar.option.animationEasing} / ${bar.option.animationEasingUpdate} / ${bar.option.animationDurationUpdate}`)
	// 每根柱带 itemId：pickBand 认身份而不是认下标（图未重绘完时下标属于旧图）
	push('静默位', 'lab2 柱体带 itemId，且 pickBand 按 key 命中（下标给错也不串位）',
		bar.option.series[0].data.every((p) => typeof p.itemId === 'string' && p.itemId) &&
		dd.pickBand(d2.currentData.value, { key: '华东', i: 9 }).name === '华东',
		`itemId=${JSON.stringify(bar.option.series[0].data.map((p) => p.itemId))}`)

	const rateBar = dd.toBarOption(mp.toFlatRows(mp.parseMarkdownTables(FIXTURE2_RATE).tables, { valueCol: '完成率' }).rows)
	push('静默位', 'lab2 率值列：格子带 % 才 ×100 并标 unit（1 → 96，不是 0.96）',
		rateBar.unit === '%' && rateBar.scale === 100 && rateBar.nums[0] === 96, `unit=${rateBar.unit} scale=${rateBar.scale} nums=${JSON.stringify(rateBar.nums)}`)
	const fakeBar = dd.toBarOption(mp.toFlatRows(mp.parseMarkdownTables(FIXTURE2_FAKE_RATE).tables, { valueCol: '客单价' }).rows)
	push('静默位', 'lab2 列名带「率」不等于百分数（62.7 不能画成 6,270%）',
		fakeBar.scale === 1 && fakeBar.unit === '' && fakeBar.nums[0] === 62.7, `scale=${fakeBar.scale} nums=${JSON.stringify(fakeBar.nums)}`)

	// 6) demo 件是可选的：新项目故意没搬 mock / 页面时不该报假红，但搬了就得符合要求
	const MD2 = rel('src', 'mock', 'drill-tree.md')
	if (existsSync(MD2)) {
		const doc = mp.parseMarkdownTables(readFileSync(MD2, 'utf8'))
		// 附录那种「口径变更说明」表不是数据（2 行、没得钻），以它凑数会让这条变成假断言，所以先排掉
		const dataTables = doc.tables.filter((t) => !/附录|口径/.test(t.section || ''))
		push('静默位', 'lab2 夹具每张数据表都是 5 行（用户要求「每个表 5 条数据」；附录表不算）',
			dataTables.length >= 9 && dataTables.every((t) => t.rows.length === 5),
			`数据表 ${dataTables.length} 张（共 ${doc.tables.length} 张），行数=${dataTables.map((t) => t.rows.length).join('/')}`)
		const dDoc = dd.useDrillDown(mp.toFlatRows(doc.tables).rows)
		push('静默位', 'lab2 夹具至少 3 层能钻（用户要求「层级至少 3 层」）', dDoc.maxDepth.value >= 3,
			`maxDepth=${dDoc.maxDepth.value}（根名=${dDoc.rootName.value}）`)
		push('静默位', 'lab2 夹具数值有差异（同层不许全相等，否则柱子看不出对比）', (() => {
			const byParent = new Map()
			for (const r of dDoc.tree.value.exact.get(dDoc.rootName.value) || []) {
				byParent.set(r.parent, (byParent.get(r.parent) || []).concat(r.value))
			}
			return [...byParent.values()].every((vs) => new Set(vs).size === vs.length)
		})(), '根层 5 个值出现重复 —— 「数值要做出差异」被改没了')
	}
	if (existsSync(rel('src', 'pages', 'lab2', 'lab2.vue'))) {
		const page = stripComments(readFileSync(rel('src', 'pages', 'lab2', 'lab2.vue'), 'utf8'))
		push('静默位', 'lab2 页面用 <script setup>（用户规范第 1 条）',
			/<script\s[^>]*\bsetup\b/.test(readFileSync(rel('src', 'pages', 'lab2', 'lab2.vue'), 'utf8')) &&
			!!page.match(/DrillChart|drill-chart/), '页面没内联 script setup 或没挂 DrillChart')
		// pages.json 是 JSONC（行内有 // 注释），解析会报错；注册与否只看这一个字段，直接文匹配
		push('静默位', 'pages.json 注册了 pages/lab2/lab2（不注册就是 404，且没有任何报错）',
			/"path"\s*:\s*"pages\/lab2\/lab2"/.test(readFileSync(rel('src', 'pages.json'), 'utf8')),
			'没找到 lab2 页的路由注册')
		const idx = readFileSync(rel('src', 'pages', 'index', 'index.vue'), 'utf8')
		push('静默位', '★ 首页有 lab2 入口（用户追加要求「首页顶部新增试验台入口」）',
			/pages\/lab2\/lab2/.test(idx) && /SHOW_LAB2_ENTRY/.test(idx) &&
			/showLab2|SHOW_LAB2_ENTRY/.test(readFileSync(rel('src', 'config.js'), 'utf8')),
			'入口链接、开关常量与 config.js 的导出三者必须都在：少了开关是白屏，少了 url 是进不去')
	}
} catch (e) {
	lab2Ran = false
	push('静默位', 'lab2 行为断言可执行', false, `抛出异常：${e.message}`)
}

/* 构建配置位：整节里唯一必须靠文本判据的一条，因为它发生在打包期，Node 里根本跑不到。
 * 官方 vite 插件做的两件事都得在：optimizeDeps.exclude（防 Symbol 双份）与 zrender 的 wx→uni 垫片
 * （App 端靠 env.wxa 为真才会 ctx.draw()）。手写 exclude 也合法，所以两个都认。 */
{
	const VITE = rel('vite.config.js')
	if (existsSync(VITE)) {
		const cfg = stripComments(readFileSync(VITE, 'utf8'))
		const DC = rel('src', 'components', 'drill-chart', 'DrillChart.vue')
		const usesUniEcharts = existsSync(DC) && /uni-echarts/.test(readFileSync(DC, 'utf8'))
		if (usesUniEcharts) {
			push('静默位', '★ lab2 构建配置：uni-echarts 不得被 vite 预打包（UniEcharts 插件或显式 optimizeDeps.exclude）',
				/UniEcharts\s*\(/.test(cfg) || /optimizeDeps[\s\S]{0,240}?exclude[\s\S]{0,160}['"]uni-echarts['"]/.test(cfg),
				'缺了它 dev 下会生成 .vite/deps/uni-echarts_shared.js（自带一份 ECHARTS_KEY），inject 落空 → 空白图且不报错')
		}
		if (existsSync(DC)) {
			const dcAll = readFileSync(DC, 'utf8')
			const dc = stripComments(dcAll)
			push('静默位', '★ lab2 provideEcharts 在组件里显式可见（Symbol 对不上就是空白图）',
				/provideEcharts\s*\(/.test(dc), 'uni-echarts 的 useEcharts() 是 inject，父级没 provide 时不抛错、只画不出来')
			push('静默位', 'lab2 卸载必 dispose（用户规范第 2 条：路由来回切会漏实例）',
				/onUnmounted\s*\(/.test(dc) && /\.dispose\s*\(\s*\)/.test(dc),
				`onUnmounted=${/onUnmounted\s*\(/.test(dc)} dispose=${/\.dispose\s*\(\s*\)/.test(dc)}`)
			push('静默位', 'lab2 图表容器有写死的像素高度（H5 会渲染成 0 高，App 端一样）',
				/height\s*:\s*\{[^}]*default\s*:\s*['"]\d+px['"]/.test(dcAll), "没找到形如 `height: { … default: '400px' }` 的显式高度")
			push('静默位', 'lab2 绑定了点击事件并走 drillDown（用户第 4 步）',
				/@on\\.?click|click/.test(dc) && /drillDown|enter\s*\(/.test(dc), '没找到 click 绑定或没调到下钻')
		}
	}
}

/* ================= 三·d、副本分叉闸（lab2 与 lab 侧的跨侧等价性）=================
 * lab2 侧刻意不 import src/utils/*，而是把 normLabel / fmtValue / pickBand / toNumber / inferAgg
 * 各复制了一份（用户定的边界：两个台子不要参合）。运行时零耦合换来的风险是**静默分叉**：
 * 以后有人只改一边，两个台子就会对同一份 md 算出两种口径，而它们各自的断言都会绿。
 * 所以这一节把同一批样本分别喂两侧实现、逐个比输出 —— 这才是「复制」能成立的前提。
 * 它红的时候不要直接删断言：要么把两边改回一致，要么承认分叉并在此写明为什么允许。
 */
try {
	const mdOld = await importMod('src/utils/mdparse.js')
	const drOld = await importMod('src/utils/drill.js')
	const chOld = await importMod('src/utils/chart.js')
	const mpNew = await importMod('src/composables/useMarkdownParser.js')
	const ddNew = await importMod('src/composables/useDrillDown.js')
	const same = (x, y) => JSON.stringify(x === undefined ? '__undef__' : x) === JSON.stringify(y === undefined ? '__undef__' : y)

	// 0) 结构位：lab2 的运行时不得再 import utils（把耦合接回去是零成本的，所以必须有人拦）
	for (const f of ['src/composables/useMarkdownParser.js', 'src/composables/useDrillDown.js']) {
		const code = stripComments(readFileSync(rel(...f.split('/')), 'utf8'))
		const back = code.match(/from\s+['"][^'"]*utils\/[^'"]*['"]/g) || []
		push('静默位', `★ ${f.split('/').pop()} 不得 import src/utils/*（lab 与 lab2 运行时零耦合）`,
			back.length === 0, back.length ? `接回去了：${back.join(' ; ')}` : '')
	}

	// 1) toNumber：锚定的那串正则一旦只改一边，列类型判定就会分叉（静默错，不报错不崩）
	const NUM_S = ['1,240', '96.0%', '0.96', ' 42 % ', '-0.75%', 'W38', '1号仓', '20260101', '.5', '+3.25',
		'—', '-', 'N/A', '', '   ', null, undefined, '1e3', '¥28.6', '3,590.2', 'NaN', 'abc', '2.', '0']
	const numDiff = NUM_S.filter((s) => !same(mdOld.toNumber(s), mpNew.toNumber(s)))
	push('静默位', '★ 副本等价：toNumber 两侧对 24 个样本输出逐个相等', numDiff.length === 0,
		numDiff.length
			? `分叉样本：${numDiff.map((s) => `${JSON.stringify(s)}→旧${JSON.stringify(mdOld.toNumber(s))}/新${JSON.stringify(mpNew.toNumber(s))}`).join(' ')}`
			: '')

	// 2) inferAgg：名称黑名单与 ratio 三档判定，两边算出不同 agg 时同一份 md 会有两种口径
	const T_EQ = {
		columns: ['实体', '订单数', '完成率', '客单价', '日期', '周次', '备注'],
		rows: [
			['华东', '1,240', '96.0%', '62.7', '20260101', 'W38', '正常'],
			['华南', '980', '95.9%', '58.4', '20260108', 'W39', '—'],
			['华北', '-', '94.2%', '71.0', '20260115', 'W40', '含退货']
		]
	}
	push('静默位', '★ 副本等价：inferAgg 两侧对同一张 7 列表的 agg 完全一致',
		same(mdOld.inferAgg(T_EQ), mpNew.inferAgg(T_EQ)),
		`旧=${JSON.stringify(mdOld.inferAgg(T_EQ).map((c) => c.agg))} 新=${JSON.stringify(mpNew.inferAgg(T_EQ).map((c) => c.agg))}`)

	// 3) normLabel：削后缀那条长度闸（>2）最容易被“简化”掉
	const NL_S = ['深圳市', '深圳', '杭州（本部）', '杭州(本部)', ' 宁夏 ', '沙市', 'JS市', '广东店',
		'内蒙古', '北京市(朝阳)', null, '', '   x   ', '华东 大区', '省', '自治区']
	const nlDiff = NL_S.filter((s) => drOld.normLabel(s) !== ddNew.normLabel(s))
	push('静默位', '★ 副本等价：normLabel 两侧对 16 个样本输出逐个相等', nlDiff.length === 0,
		nlDiff.length ? `分叉样本：${nlDiff.map((s) => `${JSON.stringify(s)}→${JSON.stringify(drOld.normLabel(s))}/${JSON.stringify(ddNew.normLabel(s))}`).join(' ')}` : '')

	// 4) fmtValue：千分位与小数位只改一边，图与表会印出两个数字
	const FV_S = [[null, '%'], [undefined, ''], [1240, '单'], [-0.962, '%'], [0.965, '%'], [3590.2, '元'],
		[NaN, '%'], [Infinity, ''], [-12345, ''], [0.5, ''], [1000.4, ''], [999.995, ''], [0.001, '%']]
	const fvDiff = FV_S.filter(([v, u]) => chOld.fmtValue(v, u) !== ddNew.fmtValue(v, u))
	push('静默位', '★ 副本等价：fmtValue 两侧对 13 组数值输出逐个相等', fvDiff.length === 0,
		fvDiff.length ? `分叉样本：${fvDiff.map(([v, u]) => `${v}/'${u}'→${JSON.stringify(chOld.fmtValue(v, u))}/${JSON.stringify(ddNew.fmtValue(v, u))}`).join(' ')}` : '')

	// 5) pickBand：它定的是「点哪根柱子算哪个实体」，判据分叉会错得看不见
	const BANDS = [{ key: 'a' }, { key: 'b' }, null]
	const PK_S = [null, undefined, 1, 0, 5, -1, { key: 'b' }, { key: 'zz' }, { key: '' }, { i: 2 }, { i: '0' }, {}]
	const who = (r) => (r == null ? '∅' : String(r.key))
	const pkDiff = PK_S.filter((p) => who(chOld.pickBand(BANDS, p)) !== who(ddNew.pickBand(BANDS, p)))
	push('静默位', '★ 副本等价：pickBand 两侧对 12 种点击载荷命中同一个实体', pkDiff.length === 0,
		pkDiff.length ? `分叉载荷：${pkDiff.map((p) => `${JSON.stringify(p)}→${who(chOld.pickBand(BANDS, p))}/${who(ddNew.pickBand(BANDS, p))}`).join(' ')}` : '')
} catch (e) {
	push('静默位', '跨侧等价断言可执行', false, `import 两侧实现失败：${e.message}`)
}

const LAB = rel('src', 'pages', 'lab', 'lab.vue')
if (existsSync(LAB)) {
	const lab = stripComments(readFileSync(LAB, 'utf8'))
	// 官方明文：vue3 的 renderjs 不支持这四个卸载钩子，写了就是静默失效
	const hooks = ['beforeDestroy', 'destroyed', 'beforeUnmount', 'unmounted'].filter((h) => new RegExp('\\b' + h + '\\b').test(lab))
	push('静默位', 'renderjs 壳不使用官方禁止的卸载钩子', hooks.length === 0,
		hooks.length ? `命中 ${hooks.join('、')}（vue3 renderjs 里不会执行，清理逻辑等于没写）` : '')
	// 错误文本不能写进图表挂载容器：给 echarts 挂载的节点赋 textContent 会连带清掉它的 canvas 子树。
	// 只查“同一行里拿了 #chart-dom 又写 textContent”这种直写形态（v21 修前就是这形），
	// 先赋值给变量再写的形查不到 —— 这条只做低位拦截，主拦截靠上面两条行为断言。
	push('静默位', '图表错误提示不写进 echarts 挂载容器',
		!/getElementById\(\s*['"]chart-dom['"]\s*\)\s*\.\s*textContent\s*=[^=]/.test(lab),
		'往 #chart-dom 赋 textContent 会把内部 canvas 摘掉，此后每次 setOption 都画在脱离文档的节点上')
	// back 按钮不得做成盖在图上的绝对定位层：v20 就是那么写的，v21 用户实测发现下钻后柱子被挡。
	// 只看 .chart-back 规则块自己的声明（前面的说明注释不进括号，不会误伤），
	// 带 .off 后缀的那条不会命中这个正则。它拦的是一处布局回归位，不是行为位。
	const backRule = (lab.match(/\.chart-back\s*\{([^}]*)\}/) || [, ''])[1]
	push('静默位', 'back 按钮是并列盒子而不是压在图上的覆盖层',
		!!backRule && !/position\s*:/.test(backRule),
		backRule ? '.chart-back 里出现了 position → 它又会盖住 canvas 左上角（下钻后柱子变高就被挡）' : '未找到 .chart-back 规则块（样式被删？）')
}

/* ================= 四、断言网本身在不在 =================
 * 只验「数量够不够」，不重跑具体期望值（那是 npm run check 的活）。
 * 阈值取本仓库现值：transform 15 行（14 通过 + 1 待补）、drill 33、bigdoc 54、chart 111。
 * chart 从 45 抬到 88 是 v21 自检补的：空态、轴下限、投影归位、点击载荷、morph 三态、显示口径。
 * 再从 88 抬到 97 是 v24 写 learn-chart.md 时补的：「不可求和」不等于「是百分数」（第十五组）。
 * 再从 97 抬到 111 是 v26 补的：第二个壳（DOM 壳）的跨壳一致性（第十六组）。
 * bigdoc 从 47 抬到 54 是 v23 补的：数据离散度（柱高差、周次峰谷、父子量级、率值带宽、不是单调阶梯）。
 * （这些数全部现场跑量出来的，不是凭记忆写的）
 */
const SPEC_MIN = { transform: 15, drill: 33, bigdoc: 54, chart: 111 }
for (const [key, min] of Object.entries(SPEC_MIN)) {
	const p = rel('src/utils/__tests__/' + key + '.spec.js')
	if (!existsSync(p)) { push('断言网', `${key}.spec.js 可加载`, false, '文件不存在'); continue }
	try {
		const mod = await importMod('src/utils/__tests__/' + key + '.spec.js')
		const rows = mod.run()
		const failed = rows.filter((r) => r.pass === false).length
		push('断言网', `${key}.spec.js 条数 ≥ ${min}（现 ${rows.length}）`, rows.length >= min && failed === 0,
			`条数=${rows.length}，其中失败 ${failed} 条（失败细节请跑 npm run check:${key}）`)
	} catch (e) {
		push('断言网', `${key}.spec.js 可加载`, false, e.message)
	}
}

/* lab2 的断言网（住在 composables 目录下，与上面四个不同路，所以单独一条）。
 * 94 是本轮现场跑量出来的：拦 table token / 扁平 rows / 索引树 / 父子加和自洽闸 / 下钻会话 / 投影 / 边界文档七组。
 * npm 入口也在这里一并钉：脚本存在才能被重跑，否则下轮改数据的人不知道它存在。 */
{
	const spec = rel('src/composables/__tests__/lab2.spec.js')
	const MIN = 94
	if (!existsSync(spec)) {
		push('断言网', 'lab2.spec.js 可加载', false, '文件不存在')
	} else {
		try {
			const rows = (await importMod('src/composables/__tests__/lab2.spec.js')).run()
			const failed = rows.filter((r) => r.pass === false).length
			push('断言网', `lab2.spec.js 条数 ≥ ${MIN}（现 ${rows.length}）`, rows.length >= MIN && failed === 0,
				`条数=${rows.length}，其中失败 ${failed} 条（失败细节请跑 npm run check:lab2）`)
		} catch (e) {
			push('断言网', 'lab2.spec.js 可加载', false, e.message)
		}
	}
	try {
		const s = JSON.parse(readFileSync(rel('package.json'), 'utf8')).scripts || {}
		push('环境', 'npm script check:lab2 存在（lab2 断言网的重跑入口）', !!s['check:lab2'], s['check:lab2'] || '缺失')
	} catch { /* package.json 读不到就当没这条 */ }
}

/* ================= 五、运行环境前提 =================
 * root package.json 有 "type":"module" 会干扰 uni-app 构建，所以本仓库靠
 * Node 标志解决。新仓库若换了解法（比如加 type 或改用 .mjs），这两条会红，
 * **那是提醒你去核对而不是叫你删断言** —— 改法可以，改完要能解释为什么不影响构建。
 */
try {
	const pkg = JSON.parse(readFileSync(rel('package.json'), 'utf8'))
	const s = pkg.scripts || {}
	push('环境', 'package.json 不含 "type" 字段', !('type' in pkg), `实际 type=${JSON.stringify(pkg.type)}`)
	push('环境', 'check 脚本带 --experimental-default-type=module',
		Object.entries(s).filter(([k]) => k.startsWith('check')).every(([, v]) => v.includes('--experimental-default-type=module')),
		`现有 check* 脚本：${Object.entries(s).filter(([k]) => k.startsWith('check')).map(([k, v]) => `${k}=${v}`).join(' ; ')}`)
	for (const need of ['check', 'check:drill', 'check:bigdoc', 'check:providers', 'check:chart']) {
		push('环境', `npm script ${need} 存在`, !!s[need], s[need] || '缺失')
	}
	// 夹具质量守卫得能被**重跑**才算守卫：只多一个脚本文件而 npm 入口丢了，
	// 下轮改数据的人不会知道它存在，离散度就会静默退化回噪声（v23 的起因）。
	push('环境', 'npm script mutate:data 存在（离散度变异的入口）', !!s['mutate:data'], s['mutate:data'] || '缺失')
} catch (e) {
	push('环境', 'package.json 可读', false, e.message)
}

/* ================= 六、已知的「别当成品」（提示，不算失败） ================= */
try {
	const prov = readFileSync(rel('src/utils/providers.js'), 'utf8')
	const todos = (prov.match(/TODO\(T2\.\d\)/g) || []).length
	console.log(todos
		? `\n[提示] providers.js 仍有 ${todos} 处 throw TODO，属注册表骨架而非成品，搬过去要连着 docs/todo-v3.md 阶段 2 一起看。`
		: '\n[提示] providers.js 的 URL 拼接已全部实现（v15），但三家参数仍属「文档值」，未经 T2.2 真机逐家跑通前不得当成已验证事实。')
} catch { /* 新仓库可能没有该文件，不报红 */ }
/*
 * v19 重写这段提示：renderjs 壳已**不再是组件** —— 本仓库的 bar-chart.vue 已删。
 * 原因不是重构，是真机实测（v18 对照实验）：**组件内的 renderjs 块不执行，页面内联的才执行**。
 * 旧提示里“探针显示未回传说明 renderjs 没执行、此路不通”那句是错的归因，已删 ——
 * 未回传同样兼容“renderjs 跑了但 callMethod 送不到”，而后者是写法问题不是平台问题。
 */
try {
	const pkg = JSON.parse(readFileSync(rel('package.json'), 'utf8'))
	const deps = Object.assign({}, pkg.dependencies, pkg.devDependencies)
	if (deps.echarts) {
		const labPath = rel('src', 'pages', 'lab', 'lab.vue')
		const lab = existsSync(labPath) ? readFileSync(labPath, 'utf8') : ''
		console.log('\n[提示] 依赖里有 echarts（' + deps.echarts + '）。本样板的 renderjs 壳住在**页面内联块**里' +
			'（lab.vue 的 <script module="rc" lang="renderjs">），不是组件 —— 真机实测组件内的 renderjs 块根本不执行。' +
			(lab.includes('lang="renderjs"') ? '' : ' 而当前 lab.vue 里找不到 renderjs 块，说明壳没搬过来。') +
			' 另外 callMethod 只能命中逻辑层**选项式** methods，script setup 页面需要额外一个 <script> 桥接块（见 lab.vue 里的 chartHooks）。')
	}
} catch { /* package.json 读不到就当没这条，不报红 */ }
if (!behaviorRan) console.log('\n[提示] 行为断言未能执行，先确认两个模块能被 Node 以 ESM 方式 import。')
if (!lab2Ran) console.log('[提示] lab2 行为断言未能执行：先确认 src/composables 两个件能 import（它们不该碰 DOM/uni）。')

/* ================= 输出 ================= */
let pass = 0
let fail = 0
let group = ''
for (const r of out) {
	if (r.group !== group) {
		group = r.group
		console.log(`\n===== ${group} =====`)
	}
	if (r.pass) {
		pass++
		console.log(`  ✓  ${r.name}`)
	} else {
		fail++
		console.log(`  ✗  ${r.name}${r.detail ? `\n       ${r.detail}` : ''}`)
	}
}
console.log(`\n样板完整性：通过 ${pass} / 失败 ${fail}`)
console.log(fail ? '有不变量在搬运中丢失 —— 见上面 ✗ 的 detail。' : '可搬件齐全。接真数据后建议再跑一次 npm run check。')
process.exit(fail ? 1 : 0)
