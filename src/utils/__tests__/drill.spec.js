/**
 * mdparse.js + drill.js 的零依赖断言集（T4.1 / T5.5 的验收工具）
 *
 * 跑法：npm run check:drill  或在 lab 页第 ④ 段点按钮
 *
 * 判据设计与 transform.spec.js 同一套教训：**光有自洽性不够，必须配量级/外部真值**。
 * 所以这里既有「结构对不对」（section 数、行列数），也有「数值对不对」（与文档里
 * 手写的数字逐一对照），还有故意构造的失败路径（江苏无下级、深圳市 vs 深圳）。
 */

import { parse, splitRow } from '../mdparse.js'
import { createDrill, normLabel, drillableCount, naiveSum, weightedRatio } from '../drill.js'
import { DEMO_DOC, EDGE_DOC } from '../../mock/drillDoc.js'

function near(a, b, tol = 1e-6) {
	return Math.abs(a - b) < tol
}

export function run() {
	const out = []
	const push = (name, pass, detail) => out.push({ name, pass, detail })
	const eq = (name, got, want) =>
		push(name, got === want, `实际 ${JSON.stringify(got)} / 期望 ${JSON.stringify(want)}`)

	// ---------- 一、解析结构 ----------
	const parsed = parse(DEMO_DOC)
	eq('解析：section 数', parsed.sections.length, 8) // 周报总标题 + 7 个层级
	eq('解析：表格数', parsed.blocks.filter((b) => b.type === 'table').length, 7)
	eq('解析：正常文档不该有警告', parsed.warnings.length, 0)

	const national = parsed.sections.find((s) => s.title === '全国')
	eq('全国表列名', national.tables[0].columns.join(','), '大区,订单数,完成数,完成率')
	eq('全国表行数', national.tables[0].rows.length, 2)
	eq('全国表对齐方式', national.tables[0].aligns.join(','), 'left,right,right,right')

	// ---------- 二、agg 标签推断（率值不可加的地基）----------
	const hz = parsed.sections.find((s) => s.title === '杭州')
	const aggMap = {}
	for (const c of hz.tables[0].agg) aggMap[c.name] = c.agg
	push(
		'列类型推断：订单数=sum / 完成率=ratio / 客单价=ratio / 站点=label',
		aggMap['订单数'] === 'sum' &&
			aggMap['完成率'] === 'ratio' &&
			aggMap['客单价'] === 'ratio' &&
			aggMap['站点'] === 'label',
		JSON.stringify(aggMap)
	)

	// ---------- 三、下钻链本身 ----------
	const drill = createDrill(parsed)
	eq('根层自动选取：跳过无表格的总标题', drill.current().section.title, '全国')
	eq('可下钻行数：全国表 2 行都有下级', drillableCount(drill.current().table, drill), 2)

	const chain = ['华东', '浙江', '杭州']
	let chainOk = true
	const chainDetail = []
	for (const label of chain) {
		const r = drill.enter(label)
		chainOk = chainOk && r.ok
		chainDetail.push(`${label}:${r.ok ? '✓' : '✗' + r.reason}`)
	}
	push('连续下钻三层 全国→华东→浙江→杭州', chainOk, chainDetail.join(' → '))
	eq('路径深度', drill.path.length, 4)
	eq('面包屑', drill.breadcrumb().join('/'), '全国/华东/浙江/杭州')
	eq('末层表维度列（已到站点粒度）', drill.current().table.columns[0], '站点')
	eq('末层首行数字与文档一致', drill.current().table.rows[0][1], '420')

	// ---------- 四、归一化匹配：行写「深圳市」而标题是「深圳」 ----------
	drill.popTo(0)
	const gd = drill.enter('华南')
	eq('华南→广东', gd.ok, true)
	const gz = drill.enter('深圳市')
	push(
		'归一化匹配：行「深圳市」命中标题「深圳」',
		gz.ok && drill.current().matchedBy === 'normalized',
		`enter=${gz.ok} matchedBy=${drill.current().matchedBy} 当前层=${drill.current().section.title}`
	)
	eq('匹配后拿到的是站点表', drill.current().table.rows[0][0], '科技园店')
	push(
		'normLabel 不会削空短名（"沙市" 保持原样）',
		normLabel('沙市') === '沙市',
		`normLabel('沙市')="${normLabel('沙市')}"`
	)

	// ---------- 五、缺下级的降级：点「江苏」不该崩 ----------
	drill.popTo(0)
	drill.enter('华东')
	const js = drill.enter('江苏')
	push(
		'无下级文档时返回 no_child 而不是抛异常/静默',
		js.ok === false && js.reason === 'no_child',
		JSON.stringify(js)
	)
	eq('降级后路径长度不变（仍在华东层）', drill.path.length, 2)

	// ---------- 六、回顶层是纯内存操作 ----------
	drill.popTo(0)
	eq('面包屑回到顶层', drill.breadcrumb().join('/'), '全国')
	eq('顶层数据仍在（未重新请求）', drill.current().table.rows.length, 2)

	// ---------- 七、率值不可加（T5.4 的实证）----------
	drill.popTo(0)
	drill.enter('华东')
	drill.enter('浙江')
	drill.enter('杭州')
	const hzTable = drill.current().table
	const sum = naiveSum(hzTable, '完成率')
	const weighted = weightedRatio(hzTable, '完成数', '订单数')
	push(
		'三个站点完成率直接相加 = 294.8%（荒谬，证明 ratio 列禁止 sum）',
		sum > 2.9 && sum < 2.95,
		`naiveSum=${sum.toFixed(4)}（即 ${(sum * 100).toFixed(1)}%，而文档里杭州实际是 98.3%）`
	)
	push(
		'改用分子分母各自求和 → 98.33%，与文档里杭州行的 98.3% 一致',
		near(weighted, 0.983, 0.0005),
		`weighted=${weighted.toFixed(4)} vs 文档 0.983`
	)

	// ---------- 八、边界与畸形输入 ----------
	const edge = parse(EDGE_DOC)
	const edgeTable = edge.sections[0].tables[0]
	eq('含竖线的普通句子没被误判成表格', edge.sections[0].tables.length, 1)
	eq('转义竖线被完整保留', edgeTable.rows[0][1], '含 | 转义 | 的备注')
	push(
		'未闭合代码围栏产生警告（流式必炸 case）',
		edge.warnings.some((w) => w.includes('未闭合')),
		edge.warnings.join(' | ') || '无警告'
	)

	let threw = null
	try {
		parse('')
		parse(null)
		parse('| 只有一行\n')
		parse('|\n|---|\n') // 空表头
	} catch (e) {
		threw = e.message
	}
	push('空文本 / null / 残缺表格都不抛异常', threw === null, threw || '未抛异常')

	// 流式中间态：文档只到一半
	const half = parse(DEMO_DOC.slice(0, DEMO_DOC.indexOf('## 浙江')))
	push(
		'流式截断态仍可解析且表格变少（可先渲染再补）',
		half.blocks.filter((b) => b.type === 'table').length === 2,
		`已到达 ${half.blocks.filter((b) => b.type === 'table').length} 张表`
	)
	const halfDrillOk = (() => {
		try {
			const d = createDrill(half)
			return d.enter('华东').ok && !d.enter('浙江').ok // 浙江的表还没到
		} catch {
			return false
		}
	})()
	push('截断态下钻能进已有层、并拒绝未到达的层', halfDrillOk, '华东可进 / 浙江返回 no_child')

	// splitRow 单独验（表格解析的最小单元）
	eq('splitRow 处理首尾竖线', splitRow('| a | b |').join(','), 'a,b')
	eq('splitRow 保留空单元格', splitRow('| a |  |').join(','), 'a,')

	// 同名标题冲突
	const dup = parse('## 杭州\n| 站 |\n|---|\n| 1 |\n\n## 杭州\n| 站 |\n|---|\n| 2 |\n')
	const dupDrill = createDrill(dup)
	push(
		'同名 section 会被记为冲突（数据覆盖风险，必须暴露）',
		dupDrill.collisions.length === 1,
		`collisions=${JSON.stringify(dupDrill.collisions)}`
	)

	return out
}
