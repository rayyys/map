/**
 * useMarkdownParser.js — Markdown 解析 Composable（试验台 lab2 第 2 步交付）
 *
 * 要解决的问题：后端给的是一段**含多张表格的 Markdown 字符串**，前端要把它变成
 * 下钻图能直接吃的扁平数组 `[{ name, value, parent }]`。全程在逻辑层完成，零 DOM。
 *
 * 为什么用 marked（dh-marked）而不是继续用 src/utils/mdparse.js 那套手写 tokenizer：
 * - mdparse 是 T4.1 的学习件，它证明了「只要 heading/table/text 三种节点，手写 200 行够了」；
 *   但真实报表里列表 / 引用 / 内联标记 / HTML 混排的坑远不止那三种节点，交给库更稳。
 * - marked 的**自定义渲染器（Custom Renderer）**正好是这件事的正规解法：
 *   `renderer.table(token)` 会在每张表被渲染成 HTML 之前把整个 table token 交给我们 ——
 *   拦截 → 转二维数组 → 返回空串，一份文档只跑一遍词法，不需要二次扫描。
 * - DCloud 插件市场的 **dh-marked** 就是 marked 17.0.2 的 uniapp 兼容版，API 同名同签名。
 *   本仓库走 npm 装官方 `marked@17.0.2`（版本对齐是关键，见下面「版本为什么钉 17」），
 *   换成 dh-marked 只改一行 import，其余代码一个字不用动。
 *
 * ⚠ 三条不能破的约束（破了就同时毁掉跨端与网页移植）：
 * 1. **零 DOM**：只用 marked 的纯 JS 词法/渲染链，不碰它的 `walkTokens` 之外的 DOM 出口。
 *    App 逻辑层是 jscore，没有 document；小程序也没有。
 * 2. **输出普通对象**（可 JSON 往返）：App 端把行数据交给视图层要序列化，所以不返回
 *    函数 / Map / undefined 字段。
 * 3. 数值清洗与列语义**在本文件内自带一份**（见下面「本地数值清洗」一节），不 import
 *    src/utils/mdparse.js —— lab2 与 lab 页要求运行时零耦合。
 *    代价是两份实现会分叉，所以那句「两处各写一遍迟早分叉」没有撤销，只是换了保证方式：
 *    scripts/check-port.mjs 里有一组跨侧等价断言，同一批样本分别喂两边实现，输出必须逐个相等。
 *    率值静默错 100 倍那条坑（docs/learn-chart.md 第十一节第 14 条）正是分叉不核对的代价。
 *
 * 版本为什么钉 17：marked 从 v12 起把 renderer 签名从 `table(header, body)`（拼好的 HTML 串）
 * 改成了 `table(token)`（结构化 token）。钉 17 才有「拦截 table 类型的 token」这件事，
 * 也和 dh-marked 1.0.0 的底座（Marked.js 17.0.2）一致 —— 装成 18 是本实验最不该踩的兼容坑。
 */

// dh-marked 版写法（装了 uni_modules/dh-marked 之后只改这一行）：
//   import { Marked } from '@/uni_modules/dh-marked'
import { computed } from 'vue'
import { Marked } from 'marked'
// 刻意不 import ../utils/mdparse.js：lab2 侧要能整包搬走、改这里不会碰坏 lab 页。
// 需要 mdparse 那两个判据的，在下面自己实现一遍。

/** 「上级/父级」列的列名候选：后端肯给显式层级字段时（对齐口径三选一里的最优解）走这条 */
const PARENT_COL_RE = /^(上级|父级|父节点|所属|归属|parent)$/i

/** 默认 Y 列的语义优先级：先找名字最像「量」的列，再退回类型推断 */
const VALUE_COL_RE = /(销售额|营收|金额|订单数|完成数|销量|数量|访问量|指标值)/

/* ---------------- 本地数值清洗（src/utils/mdparse.js 的刻意副本）----------------
 *
 * 为什么复制而不共享：用户定的边界是「lab 和 lab2 不要参合」，运行时依赖也算参合。
 * 复制的真正风险是静默分叉，所以这里不是「复制完就完事」——
 * scripts/check-port.mjs 有一组**跨侧等价断言**：同一批样本分别喂
 * mdparse.toNumber/inferAgg 与下面这两份，逐个输出必须相等，否则那条守卫变红。
 * 同步的保证从「共用一个文件」换成「有一条会红的断言」，这是本节能成立的前提。
 * 导出这两个函数也是为它服务：不导出，等价断言就只能靠间接行为去猜。
 */

/**
 * 单元格 → 数值。
 *
 * 三条判据都是测出来的而不是推的：
 * 1. 千分位先剥掉再匹配，否则 '1,240' 会被正则拦下、当成非数值列；
 * 2. 匹配必须**锚定**（`^…$`）。非锚定会从 'W38'、'1号仓' 里抠出数字判成数值列，
 *    于是该列进 sum 分支 —— **不报错、不崩，只是聚合结果在说谎**（大文档实测踩中的）；
 * 3. '-' / '—' / 'N/A' / 空串一律返回 null，由调用方决定是缺数还是 0。
 *
 * ⚠ 带 % 的格子返回的是**统一小数**（'96.2%' → 0.962）并附 ratio 位，
 *   乘不乘 100 由 ratio 决定，不由列名决定。
 *
 * @returns {{value:number, ratio:boolean}|null}
 */
export function toNumber(cell) {
	if (cell === null || cell === undefined) return null
	const s = String(cell).trim().replace(/,/g, '')
	if (!s || s === '-' || s === '—' || s === 'N/A') return null
	const isRatio = s.endsWith('%')
	const body = isRatio ? s.slice(0, -1).trim() : s
	// 锚定匹配：允许正负号、小数、小数末尾的 0，不允许任何额外字符
	if (!/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(body)) return null
	const v = Number(body)
	if (!Number.isFinite(v)) return null
	return { value: isRatio ? v / 100 : v, ratio: isRatio }
}

/**
 * 推断每一列的聚合方式。
 *
 * 优先级：**先过文本列名黑名单，再看值形态，最后才看列名关键词**。
 * 锚定之后仍会出现「日期列的值就是纯数字 20260101」这种形态，那也不能求和，
 * 所以名称黑名单保留为第一道闸，优先级高于值形态。
 *
 * ⚠ `agg: 'ratio'` 只声明一件事：**这列不可求和，要取均值**。
 *    它推不出「这列是百分数」—— 两个来源（值全带 % / 列名关键词）里只有前者能保证。
 *    把它等价成 ×100 并标 %，就会把「客单价 62.7 元」画成 6,270%（v24 实际踩过）。
 *    要分辨就读每格 toNumber() 的 ratio 位，本文件的 cellNum 就是这么做的。
 *
 * @returns {Array<{name:string, type:'number'|'label', agg:'sum'|'avg'|'ratio'|'label'}>}
 */
export function inferAgg(table) {
	return table.columns.map((name, ci) => {
		let numeric = 0
		let ratio = 0
		for (const row of table.rows) {
			const c = toNumber(row[ci])
			if (!c) continue
			numeric++
			if (c.ratio) ratio++
		}
		// 允许个别行是空值或「-」，六成以上是数字就算数值列
		const isNum = table.rows.length > 0 && numeric >= Math.ceil(table.rows.length * 0.6)
		// 文本性列名直接否决数值判定。toNumber 已锚定，W38/1号仓 不会再误入数值列，
		// 但「编号」「日期」这类列可能真的全是纯数字（20260101），那也不能求和，
		// 所以名称黑名单作为第二道闸，**优先级高于值形态**。
		const isTextField = /(备注|说明|注释|编号|编码|ID|号码|日期|时间|周次|批次|地址|联系人)/i.test(name)
		let agg = 'label'
		if (isNum && !isTextField) {
			if (ratio > 0 && ratio === numeric) agg = 'ratio'
			else if (/(率|占比|人均|均值|单价|客单|密度|时长)/.test(name)) agg = 'ratio'
			else if (/(均|平均)/.test(name)) agg = 'avg'
			else agg = 'sum'
		}
		return { name, type: isNum && !isTextField ? 'number' : 'label', agg }
	})
}

/** 剥掉行内标记只留文本：**华东** → 华东，`上海` → 上海，[杭州](url) → 杭州 */
function plainText(s) {
	return String(s == null ? '' : s)
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/[*_`~]/g, '')
		.replace(/&amp;/g, '&')
		.replace(/\s+/g, ' ')
		.trim()
}

/**
 * 数一行源文本里有几个格子（只用于诊断，不参与取值）。
 *
 * 为什么需要它 —— 一条实测才能拿到的事实：**marked 会把短行自动补空**，
 * 三列表头遇上 `| 4 | 5 |` 交回来的仍是 3 个单元格（末格 text 为空串）。
 * 于是 `rows[i].length !== columns.length` 这个本来最自然的「列数不齐」判据**恒为假**，
 * 断言跑出来就是一条静默漏报（本文件初版就是这么漏的，靠断言抓住）。
 * 这里只数竖线、不拆值 —— 把「自己写切分」那套坑重新请回来是不值的，
 * 取值仍以 marked 的 token 为唯一真相源。
 */
function countCells(rawLine) {
	let s = String(rawLine == null ? '' : rawLine).trim()
	if (!s) return 0
	// 转义竖线 \| 是内容不是分隔符，先换成占位符再数
	s = s.replace(/\\\|/g, '\u0001')
	if (s.charAt(0) === '|') s = s.slice(1)
	if (s.charAt(s.length - 1) === '|') s = s.slice(0, -1)
	return s.split('|').length
}

/**
 * 单元格 → 数值。踩过的点：
 * 1. 千分位 / % / — / N/A / 空 / W38 这种伪数字，上面的 toNumber 已经都测过形态；
 * 2. ⚠ 它返回的是**统一小数**（'96.2%' → 0.962），所以这里额外记一个 `pct` 位：
 *    「要不要 ×100、要不要标 %」只由**格子里有没有 %** 决定，不由列名决定 ——
 *    列名判出来的 ratio 只能说「这列不可求和」，把它等价成百分数就会把「客单价 62.7 元」画成 6,270%。
 *
 * @returns {{value:number, pct:boolean}|null}
 */
function cellNum(cell) {
	const c = toNumber(cell)
	if (!c) return null
	return { value: c.value, pct: !!c.ratio }
}

/**
 * 核心解析：Markdown 字符串 → { tables, html, warnings, stats }
 *
 * 走「自定义渲染器拦截 table token」这条正统路（用户第 2 步的要求），
 * 而不是先 `marked.lexer()` 再自己遍历 —— 因为渲染器拦到的是**文档顺序**的 token，
 * 顺手就能把「这张表挂在哪个小标题下」记下来，不必再维护一份索引。
 *
 * @param {string} md Markdown 全文
 * @returns {{tables:Array, html:string, warnings:string[], stats:object}}
 */
export function parseMarkdownTables(md) {
	const warnings = []
	const tables = []
	const text = String(md == null ? '' : md)

	/** 标题栈：栈顶就是「当前这张表属于谁」，也是面包屑的文档侧来源 */
	const stack = []
	let section = ''

	const marked = new Marked({ gfm: true, breaks: false, pedantic: false })

	// ---- 自定义渲染器：只拦 heading / table，其余全交回 marked 默认实现 ----
	marked.use({
		renderer: {
			/** 标题即层级。维护一个按 depth 收缩的栈，所以 `## 全国` → `### 华东` 会形成父子链 */
			heading(token) {
				const level = Number(token.depth) || 1
				const title = plainText(token.text)
				while (stack.length && stack[stack.length - 1].level >= level) stack.pop()
				stack.push({ level, title })
				section = title
				// HTML 那一份照常输出，页面想预览原文时还能用 html 字段
				return `<h${level}>${this.parser.parseInline(token.tokens || [])}</h${level}>\n`
			},
			/**
			 * 拦截 table token —— 本实验的核心一步。
			 * marked 12+ 的签名是 `table(token)`：header/rows 还是**带子 token 的单元格对象**，
			 * 不是拼好的 HTML 串，所以取文本必须自己走 `.text`（转义竖线已由 marked 还原）。
			 */
			table(token) {
				const columns = (token.header || []).map((c) => plainText(c && c.text))
				// 表头有空格子（后端多写一个 | 很常见）会让 metrics 的键变成 ''，先补一个可诊断的名字
				columns.forEach((c, i) => {
					if (!c) columns[i] = `列${i + 1}`
				})
				const aligns = (token.align || []).map((a) => (a === 'center' ? 'center' : a === 'right' ? 'right' : 'left'))
				const rows = (token.rows || []).map((r) => (r || []).map((c) => plainText(c && c.text)))
				/**
				 * 列数不齐：不能拿 rows 比长度（marked 已补空，见 countCells 的注释），
				 * 只能回 token.raw 数源行的竖线。缺格按空处理而不丢行 —— 这是脏数据不是错误，但必须留痕。
				 */
				const srcLines = String(token.raw || '').split(/\r?\n/).filter((l) => l.trim())
				const ragged = srcLines.slice(2).filter((l) => countCells(l) !== columns.length).length
				if (ragged) warnings.push(`「${section || '未归标题'}」表有 ${ragged} 行列数与表头不符（${columns.length} 列），缺格按空处理`)

				tables.push({
					section,
					path: stack.map((h) => h.title).filter(Boolean),
					level: stack.length ? stack[stack.length - 1].level : 0,
					columns,
					rows,
					aligns
				})
				// 返回空串 = 这张表不进 HTML：rich-text 里的表既点不动也要横向滚，不值得生成
				return ''
			}
		}
	})

	// parse() 同步跑完 lexer + renderer，tables 在这一步里已经被填满
	let html = ''
	try {
		html = marked.parse(text)
	} catch (e) {
		// 畸形到解析不动的文档不能拖垮整页：记警告，返回已经收到的表
		warnings.push(`marked 解析抛出异常：${e.message}`)
	}

	/**
	 * 列语义（可不可求和、是数值还是文本）走本文件自己的 inferAgg。
	 * 它与 lab 页那份是两份独立实现，但**判据必须等价** —— 否则「同一份 md 在两个页面
	 * 算出两种口径」这种错根本没有办法发现。等价性由 check:port 的跨侧断言盯着。
	 * ⚠ inferAgg 要的是 {columns, rows}，这里已经在 table 对象里了。
	 */
	for (const t of tables) t.agg = inferAgg({ columns: t.columns, rows: t.rows })

	// 文档侧的层级数 = 不重名的小标题数（附录那种没表的也算，它是取证信息不是数据）
	const sectionSet = new Set()
	for (const t of tables) sectionSet.add(t.section)

	return {
		tables,
		html,
		warnings,
		stats: {
			tables: tables.length,
			rows: tables.reduce((a, t) => a + t.rows.length, 0),
			sections: sectionSet.size,
			chars: text.length
		}
	}
}

/**
 * 选 Y 列：opts.valueCol > 列名语义命中 > 第一个可求和数值列 > 第一个率值列。
 * 返回 -1 表示这张表真画不了柱（比如纯文本的附录表），由调用方降级成表格显示，
 * 而不是硬画一根 0 高柱骗人。
 */
export function pickValueCol(table, valueCol) {
	if (valueCol) {
		const i = table.columns.indexOf(valueCol)
		if (i >= 0) return i
	}
	// 第 0 列是名字、parent 列是标识，都不能当度量
	const isNumCol = (ci) => ci > 0 && table.agg[ci] && table.agg[ci].type === 'number' && !PARENT_COL_RE.test(table.columns[ci])
	let hit = -1
	table.columns.forEach((name, ci) => {
		if (hit < 0 && isNumCol(ci) && VALUE_COL_RE.test(name)) hit = ci
	})
	if (hit >= 0) return hit
	const sum = table.agg.findIndex((a, ci) => isNumCol(ci) && a.agg === 'sum')
	if (sum >= 0) return sum
	return table.agg.findIndex((a, ci) => isNumCol(ci) && a.agg === 'ratio')
}

/**
 * 表格数组 → 扁平 JSON 数组 `[{ name, value, parent, ... }]`（用户第 2 步要的产出）
 *
 * 两种父级来源，按可靠性排序（这是本实验与 lab 页 ④ 的最大差异）：
 * 1. 表里有「上级 / parent」列 → 直接读，**确定**，后端只需加一列；
 * 2. 没有就取该表所属小标题当 parent → 靠「表格挂在父实体标题下」这个文档约定，**推断**。
 * 匹配阶段（useDrillDown）再叠一层归一化兜底，处理「深圳市」vs「深圳」。
 *
 * @param {Array} tables parseMarkdownTables().tables
 * @param {object} [opt] { valueCol?:string, rootName?:string }
 * @returns {{rows:Array, warnings:string[]}}
 */
export function toFlatRows(tables, opt = {}) {
	const warnings = []
	const rows = []
	const seen = new Set() // 同一 parent 下的重名检测：重名会让两兄弟长成同一根柱（静默错）

	for (const t of tables || []) {
		if (!t.rows || !t.rows.length) continue
		let pi = -1
		t.columns.forEach((c, ci) => {
			if (pi < 0 && PARENT_COL_RE.test(c)) pi = ci
		})
		const yi = pickValueCol(t, opt.valueCol)
		const yName = yi >= 0 ? t.columns[yi] : ''
		if (yi < 0) warnings.push(`「${t.section || '未归标题'}」表没有可画的数值列，只进表格不进图`)

		for (let ri = 0; ri < t.rows.length; ri++) {
			const row = t.rows[ri]
			const name = String(row[0] == null ? '' : row[0]).trim()
			if (!name) {
				warnings.push(`「${t.section || '未归标题'}」表第 ${ri + 1} 行首列为空，已跳过`)
				continue
			}
			// parent 的三级兜底：显式列 > 所在小标题 > 调用方给的根名
			const parent =
				(pi >= 0 ? String(row[pi] == null ? '' : row[pi]).trim() : '') || t.section || opt.rootName || ''
			const dupKey = `${parent}\u0000${name}`
			if (seen.has(dupKey)) {
				warnings.push(`「${parent || '根'}」下有两个「${name}」，后者未合入 —— 图会少一根柱，请核对文档`)
				continue
			}
			seen.add(dupKey)

			const num = yi >= 0 ? cellNum(row[yi]) : null
			// 其余数值列一次带上：页面「换 Y 列」与明细表都读这份，不再回头二次解析
			const metrics = {}
			const pctFlags = {}
			t.columns.forEach((c, ci) => {
				if (ci === 0 || ci === pi) return
				const n = cellNum(row[ci])
				metrics[c] = n ? n.value : null
				pctFlags[c] = !!(n && n.pct)
			})
			if (yi >= 0 && num === null) {
				// 取不到数**保留这一行**，value 给 null：丢行会让「柱子少了」变成静默错，
				// 而留一个 null 位置，投影层会把它排到末尾并如实报「本层 N 个实体取不到数值」
				warnings.push(`「${name}」的「${yName}」取不到数值（原值「${row[yi] || '空'}」），已按空值处理`)
			}

			rows.push({
				name,
				parent,
				// 文档侧层级（标题栈长度），与树深度不是一回事 —— 树深度由 useDrillDown 算
				level: t.path.length,
				path: t.path.slice(),
				section: t.section,
				valueCol: yName,
				value: num ? num.value : null,
				pct: num ? num.pct : false,
				agg: yi >= 0 ? t.agg[yi].agg : 'label',
				metrics,
				pctFlags,
				// 溯源：这一行来自哪个小标题下的第几行，明细表回显与取证用
				src: { section: t.section, row: ri, columns: t.columns, cells: row }
			})
		}
	}

	return { rows, warnings }
}

/**
 * Composable：把上面两个纯函数包成响应式。
 *
 * 用法（三种入参都收，页面里怎么顺手怎么传）：
 *   const md = ref('# 全国\n\n| 大区 | 订单数 |…')
 *   const { rows, tables, warnings, stats } = useMarkdownParser(md)
 *   const { rows } = useMarkdownParser(() => someStore.doc)
 *   const { rows } = useMarkdownParser(DRILL_TREE_MD, { valueCol: '完成数' })
 *
 * @param {string|Function|{value:string}} source Markdown 文本 / getter / ref
 * @param {object|Function|{value:object}} [options] { valueCol, rootName }
 */
export function useMarkdownParser(source, options) {
	const srcRef = typeof source === 'function' ? source : () => (isRefLike(source) ? source.value : source)
	const optRef = typeof options === 'function' ? options : () => (isRefLike(options) ? options.value : options || {})

	// 用 computed 而不是 watchEffect：解析是纯函数，缓存与依赖追踪交给 Vue，不自己写脏标记。
	// 实测 190KB 文档全量重解析 5–12ms（见 docs/learn-chart.md 的体量结论），流式场景够用。
	const parsed = computed(() => {
		const t0 = Date.now()
		const md = srcRef()
		const { tables, html, warnings, stats } = parseMarkdownTables(md)
		const opt = optRef() || {}
		const flat = toFlatRows(tables, opt)
		return {
			tables,
			html,
			stats,
			rows: flat.rows,
			warnings: warnings.concat(flat.warnings),
			parseMs: Date.now() - t0
		}
	})

	return {
		parsed,
		tables: computed(() => parsed.value.tables),
		rows: computed(() => parsed.value.rows),
		warnings: computed(() => parsed.value.warnings),
		stats: computed(() => parsed.value.stats),
		html: computed(() => parsed.value.html),
		parseMs: computed(() => parsed.value.parseMs)
	}
}

/** 判 ref 而不 import vue 的 isRef —— 让这个文件能在 Node 里被断言直接 import */
function isRefLike(v) {
	return !!v && typeof v === 'object' && '__v_isRef' in v
}

/** 名字去重（本层有几个实体）。与 drill.distinctEntities 同义，但吃的是扁平行 */
export function distinctNames(rows) {
	return [...new Set((rows || []).map((r) => r.name).filter(Boolean))]
}
