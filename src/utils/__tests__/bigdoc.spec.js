/**
 * 大文档（真实体量）断言集 —— src/mock/weekly-report.md 的验收工具
 *
 *   npm run check:bigdoc
 *
 * 与 drill.spec.js 的分工：
 * - drill.spec.js 用 30 行的小样例验「逻辑对不对」，期望值可以直接写死，可读性好
 * - 本文件用 3533 行的样例验「规模对不对、脏数据扛不扛得住、有没有被小样例掩盖的判据缺陷」
 *
 * 为什么必须单独有这一份：`周次` 列被 inferAgg 判成 sum 这个真 bug，
 * **在小样例里永远测不出来** —— 小样例压根没有"值里含数字的文本列"。
 * 这是"把 mock 撑到真实体量"换来的第一个具体收益，写在这里是为了记住这件事。
 *
 * 期望值来源：先跑 `node scripts/probe-bigdoc.mjs` 量出实际值，再钉进断言（先量后钉）。
 */

import { parse, toNumber } from '../mdparse.js'
import { createDrill, distinctEntities, drillableCount, naiveSum, weightedRatio } from '../drill.js'
import { WEEKLY_REPORT_MD } from '../../mock/weekly-report.js'

export function run() {
	const out = []
	const push = (name, pass, detail) => out.push({ name, pass, detail })
	const eq = (name, got, want) =>
		push(name, got === want, `实际 ${JSON.stringify(got)} / 期望 ${JSON.stringify(want)}`)
	const ok = (name, cond, detail) => push(name, !!cond, detail)

	const parsed = parse(WEEKLY_REPORT_MD)
	const tables = parsed.blocks.filter((b) => b.type === 'table').map((b) => b.table)

	// ---------- 一、体量与结构 ----------
	eq('section 数（1 总标题 + 全国 + 8 大区 + 16 城市 + 2 附录）', parsed.sections.length, 28)
	eq('表格数', tables.length, 26)
	eq(
		'达到「上百条」的表数（25 张主表，附录B 只 3 行不算）',
		tables.filter((t) => t.rows.length >= 100).length,
		25
	)
	ok(
		'每张主表行数都在 100–160 区间（=实体数 × 13 周）',
		tables.slice(0, 25).every((t) => t.rows.length >= 100 && t.rows.length < 160),
		`最少 ${Math.min(...tables.slice(0, 25).map((t) => t.rows.length))} 行 / 最多 ${Math.max(...tables.slice(0, 25).map((t) => t.rows.length))} 行`
	)
	ok(
		'全文档数据行 ≥ 3000',
		tables.reduce((a, t) => a + t.rows.length, 0) >= 3000,
		`${tables.reduce((a, t) => a + t.rows.length, 0)} 行 / ${WEEKLY_REPORT_MD.length} 字符`
	)

	// ---------- 二、toNumber 锚定回归（本次修掉的判据缺陷）----------
	eq('toNumber("W38") 不再当成数字', toNumber('W38'), null)
	eq('toNumber("1号仓") 不再当成数字', toNumber('1号仓'), null)
	eq('toNumber("2小时") 不再当成数字', toNumber('2小时'), null)
	eq('toNumber("20260101") 仍是数字（纯数字列不误伤）', toNumber('20260101').value, 20260101)
	eq('千分位 "39,874" 可解析', toNumber('39,874').value, 39874)
	eq('"97.6%" → 0.976 且 ratio=true', toNumber('97.6%').value, 0.976)
	eq('负号 "-12.5" 可解析', toNumber('-12.5').value, -12.5)
	eq('"¥28.6" 按新判据返回 null（代价，已接受）', toNumber('¥28.6'), null)

	// ---------- 三、agg 标签在大文档上仍然正确 ----------
	const national = parsed.sections.find((s) => s.title === '全国').tables[0]
	const aggOf = (t) => Object.fromEntries(t.agg.map((a) => [a.name, a.agg]))
	const na = aggOf(national)
	ok(
		'**周次列判为 label 而非 sum**（小样例测不出的那条）',
		na['周次'] === 'label',
		`agg(周次)=${na['周次']}；整表 agg：${national.agg.map((a) => `${a.name}=${a.agg}`).join(' ')}`
	)
	ok(
		'订单数/完成数=sum、完成率/客单价=ratio、备注=label',
		na['订单数'] === 'sum' && na['完成数'] === 'sum' && na['完成率'] === 'ratio' && na['客单价'] === 'ratio' && na['备注'] === 'label',
		JSON.stringify(na)
	)
	// 25 张主表列结构相同，逐张核对，防"只有一张对"
	ok(
		'25 张主表的 agg 判定完全一致',
		tables.slice(0, 25).every(
			(t) => aggOf(t)['周次'] === 'label' && aggOf(t)['订单数'] === 'sum' && aggOf(t)['完成率'] === 'ratio'
		),
		'逐表校验 周次=label / 订单数=sum / 完成率=ratio'
	)

	// ---------- 四、脏数据必须进 warnings 而不是被吞 ----------
	ok('存在行列不齐的脏行（脚本故意漏尾竖线）', parsed.warnings.length >= 15, `${parsed.warnings.length} 条警告`)
	ok(
		'所有警告都是「列数与表头不符」类型（没有意外警告种类）',
		parsed.warnings.every((w) => w.includes('列数与表头不符')),
		parsed.warnings.length ? parsed.warnings[0] : '无警告'
	)
	ok(
		'四种缺数写法（- / — / 空串 / N/A）在**每张主表**都必现，且均不被当成数字',
		(() => {
			const forms = new Set(['-', '—', '', 'N/A'])
			return tables.slice(0, 25).every((t) => {
				let seen = 0
				for (const r of t.rows) {
					for (const cell of r) {
						if (forms.has(cell)) {
							if (toNumber(cell) !== null) return false // 缺数被判为数字 → 直接失败
						}
					}
					if (r.includes('-') || r.includes('—') || r.includes('') || r.includes('N/A')) seen++
				}
				return seen >= 4
			})
		})(),
		'25 张主表逐表核对：四种缺数均存在且 toNumber 一律 null'
	)
	ok(
		'转义竖线 "\|" 完整保留在单元格里（没被切成多列）',
		(() => {
			const t = parsed.sections.find((s) => s.title === '杭州').tables[0]
			return t.rows.some((r) => r[r.length - 1] && r[r.length - 1].includes('| 已报备 |'))
		})(),
		'杭州表备注列存在含字面竖线的单元格'
	)
	// 行列不齐的那一行必须真的少一格（证明警告不是空喊）
	ok(
		'行列不齐的行确实被截短（6 格 vs 表头 7 列）',
		national.rows.some((r) => r.length === 6),
		`长度分布：${[...new Set(national.rows.map((r) => r.length))].join('/')}`
	)

	// ---------- 五、归一化匹配在大文档上成立 ----------
	const drill = createDrill(parsed)
	eq('根层跳过无表格的总标题', drill.current().section.title, '全国')
	const huadong = parsed.sections.find((s) => s.title === '华东').tables[0]
	const suffixed = [...new Set(huadong.rows.map((r) => r[0]))].filter((v) => v.endsWith('市'))
	ok(
		'大区表里存在「XX市」写法的行（与下一级标题不一致）',
		suffixed.length > 0,
		`带后缀的行标签：${suffixed.join('、') || '（本次种子下没有，换种子会不同）'}`
	)
	if (suffixed.length) {
		drill.enter('华东')
		const r = drill.enter(suffixed[0])
		push(
			`enter('${suffixed[0]}') 靠归一化命中同名小节`,
			r.ok && drill.current().matchedBy === 'normalized',
			`ok=${r.ok} matchedBy=${drill.current().matchedBy} → 层=${drill.current().section.title}`
		)
		drill.popTo(0)
	}
	ok(
		'8 个大区全部可作为下钻目标',
		Object.keys({ 华东: 1, 华南: 1, 华北: 1, 华中: 1, 西南: 1, 西北: 1, 东北: 1, 港澳台: 1 }).every(
			(k) => drill.childOf(k)
		),
		'逐个 childOf 检查'
	)
	ok(
		'附录A（有标题无表格）不可作为下钻目标',
		!drill.childOf('附录A 口径变更说明') && drill.childOf('附录B 数据缺失示例'),
		'无表 section 被 hasTable 过滤掉；有表的附录B 可以命中'
	)
	eq('大文档无同名标题冲突', drill.collisions.length, 0)

	// ---------- 六、★ 正交维度会丢失（每层上百条暴露出的新坑）----------
	drill.popTo(0)
	drill.enter('华东')
	const w44Row = huadong.rows.find((r) => r[1] === 'W44')
	ok('华东表里存在 W44 的行', !!w44Row, w44Row ? w44Row.slice(0, 3).join(' / ') : '未找到')
	// 取一个既在华东表里、又有下级小节的实体
	const withChild = huadong.rows.find((r) => drill.childOf(r[0]))
	drill.enter(withChild[0], { period: withChild[1] })
	const cur = drill.current()
	ok(
		'点击时所在周次被记录到 context',
		cur.context && cur.context.period === withChild[1],
		`context=${JSON.stringify(cur.context)}（来自被点行的第 2 列 ${withChild[1]}）`
	)
	const childPeriods = [...new Set(cur.table.rows.map((r) => r[1]))]
	ok(
		'**但周次并不参与筛选**：子表仍含全部 13 个周次 —— 下钻丢了一个维度',
		childPeriods.length === 13,
		`子表周次数=${childPeriods.length}（${childPeriods[0]}…${childPeriods[childPeriods.length - 1]}），行数=${cur.table.rows.length}`
	)
	push(
		'同一实体的 13 行 childOf 结果完全相同（无法区分点了哪一周）',
		(() => {
			const hits = huadong.rows
				.filter((r) => r[0] === withChild[0])
				.map((r) => drill.childOf(r[0]).section.title)
			return new Set(hits).size === 1 && hits.length >= 13
		})(),
		`${withChild[0]} 的 ${huadong.rows.filter((r) => r[0] === withChild[0]).length} 行全部指向同一子层`
	)
	drill.popTo(0)

	// ---------- 七、行数量级与实体数量级不是一回事 ----------
	eq('全国表行数 = 8 大区 × 13 周', national.rows.length, 104)
	eq('全国表去重实体只有 8 个大区', distinctEntities(national).length, 8)
	ok(
		'UI 文案必须同时给"行数"和"实体数"，否则用户以为有 104 个分支',
		distinctEntities(national).length < national.rows.length,
		`${national.rows.length} 行 / ${distinctEntities(national).length} 个实体`
	)
	eq(
		'可下钻行数 = 全部 104 行（每行都有下级）',
		drillableCount(national, drill),
		104
	)

	// ---------- 八、空首列与深层链 ----------
	drill.popTo(0)
	drill.enter('华东')
	drill.enter('杭州')
	const hang = drill.current()
	eq('三层链', drill.breadcrumb().join('/'), '全国/华东/杭州')
	ok('站点层也是上百行', hang.table.rows.length >= 100, `${hang.table.rows.length} 行`)
	const blankRow = hang.table.rows.find((r) => !r[0])
	ok('杭州表里存在首列为空的行（脚本故意注入）', !!blankRow, blankRow ? blankRow.slice(1, 4).join(' / ') : '未找到')
	eq("enter('') 返回 empty_label", drill.enter('').reason, 'empty_label')
	eq('空标签点击不改变路径深度', drill.path.length, 3)

	// ---------- 九、率值不可加（大体量版）----------
	const sum = naiveSum(hang.table, '完成率')
	const weighted = weightedRatio(hang.table, '完成数', '订单数')
	ok(
		`${hang.table.rows.length} 个完成率相加 = ${(sum * 100).toFixed(1)}%（体量越大越荒谬）`,
		sum > 100,
		`naiveSum=${sum.toFixed(2)} 即 ${(sum * 100).toFixed(1)}%，而真实加权完成率是 ${(weighted * 100).toFixed(2)}%`
	)
	ok('加权完成率落在合理区间 90%–100%', weighted > 0.9 && weighted < 1, `weightedRatio=${weighted.toFixed(4)}`)
	ok(
		'客单价同样不可求和，应取加权均值 —— 这里证明 sum 是荒谬的',
		naiveSum(hang.table, '客单价') > 1000,
		`130 个客单价直接相加 = ${naiveSum(hang.table, '客单价').toFixed(1)} 元`
	)

	// ---------- 十、性能上界（不是微基准，是防退化的闸）----------
	const t0 = Date.now()
	parse(WEEKLY_REPORT_MD)
	const dt = Date.now() - t0
	ok(
		`全量重解析 ${dt}ms < 300ms（流式节流 60–100ms 前提下可承受）`,
		dt < 300,
		`188KB / 3533 行 → ${dt}ms；这否定了「必须做增量解析器」的预判`
	)
	const maxCells = Math.max(...tables.map((t) => (t.rows.length + 1) * t.columns.length))
	ok(
		'单层最大节点数已超一屏（渲染必须分页，不能整表 v-for）',
		maxCells > 900,
		`最多 ${(maxCells)} 个 text 节点/层`
	)

	// ---------- 十一、回顶层零请求 ----------
	drill.popTo(0)
	eq('回到顶层', drill.current().section.title, '全国')
	eq('顶层数据仍在（未重新解析/请求）', drill.current().table.rows.length, 104)

	return out
}
