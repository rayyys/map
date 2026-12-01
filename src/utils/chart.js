/**
 * 表格 → 柱状图中间表示（IR）→ ECharts option（T4.4 / 阶段 3，选型改判为 ECharts 后的交付路径）
 *
 * 为什么中间要隔一层 spec 而不直接从 table 拼 option：
 * - spec 是**我们自己的协议**，option 只是它在 ECharts 上的一种投影。
 *   将来换库或退回 DOM 渲染，改的是投影函数，下钻语义与断言全部保留。
 * - 下钻要用的判断（哪些柱子是同一批实体、能不能逐柱过渡、率值列能不能求和）
 *   必须在纯函数层定死并能被 Node 断言，放进 option 里就测不到了。
 *
 * ⚠ 一条被踩过的坑，代码里三处约束都为它存在：
 *   1. **本文件不得输出任何函数**。逻辑层→视图层（renderjs）传 prop 走序列化，
 *      函数会被静默丢掉，表现为「tooltip 空白」这种查半天的哑 bug。
 *      formatter 一律留在壳里挂。断言 `option 可 JSON 往返` 专门钉这条。
 *   2. **bands[].key 必须是数据身份，不能是下标**。下钻后第 3 根柱子如果不是同一个实体，
 *      逐柱过渡会把「华东」长成「宁波」——动画在说谎且不报错。
 *   3. **yAxis.min 恒为 0**。截断轴会把 5% 的差画成两倍高。
 *
 * 零 DOM / 零 uni.*，只依赖同目录的纯函数模块，可被 Node 直接 import（断言依赖这点）。
 */

import { toNumber } from './mdparse.js'
import { normLabel } from './drill.js'

/** 超过这个柱数就关掉逐柱 stagger 动画：瓶颈从来是节点数与帧内工作量，不是数据量 */
export const MAX_ANIM_BANDS = 40

/** 数值列的聚合方式：table.agg 里的 'sum'/'avg'/'ratio' 映射到画图上取什么值 */
const VALUE_AGG = { sum: 'sum', avg: 'avg', ratio: 'avg' }

/**
 * 实体稳定标识。刻意只做 trim 而不做 normLabel ——
 * normLabel 会削掉「市/省/区」后缀，用于**标题匹配**是对的，
 * 但拿来当 key 会让「州」字相同的两个不同实体撞同一个 key，柱子会互相覆盖。
 */
export function entityKey(label) {
	return String(label == null ? '' : label).trim()
}

/** 周期列（正交维度）。找不到就返回 -1，表示这张表没有第二维度 */
export function periodColIndex(table, name = '周次') {
	return table.columns.indexOf(name)
}

/**
 * 默认列表选择：首列当 X，第一个「可聚合的数值列」当 Y。
 * 明确跳过 label 列与全空列，避免选中「备注」「日期」这种不可求和的列。
 */
export function pickColumns(table, opts = {}) {
	const xi = opts.xCol ? table.columns.indexOf(opts.xCol) : 0
	let yi = opts.yCol ? table.columns.indexOf(opts.yCol) : -1
	if (yi < 0) {
		yi = table.agg.findIndex((a, ci) => ci !== xi && VALUE_AGG[a.agg])
	}
	if (xi < 0) throw new Error(`pickColumns: 找不到 X 列「${opts.xCol}」`)
	if (yi < 0) throw new Error('pickColumns: 这张表里没有可画柱状的数值列')
	return { xi, yi }
}

/** Y 轴刻度：取 1/2/2.5/5/10 × 10^n 里最贴近的步长，顶格向上取整到步长 */
export function niceTicks(max, count = 4) {
	if (!(max > 0)) return { step: 1, top: 1 }
	const raw = max / count
	const mag = Math.pow(10, Math.floor(Math.log10(raw)))
	const n = raw / mag
	const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag
	return { step, top: Math.ceil(max / step) * step }
}

/**
 * table → spec。纯函数，不碰 DOM / uni / ECharts。
 * @param {object} table mdparse 的 {columns, rows, agg}
 * @param {object} [opts]
 * @param {string} [opts.xCol] 指定 X 列名
 * @param {string} [opts.yCol] 指定 Y 列名
 * @param {(label:string)=>(false|{matchedBy:string})} [opts.childOf] 由 drill.childOf 注入，
 *        用它而不是引 drill 实例，是为了让断言能传一个假函数进来验 drillable 字段
 * @param {number} [opts.top] 只画前 N 根（排名场景），其余折进 warnings
 */
export function buildBar(table, opts = {}) {
	if (!table || !Array.isArray(table.columns) || !Array.isArray(table.rows)) {
		throw new Error('buildBar: 需要一个 {columns, rows, agg} 表格对象')
	}
	const { xi, yi } = pickColumns(table, opts)
	const yAgg = table.agg[yi]
	const pci = periodColIndex(table, opts.periodCol)
	const warnings = []

	// 1. 按实体分组。真实体量下每张表是 实体 × 13 周（143 行 = 11 个城市），
	//    直接画会得到 143 根柱子并让人以为有 143 个分支 —— 必须先折叠。
	const groups = new Map()
	for (const row of table.rows) {
		const key = entityKey(row[xi])
		if (!key) continue
		let g = groups.get(key)
		if (!g) {
			g = { key, label: key, vals: [], periods: [] }
			groups.set(key, g)
		}
		const c = toNumber(row[yi])
		if (c) g.vals.push(c.value)
		if (pci >= 0 && row[pci] != null) g.periods.push(String(row[pci]))
	}
	if (groups.size === 0) {
		return { type: 'bar', bands: [], warnings: ['本层没有可解析的数值行，已退回表格'], meta: null }
	}

	// 2. 聚合取值。这里必须说破两件事：率值不能求和、周期维度会丢失。
	const mode = yAgg.agg === 'ratio' ? 'avg' : VALUE_AGG[yAgg.agg] || 'sum'
	/**
	 * ★ 量纲修正：`toNumber('90%')` 给的是 **0.9** 而不是 90（mdparse 把 ratio 存成 0~1 小数），
	 * 而轴与文案要按百分数说话。不在这里放大，就会画出高度 0.85 的柱子配「0.85%」的标签 ——
	 * 静默错 100 倍，且 H5 与 App 上都长得很正常。原值仍留在 bands[].rawValue。
	 */
	const scale = yAgg.agg === 'ratio' ? 100 : 1
	if (yAgg.agg === 'ratio') {
		warnings.push(
			`「${yAgg.name}」是率值列，已按**未加权简单均值**汇总 —— 它不等于加权真值` +
			`（实测杭州表 130 行：简单均值与加权值可差数个百分点），要准确值必须回明细用分子/分母各自求和`
		)
	}
	if (pci >= 0) {
		warnings.push(
			`本表带第二维度「${table.columns[pci]}」，柱高是跨全部周期的聚合值 —— ` +
			`点柱子下钻时该维度会丢失（md 标题里没有周期位可存）`
		)
	}

	let bands = [...groups.values()].map((g) => {
		const raw = g.vals.length
			? g.vals.reduce((a, b) => a + b, 0) / (mode === 'sum' ? 1 : g.vals.length)
			: null
		return {
			key: g.key,
			label: g.label,
			value: raw === null ? null : Number((raw * scale).toFixed(4)),
			rawValue: raw === null ? null : Number(raw.toFixed(6)),
			n: g.vals.length,
			periods: g.periods.length,
			drillable: false,
			matchedBy: null
		}
	})
	// 拿不到数的实体排到最后而不是丢掉 —— 丢掉会让「柱子少了」成为静默错
	bands.sort((a, b) => (b.value == null ? -1 : b.value) - (a.value == null ? -1 : a.value))

	if (typeof opts.childOf === 'function') {
		for (const b of bands) {
			const hit = opts.childOf(b.label)
			if (hit) {
				b.drillable = true
				b.matchedBy = hit.matchedBy
			}
		}
	}

	// 3. 排名截断：截掉必须在 warnings 里报出来，不能悄悄少画
	const total = bands.length
	if (opts.top && bands.length > opts.top) {
		warnings.push(`只画前 ${opts.top} 根，另有 ${bands.length - opts.top} 个实体未显示`)
		bands = bands.slice(0, opts.top)
	}

	const max = Math.max(0, ...bands.map((b) => (b.value == null ? 0 : b.value)))
	const ticks = niceTicks(max)

	return {
		type: 'bar',
		bands,
		x: { name: table.columns[xi], kind: classifyAxis(table.columns[xi]) },
		y: { name: yAgg.name, agg: yAgg.agg, mode, scale, unit: yAgg.agg === 'ratio' ? '%' : '' },
		baseline: 0,
		ticks,
		animation: {
			enabled: true,
			duration: 260,
			stagger: total > MAX_ANIM_BANDS ? 0 : 15
		},
		meta: { rowCount: table.rows.length, bandCount: total, collapsed: total !== table.rows.length },
		warnings
	}
}

/** 轴语义分类，只用于 warnings 与后续换壳时的形态判断 */
function classifyAxis(name) {
	const n = String(name || '')
	if (/年|月|日|周|季|时|期|时间|date|week|month/i.test(n)) return 'time'
	return 'entity'
}

/**
 * spec → ECharts option。**输出必须 JSON-safe**（无函数、无 undefined），
 * 因为 App 端要经 renderjs 从逻辑层序列化传到视图层，函数会被静默丢弃。
 * tooltip.formatter 请由壳自己挂，别写在这里。
 */
export function toEChartsOption(spec) {
	const labels = spec.bands.map((b) => b.label)
	return {
		animation: spec.animation.enabled,
		animationDuration: spec.animation.duration,
		animationDelay: null, // 逐柱延迟由壳用函数补，此处占位以保持 JSON-safe
		animationDurationUpdate: spec.animation.duration,
		universalTransition: { enabled: false }, // ★ 下钻是「一个实体裂成一堆」，默认 morph 会说谎
		grid: { left: 46, right: 14, top: 30, bottom: 46 },
		xAxis: {
			type: 'category',
			data: labels,
			axisLabel: {
				interval: labels.length > 8 ? 1 : 0,
				rotate: labels.length > 6 ? 30 : 0,
				fontSize: 10
			}
		},
		yAxis: {
			type: 'value',
			min: spec.baseline, // 恒 0，断言钉住
			max: spec.ticks.top,
			interval: spec.ticks.step,
			axisLabel: { fontSize: 10 }
		},
		series: [
			{
				type: 'bar',
				barMaxWidth: 28,
				data: spec.bands.map((b) => ({
					value: b.value,
					// itemId 是 ECharts 做元素身份匹配的字段：喂我们的数据 key，
					// 而不是让它用下标 —— 这是「动画会不会说谎」在库侧的落点
					itemId: b.key,
					drillable: b.drillable,
					hl: b.drillable ? { opacity: 1 } : { opacity: 0.55 }
				})),
				emphasis: { focus: 'none' }
			}
		]
	}
}

/**
 * 允许逐柱过渡吗 —— 只有**同一批实体**才允许（换 Y 列、切筛选、同一层刷新）。
 * 下钻一定会变实体集合，所以这里必然返回 false，壳应改走「整层推进」动画。
 * 用 label 序列全等而不是长度或下标比较：长度相同但实体不同恰好是最阴险的情况。
 */
export function canMorph(prev, next) {
	if (!prev || !next || prev.type !== next.type) return false
	if (prev.bands.length !== next.bands.length) return false
	return prev.bands.every((b, i) => b.key === next.bands[i].key)
}

/** 下钻后两层的实体重叠度（0~1）。壳用它决定要不要画「分裂」引导线 */
export function overlapRatio(prev, next) {
	if (!prev || !next || !prev.bands.length || !next.bands.length) return 0
	const set = new Set(next.bands.map((b) => normLabel(b.key)))
	const hit = prev.bands.filter((b) => set.has(normLabel(b.key))).length
	return hit / prev.bands.length
}
