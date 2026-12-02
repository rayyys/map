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
