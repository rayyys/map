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
 *   3. **轴必须包含 0**。截断轴会把 5% 的差画成两倍高。
 *      非负数据时下限就是 0；含负值时下限要向下包住它（恒给 0 会把负柱整条裁掉，
 *      看上去就像「没有数据」），这两件事不矛盾 —— v21 才把它区分开。
 *   4. **「不可求和」不等于「是百分数」**。agg=ratio 只能说这列要取均值；
 *      要不要 ×100、要不要标 %，得看格子里有没有 % —— v24 把「客单价 62.7 元」画成 6,270% 就是混了这两件。
 *
 * 零 DOM / 零 uni.*，只依赖同目录的纯函数模块，可被 Node 直接 import（断言依赖这点）。
 */

import { toNumber } from './mdparse.js'
import { normLabel } from './drill.js'

// v28 删掉了这里的 `MAX_ANIM_BANDS = 40`：它唯一的作用是给 `spec.animation.stagger` 归零，
// 而 stagger 从写下起没被任何壳消费过（第 4 个死键，跟根级 universalTransition、data[].hl 同类）。
// 故事记在 docs/learn-chart.md 5.6，代码里只留这一行。

/**
 * 跨层 morph 分裂（一根柱裂成 N 根）的总开关。v28 定为 false。
 * 放在协议层而不是直接写死在 option 里，是为了让「关掉了」本身可断言、可一刀翻回；
 * 完整证据与数字在 toEChartsOption 用到它的那段注释里。
 */
const MORPH_DIVIDE = false

/**
 * 空态 spec —— 结构完整的单一真相源。
 * 它住在协议层而不是页面里，因为「这层无数据时该长什么样」是 spec 的定义，
 * 不是某个壳的局部决定；而断言要能直接钉住它（写在 lab.vue 里就测不到）。
 * ⚠ 它必须能被 toEChartsOption 直接投影 —— 这条就是 v21 那个白屏 bug 的正面形式。
 */
export const EMPTY_SPEC = {
	type: 'bar',
	bands: [],
	x: { name: '', kind: 'entity' },
	y: { name: '', agg: 'unknown', mode: 'sum', scale: 1, unit: '' },
	baseline: 0,
	axisMin: 0,
	ticks: { step: 1, top: 1 },
	// 本层挂在哪个父实体下。'root' = 顶层，它永远非空 ——
	// 因为 echarts 拿不到 groupId 时会静默退回按下标配对（那会说谎），见 toEChartsOption
	groupId: 'root',
	animation: { enabled: false, duration: 0 },
	meta: null,
	warnings: []
}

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

/**
 * 本层挂在哪个父实体下 —— 从面包屑算 groupId（v27）。
 * 为什么放在协议层而不是就地写在页面里：这一条是分裂补间的对应依据，
 * 写错了不报错也不崩，只是柱子不再分裂 —— 把一个会静默失败的判据
 * 留在断言够不着的地方，等于它不存在。页面只该递进来它手上的 crumbs。
 * ★ 取的是**最后一个**而不是倒数第二个，这里踩过一次差一层的坑：
 * drill.path[k].label 记的是「点哪一行进来的第 k 层」，也就是**当前层自己的那一项就是父实体**；
 * 倒数第二项是爷爷层的名。顶层（length===1）那一项是文档标题而不是数据行，不能当身份用，
 * 所以只能退到 'root'。这三格语义必须分开：父身份 / 爷爷层 / 文档标题。
 */
export function layerGroupId(crumbs) {
	const cr = Array.isArray(crumbs) ? crumbs : []
	return cr.length > 1 ? entityKey(cr[cr.length - 1]) : 'root'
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
 * @param {string} [opts.groupId] 本层挂在哪个父实体下（v27）。不传就是 'root'。
 *        它必须等于**上一层被点那根的 childGroupId**，否则 echarts 找不到父子对应，
 *        分裂动画静默失效 —— 所以 lab.vue 那边用同一个 entityKey 算，不自己发一个名字
 */
export function buildBar(table, opts = {}) {
	if (!table || !Array.isArray(table.columns) || !Array.isArray(table.rows)) {
		throw new Error('buildBar: 需要一个 {columns, rows, agg} 表格对象')
	}
	const { xi, yi } = pickColumns(table, opts)
	const yAgg = table.agg[yi]
	const pci = periodColIndex(table, opts.periodCol)
	const warnings = []
	// 父身份要在早退分支之前就算好：v21 那次就是字段长在循环之后，早退的 spec 缺字段把投影拼崩了。
	// 非空字符串才收，否则一律退回 'root' —— 空串到了 echarts 那边是 falsy，会静默退到按下标配对
	const groupId = typeof opts.groupId === 'string' && opts.groupId !== '' ? opts.groupId : 'root'
	/**
	 * mode / scale / unit 先算出来。它们早退分支也要用 ——
	 * v21 之前的写法是把它们放在分组循环之后，于是早退的 spec 缺字段，
	 * 投影交给 toEChartsOption 读 spec.animation.enabled 直接 TypeError。
	 */
	const mode = yAgg.agg === 'ratio' ? 'avg' : VALUE_AGG[yAgg.agg] || 'sum'
	/**
	 * ★ scale / unit 不能只看列名 —— v24 写 docs/learn-chart.md 时量出来的真 bug。
	 * `inferAgg` 的名字规则把「客单价」「人均」这类列判成 ratio，那一半是对的（它们**不可求和**）；
	 * 错的是这里原先把 ratio 直接等价成「值要 ×100 并标 %」。客单价的格子里没有 % 号（`62.7` 是元），
	 * 于是柱高被放大 100 倍、Y 轴印成「6,270%」—— 静默错，两列数据看着都“正常”。
	 * 判据必须分开：**「不可求和」由列名 + 值形态共同决定，「是百分数」只由值形态决定**。
	 * `toNumber` 已经在每个格子上记了 `ratio` 位，所以这里去数格子而不是猜列名。
	 */
	let scale = 1
	let unit = ''
	let numCells = 0
	let pctCells = 0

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
		if (c) {
			g.vals.push(c.value)
			numCells++
			if (c.ratio) pctCells++
		}
		if (pci >= 0 && row[pci] != null) g.periods.push(String(row[pci]))
	}
	if (groups.size === 0) {
		// 必须从 EMPTY_SPEC 出发而不是另写一份：两处各写一遍迟早分叉。
		// v21 之前这里只带了 5 个字段，而 lab 页的 try/catch 只包了 buildBar、
		// 投影是在另一个 computed 里裸调的，于是一张空表能让整页白屏。
		return {
			...EMPTY_SPEC,
			groupId,
			x: { name: table.columns[xi] || '', kind: classifyAxis(table.columns[xi]) },
			y: { name: yAgg.name, agg: yAgg.agg, mode, scale, unit },
			meta: { rowCount: table.rows.length, bandCount: 0, collapsed: false },
			warnings: ['本层没有可解析的数值行，已退回表格']
		}
	}

	// 2. 聚合取值。这里必须说破两件事：率值不能求和、周期维度会丢失。
	//    （mode 在上面已定；scale / unit 要等扫完格子才能定，见下面 ★ 那条）
	/**
	 * ★ 量纲修正：`toNumber('90%')` 给的是 **0.9** 而不是 90（mdparse 把带 % 的格子存成 0~1 小数），
	 * 而轴与文案要按百分数说话。不在这里放大，就会画出高度 0.85 的柱子配「0.85%」的标签 ——
	 * 静默错 100 倍，且 H5 与 App 上都长得很正常。原值仍留在 bands[].rawValue。
	 * ⚠ 但放大的前提是这个列**真的**是百分数（格子里有 %）：只凭列名判 ratio 会把「客单价 62.7 元」
	 * 放大成「6,270%」—— v24 就是靠这个反向例子把它抖出来的。
	 */
	if (yAgg.agg === 'ratio') {
		warnings.push(
			`「${yAgg.name}」是率值列，已按**未加权简单均值**汇总 —— 它不等于加权真值` +
			`（实测杭州表 130 行：简单均值与加权值可差数个百分点），要准确值必须回明细用分子/分母各自求和`
		)
		if (numCells > 0 && pctCells === numCells) {
			// 格子真的带 %（完成率那类）：才放大 100 倍并给轴加 %
			scale = 100
			unit = '%'
		} else {
			warnings.push(
				`「${yAgg.name}」只因列名被判为不可求和（取均值），格子里没有 % 号 —— ` +
				`柱高按原值给（不 ×100）、轴不加 %。要带单位得由后端在列名或 agg 里明说`
			)
			if (pctCells > 0) {
				warnings.push(`本列只有 ${pctCells}/${numCells} 个格子带 %，形态混杂 —— 一律按不带 % 处理，请核对数据源`)
			}
		}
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
			// 我在下一层的哪个组里。不可下钻的柱子保持空串（echarts 那侧 falsy 就是不参入分裂）
			childGroupId: '',
			matchedBy: null
		}
	})
	// 拿不到数的实体排到最后而不是丢掉 —— 丢掉会让「柱子少了」成为静默错
	bands.sort((a, b) => (b.value == null ? -1 : b.value) - (a.value == null ? -1 : a.value))

	// 全空与部分空要分开说：不说的话，用户看到的是一张正常的空图，
	// 而真实原因是「这一列一个数也没解析出来」
	const nullish = bands.reduce((n, b) => n + (b.value === null ? 1 : 0), 0)
	if (nullish === bands.length) {
		warnings.push(`本层 ${bands.length} 个实体在「${yAgg.name}」列都取不到数值，图会是空的`)
	} else if (nullish) {
		warnings.push(`${nullish} 个实体取不到数值，已排到末尾而不是丢掉`)
	}

	if (typeof opts.childOf === 'function') {
		for (const b of bands) {
			const hit = opts.childOf(b.label)
			if (hit) {
				b.drillable = true
				b.matchedBy = hit.matchedBy
				/**
				 * ★ 子层组身份（v27，分裂补间的对应关系就靠它）。
				 * 这里刻意用 `entityKey(b.label)`（行标签）而不是 `normLabel(hit.section.title)`（子层标题）：
				 * 两侧必须用**同一个导函数**才能撞上。而进入子层时页面手上的信息就是那一行的标签，
				 * 所以两侧都取 entityKey(行标签)。一旦有一侧改用标题，行标签「杭州市」与标题「杭州」
				 * 就对不上 —— 而失败方式是**静默的**：不报错、不崩，只是柱子不再分裂，直接淡入。
				 */
				b.childGroupId = entityKey(b.label)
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
	const min = Math.min(0, ...bands.map((b) => (b.value == null ? 0 : b.value)))
	const ticks = niceTicks(max)
	/**
	 * ★ 轴下限。文件头那条「yAxis.min 恒为 0」是为了防截断轴把 5% 的差画成两倍高，
	 * 但它真正的意思是「轴必须包含 0」而不是「下限必须是 0」。
	 * 一律给 0 会把负值柱子整条裁掉（亏损、环比差值这种列看上去就是「没有数据」），
	 * 所以这里向下取到步长的整数位。非负数据下仍为 0，原断言不变绿。
	 */
	const axisMin = min < 0 ? -Math.ceil(-min / ticks.step) * ticks.step : 0
	if (min < 0) {
		warnings.push('本列含负值，轴下限已按步长向下包住它（基线仍从 0 读，不做截断轴）')
	}

	return {
		type: 'bar',
		bands,
		x: { name: table.columns[xi], kind: classifyAxis(table.columns[xi]) },
		y: { name: yAgg.name, agg: yAgg.agg, mode, scale, unit },
		baseline: 0,
		axisMin,
		ticks,
		groupId,
		animation: {
			enabled: true,
			/**
			 * 260ms 是 v28 从 500 退回来的。500 是 v27 给「clone 分裂把 N 份复制品从一个槽位
			 * 扇开到 N 个位置」量的（位移大，短了会把「飞」压成「闪」）；分裂在 v28 关掉以后，
			 * 跨层过渡变成「每根柱各自从基线长高」，只剩纵向位移，500 就拖沓了。
			 * 真机如果觉得还慢，只改这一个数。
			 */
			duration: 260
		},
		meta: { rowCount: table.rows.length, bandCount: total, collapsed: total !== table.rows.length },
		warnings
	}
}

/**
 * 数值的显示文本 —— 为什么放在协议层而不是壳里：壳只能套通用规则，
 * 而“这一列该留几位”是数据语义（率值留两位、千级整数加千分位、null 得写成 —）。
 * v21 浏览器实测到的是 `完成率: 96.1667%`（bands 里存的是 toFixed(4)），
 * 而轴上是 0%/25%/50% 的整数格 —— 同一列两套口径，看着就像 bug。
 * 注意它只用于显示，`value` 本身不动（柱高要精度，断言也钉的是 value）。
 */
export function fmtValue(v, unit) {
	if (v == null || !isFinite(v)) return '—'
	const a = Math.abs(v)
	// ≥ 1000 当整数级：取整加千分位；否则最多留 2 位小数（尾随 0 去掉）
	const s = a >= 1000
		? String(Math.round(a)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
		: String(Number(a.toFixed(2)))
	return (v < 0 ? '-' : '') + s + (unit || '')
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
	// 投影层自己也要能挡住残缺 spec。不能只指望上游给全 ——
	// 这个函数在 Vue 的 computed 里跑，抛异常等于整页白屏。
	const bands = (spec && spec.bands) || []
	const labels = bands.map((b) => b.label)
	const anim = (spec && spec.animation) || { enabled: false, duration: 0 }
	const ticks = (spec && spec.ticks) || { step: 1, top: 1 }
	const y = (spec && spec.y) || {}
	const unit = y.unit || ''
	/**
	 * ★ 父身份（v27）。拿不到也要给 'root' 而不是 undefined：
	 * echarts 的 getGroupId 在拿不到 groupId 时会静默退回 `data.getId(dataIndex)`，
	 * 而我们给 data item 用的键是自定义的 `itemId` 而不是 echarts 的 `id`，
	 * 那条 fallback 对我们只会给 undefined —— 于是配对完整没有依据，只剩按下标连线。
	 * 不报错、不崩，只是动画在说谎 —— 这才是 v21 那句「默认 morph 会说谎」的真正成因。
	 */
	const groupId = spec && typeof spec.groupId === 'string' && spec.groupId !== '' ? spec.groupId : 'root'
	return {
		animation: anim.enabled,
		animationDuration: anim.duration,
		// v28 删了这里的 `animationDelay: null`。它原本带着一句「逐柱延迟由壳用函数补」的注释，
		// 而 lab.vue 里 `grep animationDelay` 零命中 —— 注释承诺的事没人做，字段本身也不生效，
		// 是纯粹的死键占位。要挂逐柱延迟得先解决「App 端序列化会丢函数」这件事。
		animationDurationUpdate: anim.duration,
		// v21 到 v26 这里始终写着一句 `universalTransition: { enabled: false }`，
		// 而 chart.spec.js 有条断言钉它「下钻不默认开 morph」—— v27 查源码发现：**这个位置在 6.1.0 里没人读**。
		// 全仓只有一个读取点 `model/Series.js:447`，取的是 **series 级** option.universalTransition；
		// 其余三处（morphTransitionHelper:114 / universalTransition:420,436）全走 series.getModel(...)。
		// 所以那条断言钉的是个死键，给的是虚假的安全感。开关已搬到 series 上（真位置），见下面。
		// 刻意不再往根 option 写这个键：写了也不生效，还会让人以为它生效。
		// 刻意**不写** containLabel：它是 echarts 6 的 legacy 开关。
		// v21 浏览器实测（dist 里跑 echarts 6.1.0）控制台报：
		//   [ECharts] Specified grid.containLabel but no use(LegacyGridContainLabel); use grid.outerBounds instead.
		// 查 node_modules/echarts/lib/coord/cartesian/Grid.js#resize：写了 containLabel 会走
		// layOutGridByOuterBounds(..., 'axisLabel', ...) 这条降级支（只算轴标签、不算轴名）；
		// 不写时走默认 outerBoundsMode:'auto' + outerBoundsContain:'all'，本来就会把整张图的轴标签和轴名
		// 收进容器。所以这里的 left/right/top/bottom 只是初始边距，大数值轴标签仍不会被裁 ——
		// 而 v21 之前写 containLabel:true 是在**主动降级**外加一条警告。
		// ⚠ 降到 echarts 5.x 的目标仓库要改回 containLabel:true（v5 没有 outerBounds）。
		grid: { left: 12, right: 14, top: 30, bottom: 12 },
		xAxis: {
			type: 'category',
			data: labels,
			axisLabel: {
				// 跳不跳交给 echarts 自己算 + hideOverlap 兜底。以前写死的「>8 就隔一个」
				// 在 11 个城市时照样重叠，而且窄屏/宽屏该跳几个本来就不一样
				interval: 'auto',
				hideOverlap: true,
				rotate: labels.length > 6 ? 30 : 0,
				fontSize: 10
			}
		},
		yAxis: {
			type: 'value',
			min: spec && spec.axisMin != null ? spec.axisMin : 0,
			max: ticks.top,
			interval: ticks.step,
			// 字符串模板是 JSON-safe 的：v16 修了柱高放大 100 倍，但轴上仍显示「85.5」，
			// 与表格里的「85.5%」对不上 —— 量纲只修了一半等于没修。
			// 注意这里用条件展开而不是 `formatter: unit ? ... : undefined`：
			// undefined 会在序列化时整个键消失，而「往返不丢字段」是这条链上的强不变量，
			// 不能为了绕过断言把它放松（断言就是把这件事报出来的）。
			axisLabel: Object.assign({ fontSize: 10 }, unit ? { formatter: '{value}' + unit } : {})
		},
		// tooltip 的**结构**属于协议层（这里给 JSON-safe 那部分），壳只补 formatter。
		// 以前整块在视图层硬写，换个壳就得改页面代码。
		// confine：移动端 tooltip 超出容器会被裁，这条是必需的。
		tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, confine: true },
		series: [
			{
				type: 'bar',
				// 没有 name 时 tooltip 里的 seriesName 是 undefined，会直接印出「undefined: 300」
				name: y.name || '',
				// 柱宽跟着类目槽位走而不是卡死 28px（v27）。
				// 选 56% 是为了**跟 DOM 壳对齐**：那边 CSS 写的是 `left:22%; width:56%`，
				// 而 28px 在 682px / 8 根的容器里只占槽位的 33% —— 两个壳的柱子粗细不一样，
				// 这在 v26 的「两个壳必须说同一件事」里是个没人钉的缺口（见 chart.spec.js 十六组）。
				// v28 浏览器标定补上了另一半证据：实测柱宽 42px、槽位 76px，55%≈实吃 56%，
				// 而且百分比基准确实是槽位宽（`axisBand.js:120  out.w = pxSpan / len`，不是整条轴宽）。
				barWidth: '56%',
				/**
				 * ★ v28：分裂补间关掉（v27 接通，v28 关掉）。这不是参数没调好，是语义层二选一，
				 * 用户定了「要顺不要炫」。逐帧取证的三个硬数字（`scripts/anim-probe.js`，坐标轴从像素里
				 * 标定出基线 y=418、y 轴 x=62，不做任何假设）：
				 *   - 点击后第 37ms 墨量 12062 → **3738**，恰好一根整高柱：父层其余 7 根不是淡出，是当帧销毁；
				 *   - 峰值墨量 21102 = 静止的 **175%**；
				 *   - 中途「柱子团数」一直是 **1**（克隆体挤在 x 76..350 一坨），到 480ms 才拉开成 11 团。
				 * 源码解释：`universalTransition.js:397-417` 只要发生过 morph，就给新层里**所有没有 animator
				 * 的图形**补一个 `animateFrom({opacity:0})`（整层淡入）；而 replaceMerge 把没配对的旧柱
				 * 随旧组件一起销毁。于是观感是「闪一下没了 → 一根柱裂开 → 其余浮出」。
				 * 官网那个示例之所以顺：它是分组柱，**每根父柱都有自己的子柱**，不存在无处可去的柱；
				 * 我们顶层是 1 个 series 的 8 根聚合柱，点 1 根必然剩下 7 根没去处 —— 参数救不了。
				 * 翻回 true 之前必须先重跑 anim-probe 的三个判据，不要只翻这一个开关。
				 */
				universalTransition: { enabled: !!anim.enabled && MORPH_DIVIDE, divideShape: 'clone' },
				data: bands.map((b) => ({
					value: b.value,
					// itemId 是数据身份，也是壳层回传点击时的主键（见 pickBand）
					itemId: b.key,
					drillable: b.drillable,
					// 组身份（v27）：groupId = 我在哪个父实体下（整层同一个值），
					// childGroupId = 我裂开后是哪一层（只有可下钻的柱子非空）。
					// 两者都必须是字符串而不是 undefined：键消失 = 往返不丢字段这条不变量被破，
					// 而 echarts 那侧拿到 falsy 会静默退回按下标配对。
					groupId,
					childGroupId: typeof b.childGroupId === 'string' ? b.childGroupId : '',
					// 跟着 data item 而不是开自定义 option 字段：
					// data 上的未知字段会被 echarts 原样放进 params.data，这是官方支持的带法
					unit,
					// 显示文本也在数据里：tooltip 在壳里拼，拿不到聚合口径（见 fmtValue）
					text: fmtValue(b.value, unit),
					/**
					 * 可点性提示（v27 改）。这里曾经写的是 `hl: { opacity: 1 / 0.55 }`，而**全仓没有任何地方读它**
					 * —— 与上一轮那个根级 universalTransition 同一类错：断言钉着它、图上根没效果。
					 * 现在直接写 echarts 真读的 `itemStyle`，而且用**描边而不是透明度**：
					 * clone 分裂靠 `approxOpacity = 1-(1-α)^(1/N)` 还原叠加色，
					 * 父柱自带 α<1 会让 N 份复制品越叠越透，所以动画期间的透明度必须留给库自己算。
					 */
					itemStyle: b.drillable ? {} : { borderColor: '#b9c4d6', borderWidth: 1, borderType: 'dashed' }
				})),
				emphasis: { focus: 'none' }
			}
		]
	}
}

/**
 * spec → DOM 布局数据（**第二个壳**的投影，v26）。
 *
 * 为什么要写它：`learn-chart.md` 3.2 那句「选型可逆、退回 DOM 只需重写壳」自 v16 起就是**设计意图而不是证据**
 * —— 那个备用壳一行也没写过。用户 v25 定了「只做柱状图、折线不做」，DOM 壳的致命短板（`<view>` 画不了折线）
 * 就不存在了，所以这一版把它写成真代码，让「可逆」变成可对照、可断言的东西。
 *
 * 与 `toEChartsOption` 同构的三条约束：
 * 1. **不碰 DOM、不依赖 uni、不 import echarts** ⇒ 能在 Node 里断言；
 * 2. **输出 JSON-safe** ⇒ 逻辑层写的函数到这里必须没有（DOM 壳其实不需要函数，这条是防串味）；
 * 3. **自己兜住残缺 spec** ⇒ 它同样在 computed 里跑，抛异常等于整页白屏（见 v21 那条）。
 *
 * ★ 柱高不做任何新判断，只把 spec 里已算好的 `axisMin` / `ticks.top` / `bands[].value` 换算成百分比。
 *   所以它和 echarts 壳**必须给出同一个比例** —— 那条交叉断言（第十六组）才是这层设计的真正验收。
 *
 * @returns {{type:string, baselinePct:number, rotate:number, y:object, bars:Array, grid:Array, meta:*, warnings:Array}}
 */
export function toDomBars(spec) {
	const bands = (spec && spec.bands) || []
	const ticks = (spec && spec.ticks) || { step: 1, top: 1 }
	const y = (spec && spec.y) || {}
	const unit = y.unit || ''
	const axisMin = spec && spec.axisMin != null ? spec.axisMin : 0
	const top = ticks.top
	const span = top - axisMin
	/**
	 * ★ 退化闸。`span <= 0` 时除下去会得到 `Infinity`/`NaN`，而 **NaN 进 `style` 是静默错**：
	 * 浏览器直接无视那条声明，柱子全部塌成 0 高，不报错也不崩。DOM 壳比 echarts 壳更容易踩到这个，
	 * 因为 echarts 拿到 NaN 至少会在控制台叫一声。空 spec 与「全零列」都走这条路。
	 */
	const usable = bands.length > 0 && span > 0
	// 相对基线的百分比位置，统一 clamp 到 [0,100] —— 越界说明 spec 自己被改坏了
	const pct = (v) => Math.min(100, Math.max(0, ((v - axisMin) / span) * 100))
	const baselinePct = usable ? pct(0) : 0
	const bars = []
	if (usable) {
		for (const b of bands) {
			const v = b.value == null ? null : b.value
			// null 给一根 0 高柱但保留 label 与 key：点它要能被 pickBand 认出并如实报「取不到数值」，
			// 直接不渲染会让它从图上消失，而「消失」在移动端读起来像「这一项是 0」
			const p = v == null ? baselinePct : pct(v)
			bars.push({
				key: b.key,
				label: b.label,
				value: v,
				text: fmtValue(v, unit),
				drillable: b.drillable,
				// 正向柱从基线向上长，负向柱从基线向下长 —— 与 echarts 壳读同一份 axisMin/baseline
				bottom: v == null || v >= 0 ? baselinePct : p,
				heightPct: v == null ? 0 : Math.abs(p - baselinePct)
			})
		}
	}
	// 网格线：把刻度也交出来，两个壳才能对眼核对（同一 step/top/axisMin 必须给同一组位置）
	const grid = []
	if (usable && ticks.step > 0) {
		// 上限 200 道：正常 niceTicks 只给 4~10 道，这里是防外部传进来的 spec 把 step 改成极小值后卡死渲染层
		for (let v = axisMin, n = 0; v <= top + Math.abs(span) * 1e-9 && n < 200; v += ticks.step, n++) {
			grid.push({ pct: pct(v), label: fmtValue(v, unit) })
		}
	}
	return {
		type: 'dom-bar',
		baselinePct,
		// 与 toEChartsOption 的 `rotate: labels.length > 6 ? 30 : 0` **同一判据**，
		// 有交叉断言盯着 —— 两处不一致就会出现「echarts 里标签斜排不重叠、DOM 壳里糊成一片」
		rotate: bars.length > 6 ? 30 : 0,
		y: { name: y.name || '', unit },
		bars,
		grid,
		meta: (spec && spec.meta) || null,
		warnings: (spec && spec.warnings) || []
	}
}

/**
 * 允许逐柱过渡吗 —— 只有**同一批实体且同序**才允许。
 * ⚠ v27 把语义收窄回这一种：下面 morphState 多了一个 'divide' 态，
 * 但 'divide' 不是「逐柱」而是「一对多」，不能把它塞进这个函数里冒充同一个意思。
 * 所以这个函数仍是 `=== 'same'`，要连分裂一起算的调用方请用 morphState。
 */
export function canMorph(prev, next) {
	return morphState(prev, next) === 'same'
}

/**
 * 两批柱子的实体关系。v27 起是四态。
 * 以前只有 canMorph 一个布尔，导致「换 Y 列」这种**实体没变、只是排序变了**
 * 的情况被归进「实体集变了 → 只能整层推进」—— 那是错的叙述，实体集明明一模一样。
 * @returns {'same'|'reorder'|'divide'|'different'}
 */
export function morphState(prev, next) {
	if (!prev || !next || prev.type !== next.type) return 'different'
	const a = prev.bands || []
	const b = next.bands || []
	/**
	 * ★ 父子分裂（v27）。它必须放在长度比较**之前**：
	 * 下钻前后的柱数几乎必然不同（3 个大区 → 11 个城市），先比长度就永远走不到这一支，
	 * 然后这个态会退化成 'different' —— 而那恰好是分裂补间需要它被识别出来的唯一场景。
	 * 判据是两侧的组身份对得上：next 整层挂在 prev 某一根的 childGroupId 上。
	 */
	if (b.length > 0 && next.groupId != null && next.groupId !== '') {
		for (let i = 0; i < a.length; i++) {
			if (a[i].childGroupId && a[i].childGroupId === next.groupId) return 'divide'
		}
	}
	if (a.length !== b.length) return 'different'
	let ordered = true
	for (let i = 0; i < b.length; i++) if (a[i].key !== b[i].key) ordered = false
	if (ordered) return 'same'
	const set = new Set(a.map((x) => x.key))
	return b.every((x) => set.has(x.key)) ? 'reorder' : 'different'
}

/**
 * 把壳回传的点击载荷落到具体 band 上。
 * 为什么不能只信 dataIndex：从逻辑层改了 spec 到视图层重绘完成之间有一个窗口，
 * 期间用户点的还是旧图，回传的 dataIndex 却会被拿去查新 spec ——
 * 结果是「点杭州、进了宁波」这种不报错的数据错。
 * itemId 是数据身份：它在当前 bands 里找不到，说明图还停在上一层，
 * 此时按 i 取会取到另一个实体，所以宁可返回 null 让调用方明确拒接。
 */
export function pickBand(bands, payload) {
	if (!Array.isArray(bands)) return null
	// 注意用 == null 而不是先判 typeof：`typeof null === 'object'`，
	// 先走 typeof 会把 null 当对象直接交给下面的 p.key —— 断言集就是这么抓出它的
	const p = payload == null ? {} : typeof payload === 'object' ? payload : { i: payload }
	if (p.key != null && p.key !== '') {
		return bands.find((b) => b && b.key === p.key) || null
	}
	return typeof p.i === 'number' ? bands[p.i] || null : null
}

/** 下钻后两层的实体重叠度（0~1）。壳用它决定要不要画「分裂」引导线 */
export function overlapRatio(prev, next) {
	if (!prev || !next || !prev.bands.length || !next.bands.length) return 0
	const set = new Set(next.bands.map((b) => normLabel(b.key)))
	const hit = prev.bands.filter((b) => set.has(normLabel(b.key))).length
	return hit / prev.bands.length
}
