/**
 * lab2 的零依赖断言集 —— useMarkdownParser.js + useDrillDown.js 的验收工具
 *
 * 跑法：npm run check:lab2（或 npm run check 一起跑）
 *
 * 判据设计沿用本仓库从 v9 起反复记的那条教训：**自洽性证明不了没错，必须配外部真值**。
 * 所以这里不测「解析器自己跟自己一致」，而是拿 `src/mock/drill-tree.md` 里**手写的数字**逐一对照，
 * 再加两条最值钱的结构断言：
 *   ① 每个可下钻节点的子层加和 = 父层那个数（父子对不上就说明 mock 编错了，或者解析串了行）；
 *   ② 每个数值格子过完 Number() 之后必须是 number 类型（用户规范第 3 条的钉子 ——
 *      这条不钉住，H5 与 App 会把同一个字符串按两套规则处理，而且都不报错）。
 *
 * ⚠ 数据从 `fs` 读 `.md` 原文，**不 import `src/mock/drill-tree.js`**：那个文件用了 vite 的
 * `?raw`，Node 里 import 会直接炸（docs/todo-v3.md v12 记过这条）。断言与页面读同一个文件、
 * 各用各的取法，这样「只有一份数据」这个前提才成立。
 */

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { parseMarkdownTables, pickValueCol, toFlatRows } from '../useMarkdownParser.js'
import { buildTree, findChildren, resolveScale, toBarOption, useDrillDown } from '../useDrillDown.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const MD = fs.readFileSync(path.join(HERE, '../../mock/drill-tree.md'), 'utf8')

/** 内联小夹具：专门造那些主文档里没有的边界形态（重名、显式上级列、混杂百分号） */
const DUP_DOC = `# 重名

## 全国

| 大区 | 订单数 |
|:-----|-------:|
| 华东 | 10 |
| 华东 | 20 |
`

const PARENT_COL_DOC = `# 显式层级

| 城市 | 上级 | 订单数 |
|:-----|:-----|-------:|
| 上海 | 华东 | 30 |
| 广州 | 华南 | 20 |
`

const MIXED_PCT_DOC = `# 混杂

## 全国

| 大区 | 值 |
|:-----|---:|
| 华东 | 12% |
| 华南 | 9 |
`

const NO_HEAD_DOC = `| 大区 | 订单数 |
|:-----|-------:|
| 华东 | 10 |
| 华南 | 20 |
`

const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol

export function run() {
	const out = []
	const push = (name, pass, detail) => out.push({ name, pass, detail })
	const eq = (name, got, want) => push(name, got === want, `实际 ${JSON.stringify(got)} / 期望 ${JSON.stringify(want)}`)
	const ok = (name, cond, detail) => push(name, !!cond, detail)

	// ---------- 一、自定义渲染器拦 table token（用户第 2 步的核心机制）----------
	const parsed = parseMarkdownTables(MD)
	eq('拦到表格数：全国 1 + 大区 5 + 城市 4 + 附录 1', parsed.stats.tables, 11)
	eq('数据行数：5 + 25 + 20 + 2', parsed.stats.rows, 52)
	// 表格 renderer 返回空串 ⇒ HTML 里不该再有 <table>（rich-text 里的表点不动，不值得生成）
	eq('表格不进 HTML', String(parsed.html).includes('<table'), false)
	ok('标题仍进 HTML（层级预览用得上）', /<h[1-6]>/.test(parsed.html), `html 前 80 字：${String(parsed.html).slice(0, 80)}`)
	eq('封面标题（不带表）不产生表', parsed.tables.filter((t) => t.section === '站点销售层级表（Mock）').length, 0)
	eq('全国表列名', parsed.tables[0].columns.join(','), '大区,订单数,完成数,完成率,环比')
	eq('全国表对齐方式', parsed.tables[0].aligns.join(','), 'left,right,right,right,right')

	// 转义竖线：杭州表备注里那三个 \| 必须还原成一个 |，行不能被切成 6 格
	const hangzhou = parsed.tables.find((t) => t.section === '杭州')
	eq('杭州表列数（转义竖线没把行撑宽）', hangzhou.rows.every((r) => r.length === 6), true)
	ok(
		'杭州表备注列还原了 \\|',
		hangzhou.rows[1][5].includes('调拨中 | 已报备 | 周一恢复'),
		`实际：${hangzhou.rows[1][5]}`
	)
	// 列数不齐（北京表末行少一格）：补齐而不是丢行，但必须留痕
	ok(
		'列数不齐 → 补齐 + 报警告',
		parsed.warnings.some((w) => w.includes('北京') && w.includes('列数与表头不符')),
		`warnings：${parsed.warnings.join(' | ')}`
	)
	eq('北京表仍是 5 行（脏数据不丢行）', hangzhou && parsed.tables.find((t) => t.section === '北京').rows.length, 5)

	// agg 语义必须与 mdparse.inferAgg 同一套（两处各推一遍迟早分叉）
	const agg0 = parsed.tables[0].agg.map((a) => a.agg).join(',')
	eq('全国表列语义', agg0, 'label,sum,sum,ratio,ratio')

	// ---------- 二、扁平 rows（用户第 2 步要的产出形态）----------
	const flat = toFlatRows(parsed.tables)
	const rows = flat.rows
	eq('扁平化不丢行', rows.length, parsed.stats.rows)
	eq('每行都有 name', rows.every((r) => typeof r.name === 'string' && r.name !== ''), true)
	ok('默认 Y 列命中「订单数」', rows.filter((r) => r.valueCol === '订单数').length > 0, rows[0].valueCol)
	// ★ 用户规范第 3 条：数值必须是 number 而不是字符串
	ok(
		'value 全部是 number 或 null（无字符串漏网）',
		rows.every((r) => r.value === null || typeof r.value === 'number'),
		`第 1 行：${JSON.stringify(rows[0].value)} / typeof=${typeof rows[0].value}`
	)
	eq('千分位 12,480 → 12480', rows.find((r) => r.name === '华东').value, 12480)
	eq('空值「—」只影响 metrics 不影响 Y 列', rows.find((r) => r.name === '世纪公园店').metrics['完成数'], null)
	eq('「—」所在行的 value 仍在', rows.find((r) => r.name === '世纪公园店').value, 370)
	ok('率值列 pct 位为真', rows.find((r) => r.name === '华东').pct === false, '订单数列不该被标成百分数')

	const rateFlat = toFlatRows(parsed.tables, { valueCol: '完成率' })
	eq('完成率 96.2% → 0.962（toNumber 统一小数）', rateFlat.rows[0].value.toFixed(3), '0.962')
	eq('完成率列 pct=true', rateFlat.rows[0].pct, true)

	// parent 的三级兜底：显式列 > 所在小标题
	const parentRows = toFlatRows(parseMarkdownTables(PARENT_COL_DOC).tables).rows
	eq('有「上级」列时优先读列', parentRows[0].parent, '华东')
	eq('无上级列时回落到小标题', rows.find((r) => r.name === '上海').parent, '华东')
	// 重名必须留痕：两兄弟长成同一根柱是静默错
	const dupRows = toFlatRows(parseMarkdownTables(DUP_DOC).tables)
	eq('同父重名只留第一条', dupRows.rows.length, 1)
	ok('重名给出警告而不是悄悄少一根柱', dupRows.warnings.some((w) => w.includes('重名') || w.includes('两个')), dupRows.warnings.join('|'))

	// ---------- 三、索引树与匹配（根判据 / 归一化 / 森林）----------
	const tree = buildTree(rows)
	eq('根名靠「当过爹且不是任何人的儿子」判出', tree.rootName, '全国')
	eq('文档不连通：两个根（全国 与 附录）', tree.roots.length, 2)
	ok('附录被算作第二棵树而不是抢当根', tree.roots.some((r) => r.name.includes('附录') && r.rows < 5), JSON.stringify(tree.roots))
	eq('根层 5 个大区', findChildren(tree, '全国').rows.length, 5)
	eq('华东 5 个城市（精确匹配）', findChildren(tree, '华东').matchedBy, 'exact')
	// 那个刻意埋的坑：表里写「深圳市」，下一级标题是「深圳」
	const sz = findChildren(tree, '深圳市')
	eq('「深圳市」能匹配到「深圳」表', sz.rows.length, 5)
	eq('匹配方式必须标成 normalized 而不是冒充 exact', sz.matchedBy, 'normalized')
	eq('南京没有下一级表', findChildren(tree, '南京').rows.length, 0)
	eq('查不存在的节点返回 none 而不是抛', findChildren(tree, '不存在的地方').matchedBy, 'none')

	// ---------- 四、父子数值自洽（这条是夹具质量闸，不是代码闸）----------
	let badSum = []
	for (const p of rows) {
		if (p.value == null) continue
		const kids = findChildren(tree, p.name).rows.filter((c) => c.value != null)
		if (kids.length < 2) continue
		const s = kids.reduce((a, c) => a + c.value, 0)
		// 门店是叶子；率值列不能相加（这里只比订单数这类 sum 列）
		if (p.agg !== 'sum') continue
		if (!near(s, p.value, 1e-6)) badSum.push(`${p.name}: 子层和 ${s} ≠ 父层 ${p.value}`)
	}
	ok('每个可下钻节点的子层加和 = 父层值', badSum.length === 0, badSum.join(' | ') || '全部对齐')
	ok(
		'同层数值两两不同（用户要求的「做出差异」）',
		new Set(rows.filter((r) => r.parent === '全国').map((r) => r.value)).size === 5,
		rows.filter((r) => r.parent === '全国').map((r) => `${r.name}=${r.value}`).join(' ')
	)
	eq('顶层最大/最小差 4 倍以上', rows.filter((r) => r.parent === '全国').reduce((a, b) => Math.max(a, b.value), 0) / Math.min(...rows.filter((r) => r.parent === '全国').map((r) => r.value)) >= 4, true)

	// ---------- 五、下钻会话（用户第 3 步要的 API）----------
	const drill = useDrillDown(rows)
	eq('初始在根层级', drill.isRoot.value, true)
	eq('初始 currentData 5 条', drill.currentData.value.length, 5)
	eq('默认按值降序：华东在首位', drill.currentData.value[0].name, '华东')
	ok('可下钻标记写进数据', drill.currentData.value.every((d) => d.drillable === true), JSON.stringify(drill.currentData.value.map((d) => d.childCount)))

	const r1 = drill.drillDown('华东')
	eq('下钻成功', r1.ok, true)
	eq('深度 2', drill.depth.value, 2)
	eq('isRoot 转假', drill.isRoot.value, false)
	eq('面包屑 = 路径栈', drill.breadcrumb.value.join('>'), '全国>华东')
	eq('华东层 5 个城市', drill.currentData.value.length, 5)
	eq('华东层里只有 上海/杭州 可继续钻', drill.currentData.value.filter((d) => d.drillable).map((d) => d.name).sort().join(','), '上海,杭州')

	const r2 = drill.drillDown('上海')
	eq('三级连钻：进到门店层', r2.ok && drill.depth.value, 3)
	eq('门店层不可再钻', drill.currentData.value.every((d) => !d.drillable), true)

	const rLoop = drill.drillDown('全国')
	eq('根名自引用被防回环挡下（全国本身也是个 parent 键）', rLoop.ok === false && rLoop.reason, 'loop')
	const rNone = drill.drillDown('南京')
	eq('无下级给 no_child 而不是崩', rNone.reason, 'no_child')
	eq('失败不改变深度', drill.depth.value, 3)
	const rEmpty = drill.drillDown('  ')
	eq('空标签给 empty_label', rEmpty.reason, 'empty_label')

	const g1 = drill.goBack()
	eq('返回上一级：回到华东层', g1.ok && drill.depth.value, 2)
	drill.goBack()
	eq('再返回：到根', drill.isRoot.value, true)
	const g3 = drill.goBack()
	eq('根上再返回给 root 而不是把栈掏空', g3.reason, 'root')
	eq('栈不会因此变空', drill.pathStack.value.length, 1)
	drill.drillDown('华东')
	drill.goTo(0)
	eq('点面包屑跳回顶层', drill.isRoot.value, true)
	drill.drillDown('华南')
	drill.drillDown('深圳市')
	eq('钻「深圳市」拿到的是深圳那 5 家门店', drill.currentData.value.length, 5)
	eq('这一层的匹配方式记在栈上供 UI 说破', drill.pathStack.value[2].matchedBy, 'normalized')
	drill.reset()
	eq('reset 回顶层', drill.isRoot.value && drill.depth.value, 1)

	// ---------- 六、投影到 ECharts option（用户第 4 步的数据侧）----------
	const proj = toBarOption(drill.currentData.value)
	eq('柱数与数据行数一致', proj.option.series[0].data.length, 5)
	ok('series.data 的 value 全是 number 或 null', proj.option.series[0].data.every((d) => d.value === null || typeof d.value === 'number'), JSON.stringify(proj.option.series[0].data.map((d) => d.value)))
	ok('data item 带 itemId 身份（pickBand 靠它，不能只信下标）', proj.option.series[0].data.every((d) => d.itemId === d.value || typeof d.itemId === 'string'), proj.option.series[0].data[0].itemId)
	eq('动画：进/退都开', proj.option.animation, true)
	eq('动画曲线 animationEasing', proj.option.animationEasing, 'quarticOut')
	eq('更新曲线 animationEasingUpdate', proj.option.animationEasingUpdate, 'cubicInOut')
	ok('时长可配且 > 0', proj.option.animationDuration > 0 && proj.option.animationDurationUpdate > 0, `${proj.option.animationDuration}/${proj.option.animationDurationUpdate}`)
	// 与 lab 页 renderjs 壳**刻意相反**的一条：这里必须有函数，因为 option 不跨层序列化
	ok('option 里允许函数（uni-echarts 不序列化）', typeof proj.option.tooltip.formatter === 'function' && typeof proj.option.animationDelay === 'function', typeof proj.option.tooltip.formatter)
	eq('跨层 morph 默认关（v28「要顺不要炫」）', proj.option.series[0].universalTransition.enabled, false)
	ok('不写 grid.containLabel（echarts 6 的 legacy 降级开关）', proj.option.grid.containLabel === undefined, JSON.stringify(proj.option.grid))
	ok('轴与柱子共用同一份显示文本（shown 与 data.text 同源）', proj.shown[0] === proj.option.series[0].data[0].text, `${proj.shown[0]} / ${proj.option.series[0].data[0].text}`)

	// 命中高亮的语义闸（用户指出：点无下级的柱子会停在深蓝 = 「可下钻」的信号在说谎）
	// 不带 drillable 的行就是叶子层，正好用来查「不可钻」那一支
	const leafProj = toBarOption([{ name: '湖滨店', value: 100 }, { name: '滨江仓', value: 80 }])
	ok('series 级不声明 emphasis 填色（一声明就无条件盖掉每根柱的 normal 色）', !leafProj.option.series[0].emphasis?.itemStyle, JSON.stringify(leafProj.option.series[0].emphasis))
	ok('不可钻的柱子没有蓝色 emphasis', leafProj.option.series[0].data.every((d) => !(d.emphasis && d.emphasis.itemStyle && d.emphasis.itemStyle.color)), JSON.stringify(leafProj.option.series[0].data.map((d) => d.emphasis)))
	eq('不可钻柱子的静止色仍是灰', leafProj.option.series[0].data[0].itemStyle.color, '#aeb9cc')
	ok('可钻柱子的命中色是深蓝', proj.option.series[0].data[0].emphasis?.itemStyle?.color === '#1f4fd8', JSON.stringify(proj.option.series[0].data[0].emphasis))

	// 底部标签恒水平（用户要求）。撤掉「>4 根就斜排」的兜底后，截断必须跟着柱数收缩，否则叠字
	const ax = (n) => toBarOption(Array.from({ length: n }, (_, i) => ({ name: `站点${i}`, value: i + 1 }))).option.xAxis.axisLabel
	ok('柱多也不斜（那条 >4 就 rotate 30 的判据已撤）', ax(5).rotate === 0 && ax(9).rotate === 0, `5根=${ax(5).rotate} 9根=${ax(9).rotate}`)
	ok('interval 仍钉在 0（一根柱一个标签，不许抽稀）', ax(5).interval === 0, String(ax(5).interval))
	ok('每格宽度随柱数收缩（截断替斜排干活）', ax(9).width < ax(3).width, `3根=${ax(3).width} 9根=${ax(9).width}`)
	ok('收缩有下限，不至于截成一串省略号', ax(40).width >= 34, `40根=${ax(40).width}`)
	ok('空层算不出 Infinity 宽度（JSON 里会变 null）', Number.isFinite(toBarOption([]).option.xAxis.axisLabel.width), String(toBarOption([]).option.xAxis.axisLabel.width))
	ok('截断用单字符省略号而不是默认三个点', ax(5).overflow === 'truncate' && ax(5).ellipsis === '…', `${ax(5).overflow}/${JSON.stringify(ax(5).ellipsis)}`)

	// 率值列的量纲闸：只有格子带 % 才 ×100
	const rateProj = toBarOption(rateFlat.rows.filter((r) => r.parent === '全国'))
	eq('完成率列放大 100 倍', near(rateProj.nums[0], 96.2, 1e-9), true)
	eq('完成率列单位是 %', rateProj.unit, '%')
	eq('文本带百分号', rateProj.shown[0], '96.2%')
	const amtProj = toBarOption(rows.filter((r) => r.parent === '全国'))
	eq('订单数列不放大', amtProj.nums[0], 12480)
	eq('订单数列无单位', amtProj.unit, '')
	ok('千分位文本', amtProj.shown[0] === '12,480', amtProj.shown[0])
	const mixed = toBarOption(toFlatRows(parseMarkdownTables(MIXED_PCT_DOC).tables).rows)
	eq('格子混杂（有的带 % 有的不带）→ 不放大', mixed.scale, 1)
	ok('混杂必须报警而不是静默选一边', !!mixed.warnings.join(''), mixed.warnings.join('|'))
	eq('resolveScale 对空层返回中性值', JSON.stringify(resolveScale([])), '{"scale":1,"unit":"","warn":""}')

	// 空层与残缺输入：投影层不能抛（渲染期异常 = 整页白屏）
	let threw = ''
	try {
		const empty = toBarOption([])
		eq('空层柱数为 0', empty.option.series[0].data.length, 0)
		eq('空层 y 轴下限退化到 0 而不是 NaN', empty.option.yAxis.min({ min: NaN }), 0)
		const neg = toBarOption([{ name: '甲', value: -3.2, pct: true }, { name: '乙', value: 1.6, pct: true }])
		ok('负值列不被 min:0 裁掉', neg.option.yAxis.min({ min: -320 }) === -320, String(neg.option.yAxis.min({ min: -320 })))
		toBarOption(null)
		toBarOption([{ value: 1 }]) // 缺 name
	} catch (e) {
		threw = e.message
	}
	eq('投影层对空/残缺输入不抛异常', threw, '')

	// ---------- 七、边界文档 ----------
	const emptyParse = parseMarkdownTables('')
	eq('空文档：0 表', emptyParse.stats.tables, 0)
	eq('空文档：0 行', toFlatRows(emptyParse.tables).rows.length, 0)
	const emptyDrill = useDrillDown([])
	eq('空数据也能进根层级不崩', emptyDrill.isRoot.value, true)
	eq('空数据 currentData 是空数组', emptyDrill.currentData.value.length, 0)
	const noHead = toFlatRows(parseMarkdownTables(NO_HEAD_DOC).tables).rows
	eq('整篇只有一张表且没标题 → parent 为空串', noHead[0].parent, '')
	const noHeadDrill = useDrillDown(noHead)
	eq('这种扁平表照样画得出（根为空名，子行就是全部）', noHeadDrill.currentData.value.length, 2)
	ok('pickValueCol 自动选中数值列', noHead[0].valueCol === '订单数' && pickValueCol(parseMarkdownTables(NO_HEAD_DOC).tables[0]) === 1, noHead[0].valueCol)

	// 换文档要能重算：树是从 rows 推的，不是从上一次会话残留的
	// 截到「### 华东」之前 = 只完整包含封面 + 全国那张表（拿字符数切会切到表中间，测的不是同一件事）
	const cutDoc = MD.slice(0, MD.indexOf('### 华东'))
	ok('截断的文档只出已完整的表（不抛）', toFlatRows(parseMarkdownTables(cutDoc).tables).rows.length === 5, `${toFlatRows(parseMarkdownTables(cutDoc).tables).rows.length} 行`)

	return out
}
