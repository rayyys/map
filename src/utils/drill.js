/**
 * 下钻状态机（T5.1 + T5.5）
 *
 * 针对的场景：后端给的 md 里**每一层都有一张表**，靠小标题表达层级归属。
 * 于是「下钻」退化成一件事：**拿着被点行的标签，去找同名的 section**。
 * 没有请求、没有聚合、没有大模型参与 —— 所以零延迟、结果确定、可来回。
 *
 * 与原清单 T5.3（回问 Agent）的关系：那条是「后端只给汇总表」时的兜底。
 * 本文件成立的前提是文档带全层级，两者的差别只在数据在不在手里。
 *
 * 纯函数、零 DOM、零 uni API —— 逻辑层可直接搬到 H5 / 小程序 / 网页项目。
 */

import { toNumber } from './mdparse.js'

/**
 * 标签归一化：让「深圳市」能匹配上标题「深圳」
 *
 * 这是整个方案最脆的一环。真实数据里同一实体在不同层的写法经常不一致：
 * 表格行写「深圳市」而小标题写「深圳」，或者反过来；也可能带空格、全角括号。
 * 所以必须有归一化，也必须让 UI 报告「这次是靠归一化对上的」——
 * 归一化匹配是**妥协而非正确**，一旦将来出现「广东省」和「广东店」就会被误并。
 *
 * @param {string} s 行标签或小标题
 * @returns {string} 归一化后的键
 */
export function normLabel(s) {
	let t = String(s == null ? '' : s)
		.trim()
		.toLowerCase()
		.replace(/\s+/g, '')
		.replace(/[（(].*?[)）]/g, '') // 去掉「杭州（本部）」这类括注
	// 只在长度 > 2 时削掉行政后缀，避免「沙市」「JS市」被削空
	if (t.length > 2) t = t.replace(/[省市区县]$/, '')
	return t
}

/**
 * 用 section 标题建倒排索引
 * @param {Array} sections parse() 的输出
 * @returns {{map:Map, collisions:string[]}}
 */
export function buildIndex(sections) {
	const map = new Map()
	const collisions = []
	for (const sec of sections) {
		if (!sec.title) continue
		const key = normLabel(sec.title)
		if (map.has(key)) collisions.push(sec.title) // 同名 section 会让上层数据被覆盖
		map.set(key, sec)
		if (sec.title !== key) map.set(sec.title, sec) // 原文标题也直接可查（精确命中优先）
	}
	return { map, collisions }
}

/** 这个 section 有可展示的表吗 */
function hasTable(sec) {
	return !!(sec && sec.tables && sec.tables.length)
}

/**
 * 创建一个下钻会话
 * @param {{sections:Array}} parsed parse() 的结果
 * @param {{rootTitle?:string}} [opts] 不指定则取第一张「带表格的」表所在 section
 * @returns {object} 带 path 的状态对象（可变，页面持有它）
 */
export function createDrill(parsed, opts = {}) {
	const { map, collisions } = buildIndex(parsed.sections || [])
	const sections = parsed.sections || []

	let root = null
	if (opts.rootTitle) {
		root = map.get(normLabel(opts.rootTitle))
	} else {
		// 「# 站点运营周报」这种总标题没有表，要跳过它
		root = sections.find(hasTable) || null
	}
	if (!root) throw new Error('createDrill: 文档里找不到任何带表格的 section')

	const drill = {
		index: map,
		collisions,
		path: [{ label: root.title, section: root, table: root.tables[0], matchedBy: 'root' }],

		/** 当前层 */
		current() {
			return this.path[this.path.length - 1]
		},

		/** 面包屑，渲染用 */
		breadcrumb() {
			return this.path.map((s) => s.label)
		},

		/**
		 * 某一行能不能点下去（UI 据此决定要不要画「›」）
		 * @returns {false|{section:object, matchedBy:string}}
		 */
		childOf(label) {
			const exact = this.index.get(String(label).trim())
			if (exact && hasTable(exact)) return { section: exact, matchedBy: 'exact' }
			const norm = this.index.get(normLabel(label))
			if (norm && hasTable(norm)) return { section: norm, matchedBy: 'normalized' }
			return false
		},

		/**
		 * 进入某行的下一层
		 * @param {string} label 被点行的**首列值**
		 * @param {{period?:string, extra?:object}} [ctx] 被点行的其余正交维度（如周次）
		 * @returns {{ok:boolean, reason?:string, label:string}}
		 *
		 * ⚠ 关于 ctx：真实体量下（每层 = 实体 × 周期）一个实体有 N 行，它们全部命中同一子层，
		 * 所以「点的是哪一周」这个信息在本模型里**无法参与定位**，只能记下来展示。
		 * 这不是实现偷懒，而是「靠标题表达归属」这个约定的必然结果 —— 标题里没有周期信息。
		 * 真要按周次筛，必须后端给结构化层级字段（见 docs/learn-drill.md 第二节）。
		 */
		enter(label, ctx) {
			if (label == null || String(label).trim() === '') {
				return { ok: false, reason: 'empty_label', label }
			}
			const hit = this.childOf(label)
			if (!hit) {
				// 文档里没有这一层的下级表（或下级表没解析出来）
				// 上层 UI 应提示「该维度暂无更细数据」，绝不能崩或静默无反应
				return { ok: false, reason: 'no_child', label }
			}
			// 防回环：标题与行标签互相命中会形成死循环（A→B→A）
			if (hit.section === this.current().section) {
				return { ok: false, reason: 'self_loop', label }
			}
			if (this.path.some((s) => s.section === hit.section)) {
				return { ok: false, reason: 'loop', label }
			}
			this.path.push({
				label: String(label).trim(),
				section: hit.section,
				table: hit.section.tables[0],
				matchedBy: hit.matchedBy,
				context: ctx || null
			})
			return { ok: true }
		},

		/** 回到第 i 层（面包屑点击用），顶层 i=0 */
		popTo(i) {
			this.path.length = Math.max(1, Number(i) + 1)
			return this.current()
		},

		/** 退一层 */
		back() {
			if (this.path.length > 1) this.path.pop()
			return this.current()
		}
	}

	return drill
}

/**
 * 首列标签列表 —— 下钻层级树的「这一层有哪些分支」，用于统计可下钻率
 */
export function rowLabels(table) {
	return (table.rows || []).map((r) => r[0])
}

/**
 * 首列去重后的实体数。
 * 「每层上百行」里绝大多数是同一实体的不同周期，UI 用这个数才能
 * 把「143 行 = 11 个城市」说明白，而不是让用户以为有 143 个分支。
 */
export function distinctEntities(table) {
	return [...new Set(rowLabels(table).filter((v) => v !== '' && v != null))]
}

/**
 * 某一层里「有下级」的行数占比，UI 可用来提示「本层不可继续下钻」
 */
export function drillableCount(table, drill) {
	return rowLabels(table).filter((l) => drill.childOf(l)).length
}

/* ------------------------------------------------------------------ *
 * 下面两个函数在「每层都给了表」的路线里其实用不到。
 * 留着是为了让断言能**证明率值不可加**这件事（T5.4），
 * 以及将来后端只给明细表时（情况 A）直接可用。
 * ------------------------------------------------------------------ */

/** 天真求和：把某列直接相加 —— 对比率列这样做会得出荒谬结果
 *
 * 单位约定：**统一返回小数**（99.5% → 0.995），与 weightedRatio 一致。
 * 两个函数单位不同是个典型陷阱（一个返 294.8、一个返 0.983，对比时直接错），
 * 所以这里复用 mdparse 的 toNumber，它已经把 % 归一为分数。
 */
export function naiveSum(table, colName) {
	const ci = table.columns.indexOf(colName)
	if (ci < 0) return NaN
	return table.rows.reduce((acc, r) => {
		const c = toNumber(r[ci])
		return acc + (c ? c.value : 0)
	}, 0)
}

/** 正确做法：分子分母各自求和再相除 */
export function weightedRatio(table, numName, denName) {
	const ni = table.columns.indexOf(numName)
	const di = table.columns.indexOf(denName)
	if (ni < 0 || di < 0) return NaN
	const num = table.rows.reduce((a, r) => a + (Number(r[ni]) || 0), 0)
	const den = table.rows.reduce((a, r) => a + (Number(r[di]) || 0), 0)
	return den === 0 ? NaN : num / den
}
