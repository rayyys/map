/**
 * 一次性探针：把大文档喂给 parse/drill，把关键中间量打出来。
 * 用途是**先量后钉** —— 看清现状再往 spec 里写期望值，
 * 免得断言红了却分不清是实现 bug 还是期望写错。
 *
 *   node scripts/probe-bigdoc.mjs
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { parse } from '../src/utils/mdparse.js'
import { createDrill, drillableCount, naiveSum, weightedRatio } from '../src/utils/drill.js'
import { WEEKLY_REPORT_MD } from '../src/mock/weekly-report.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const raw = readFileSync(join(HERE, '../src/mock/weekly-report.md'), 'utf8')

console.log('round-trip 一致：', raw === WEEKLY_REPORT_MD)
console.log('反斜杠存活（\\| 出现次数）：', (WEEKLY_REPORT_MD.match(/\\\|/g) || []).length)

const t0 = performance.now()
const parsed = parse(WEEKLY_REPORT_MD)
const t1 = performance.now()

console.log('\n--- parse ---')
console.log('耗时 ms：', (t1 - t0).toFixed(2))
console.log('sections：', parsed.sections.length)
console.log('blocks：', parsed.blocks.length, '（table:', parsed.blocks.filter((b) => b.type === 'table').length, '）')
console.log('warnings：', parsed.warnings.length)
console.log('前 3 条警告：')
parsed.warnings.slice(0, 3).forEach((w) => console.log('   ', w))

const national = parsed.sections.find((s) => s.title === '全国')
console.log('\n--- 全国表 ---')
console.log('行数：', national.tables[0].rows.length)
console.log('列：', national.tables[0].columns.join(','))
console.log('agg：', national.tables[0].agg.map((a) => `${a.name}=${a.agg}/${a.type}`).join('  '))

const huadong = parsed.sections.find((s) => s.title === '华东')
console.log('\n--- 华东表（城市×周次）---')
console.log('行数：', huadong.tables[0].rows.length)
console.log('首列去重：', [...new Set(huadong.tables[0].rows.map((r) => r[0]))].join(','))

const hang = parsed.sections.find((s) => s.title === '杭州')
console.log('\n--- 杭州表（站点×周次）---')
console.log('行数：', hang.tables[0].rows.length)
console.log('agg：', hang.tables[0].agg.map((a) => `${a.name}=${a.agg}`).join('  '))
console.log('空首列行数：', hang.tables[0].rows.filter((r) => !r[0]).length)

console.log('\n--- 缺数写法分布（断言四要求至少命中一种）---')
for (const t of ['杭州', '宁波', '深圳', '广州', '苏州']) {
	const sec = parsed.sections.find((s) => s.title === t)
	if (!sec) continue
	const tb = sec.tables[0]
	const cnt = (col) => {
		const i = tb.columns.indexOf(col)
		return tb.rows.filter((r) => r[i] === '-' || r[i] === '' || r[i] === '—').length
	}
	console.log(`  ${t}：完成数缺 ${cnt('完成数')}、完成率缺 ${cnt('完成率')}、客单价缺 ${cnt('客单价')}`)
}

console.log('\n--- drill ---')
const d = createDrill(parsed)
console.log('根层：', d.current().section.title)
console.log('全国表可下钻行数：', drillableCount(d.current().table, d), '/', d.current().table.rows.length)
console.log('collisions：', JSON.stringify(d.collisions))
const e1 = d.enter('华东')
console.log("enter('华东')：", JSON.stringify(e1))
// 从华东表里找「杭州市」那行
const szRow = huadong.tables[0].rows.find((r) => String(r[0]).endsWith('市'))
console.log('华东表里带「市」的行：', szRow ? szRow[0] : '（没有）')
if (szRow) {
	const e2 = d.enter(szRow[0])
	console.log(`enter('${szRow[0]}')：`, JSON.stringify(e2), '→ 当前层:', d.current().section.title, 'matchedBy:', d.current().matchedBy)
}
const e3 = d.enter('杭州')
console.log("enter('杭州')：", JSON.stringify(e3), e3.ok ? `→ 层=${d.current().section.title} 行数=${d.current().table.rows.length}` : '')

console.log('\n--- 率值不可加（杭州 10 站点 × 13 周）---')
const sum = naiveSum(d.current().table, '完成率')
console.log('naiveSum(完成率) =', sum.toFixed(2), `（= ${sum.toFixed(1)} 个百分点，130 个值相加，荒谬度可见）`)
const w = weightedRatio(d.current().table, '完成数', '订单数')
console.log('weightedRatio =', w.toFixed(4))

console.log('\n--- 节点规模（给渲染层估工作量）---')
const t = d.current().table
console.log('当前层 text 节点数 =', (t.rows.length + 1) * t.columns.length)
const allRows = parsed.blocks.filter((b) => b.type === 'table').reduce((a, b) => a + b.table.rows.length, 0)
console.log('全文档数据行 =', allRows)
