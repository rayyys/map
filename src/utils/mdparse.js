/**
 * Markdown 解析（T4.1 手写 tokenizer）
 *
 * 为什么不用 markdown-it：那是 T4.2 的对照实现。这里手写有三个理由：
 * 1. 理解「文本 → 结构」到底要判多少次分支，才知道库替你做了什么
 * 2. 零依赖，三端 + 将来移植网页都能直接拿过去
 * 3. 我们只需要 heading / table / text 三种节点，写全量解析器是浪费
 *
 * 硬约束（违反就同时毁掉跨端与网页移植）：
 * - **全程零 DOM**：App 端逻辑层是 jscore 没有 document，小程序也没有
 * - 纯函数：输入字符串，输出普通对象，不发请求、不碰 uni.*
 *
 * 输出结构：
 * parse(md) → {
 *   blocks:   [{type:'heading'|'table'|'text', ...}]   按原文顺序，渲染用
 *   sections: [{title, level, tables:[...], texts:[...]}]  下钻用
 *   warnings: [string]                                  流式与畸形输入的取证
 * }
 */

const FENCE_RE = /^\s*(```|~~~)/
const HEADING_RE = /^(#{1,6})\s+(.*)$/
const LEAD_PIPE_RE = /^\s*\|/

/**
 * 切一行表格成单元格，正确处理 `\|` 转义
 *
 * GFM 允许单元格里出现字面竖线，写法是 `\|`。如果直接 \`split('|')\`，
 * 「含 \| 转义 \| 的备注」会被切成 3 格，整行列数错位 —— 这是真实数据里常见的坑
 * （备注列、地址列最容易含竖线）。
 */
export function splitRow(line) {
	let s = String(line).trim()
	if (s.startsWith('|')) s = s.slice(1)
	// 结尾竖线：注意不能是转义来的 \|
	if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
	const cells = []
	let cur = ''
	for (let i = 0; i < s.length; i++) {
		const c = s[i]
		if (c === '\\' && s[i + 1] === '|') {
			cur += '|'
			i++ // 吃掉被转义的那个 |
			continue
		}
		if (c === '|') {
			cells.push(cur.trim())
			cur = ''
			continue
		}
		cur += c
	}
	cells.push(cur.trim())
	return cells
}

/** 是否是表格分隔行（第二行）：每格都必须长成 :---: 的样子 */
export function isDivider(line) {
	if (!/^[|\s:-]+$/.test(String(line))) return false
	const cells = splitRow(line)
	// 至少一格，且每格都是「可选冒号 + 若干连字符 + 可选冒号」
	return cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c))
}

/** 从分隔行提取对齐方式，渲染时用（三端都只影响 text-align） */
export function parseAligns(dividerLine) {
	return splitRow(dividerLine).map((c) =>
		c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left'
	)
}

/**
 * 单元格转数值
 *
 * ⚠ **判据是锚定的：脱掉千分位与 % 后，整格必须就是一个数字**，而不是“里面含有数字”。
 * 上一版用 `s.match(/-?\d+(\.\d+)?/)` 做子串搜索，于是真实报表里会错：
 *   'W38'   → 38      （周次列被当成可求和的数值列）
 *   '1号仓' → 1       （站点名被当成数量）
 *   '2小时' → 2
 * 这类列一旦进入 `sum` 分支，聚合结果会**静默错**（不报错、不崩、数字看着正常）。
 * 代价是 '¥28.6' 也会判 null —— 可接受，因为只要该列六成以上是纯数字仍会被识别。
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
 * 推断每一列的聚合方式（T5.4 的 agg 标签）
 *
 * 优先级（v12 因大文档实测而改）：**先过文本列名黑名单，再看值形态，最后才看列名关键词**。
 *
 * 原设计是“值形态 > 列名”，理由是「完成率」这种名字猜不完而带 % 的值不会骗人 ——
 * 这层道理仍然成立。但把 mock 撑到真实体量后出现了原设计没预料的列形态：
 * 「周次」（值 W38…W50）、「站点名」（值 1号仓…）。子串式数字匹配会把它们当成数值列，
 * 于是 agg=sum —— **这是静默错，不报错不崩**。根因在 toNumber 的匹配太宽（已改为锚定），
 * 但锚定之后仍有「日期」列值就是纯数字 20260101 的情况，那也不能求和，
 * 所以名称黑名单保留为**第一道闸**，优先级高于值形态。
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
			/**
			 * ⚠ `agg: 'ratio'` 只声明一件事：**这列不可求和，要取均值**。
			 * 它推不出「这列是百分数」—— 两个来源（值全带 % / 列名关键词）里只有前者能保证。
			 * 下游若把 ratio 等价成 ×100 并标 %，就会把「客单价 62.7 元」画成 6,270%（v24 实际踩过，
			 * 记在 chart.js 与 docs/learn-chart.md 第十一节第 14 条）。要分辨就读每格的 `toNumber().ratio` 位。
			 */
			if (ratio > 0 && ratio === numeric) agg = 'ratio'
			else if (/(率|占比|人均|均值|单价|客单|密度|时长)/.test(name)) agg = 'ratio'
			else if (/(均|平均)/.test(name)) agg = 'avg'
			else agg = 'sum'
		}
		return { name, type: isNum && !isTextField ? 'number' : 'label', agg }
	})
}

/**
 * 主解析入口
 * @param {string} md 原始 Markdown 文本（可以是流式拼接中的**不完整**文本）
 */
export function parse(md) {
	const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n')
	const blocks = []
	const sections = []
	const warnings = []

	// 当前所属 section；文件开头没有标题时给一个匿名容器，避免首张表无处可挂
	let cur = { title: null, level: 0, tables: [], texts: [] }

	let fenceOpen = -1
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i]

		// ---- 代码围栏：表格里不该出现，但流式场景必须防（见下面收尾） ----
		if (FENCE_RE.test(line)) {
			if (fenceOpen === -1) {
				fenceOpen = i
				continue
			}
			fenceOpen = -1
			continue
		}
		// 围栏内的内容整段跳过 —— 这就是「未闭合代码块会把后文全吞进 code」的机理
		if (fenceOpen !== -1) continue

		// ---- 标题：开一个新 section，层级由 # 的个数决定 ----
		const h = line.match(HEADING_RE)
		if (h) {
			cur = { title: h[2].trim(), level: h[1].length, tables: [], texts: [] }
			sections.push(cur)
			blocks.push({ type: 'heading', level: cur.level, text: cur.title, line: i + 1 })
			continue
		}

		// ---- 表格：连续的 | 开头行，且第二行必须是分隔行 ----
		if (LEAD_PIPE_RE.test(line)) {
			const buf = []
			let j = i
			while (j < lines.length && LEAD_PIPE_RE.test(lines[j])) {
				buf.push(lines[j])
				j++
			}
			// 少于 2 行 或 第二行不是分隔行 → 不是表格（含竖线的普通句子会走到这里）
			if (buf.length >= 2 && isDivider(buf[1])) {
				const columns = splitRow(buf[0])
				const table = {
					columns,
					// 分隔行的格子数与表头不符时（后端手写 md 很常见），按表头长度补齐，
					// 缺的一律 left。不在渲染层做这个兜底 —— 否则每个消费方都要重复写一遍。
					aligns: (() => {
						const a = parseAligns(buf[1])
						while (a.length < columns.length) a.push('left')
						return a.slice(0, columns.length)
					})(),
					rows: buf.slice(2).map(splitRow),
					line: i + 1
				}
				table.agg = inferAgg(table)
				// 行数列数不齐是常见的脏数据（后端截断、换行没转义），记警告不抛异常
				const ragged = table.rows.filter((r) => r.length !== table.columns.length)
				if (ragged.length) {
					warnings.push(
						`第 ${table.line} 行表格有 ${ragged.length} 行列数与表头不符（${table.columns.length} 列）`
					)
				}
				cur.tables.push(table)
				blocks.push({ type: 'table', table, line: i + 1 })
				i = j - 1
				continue
			}
		}

		// ---- 其余非空行进文本 ----
		if (line.trim()) {
			cur.texts.push(line.trim())
			blocks.push({ type: 'text', text: line.trim(), line: i + 1 })
		}
	}

	// 流式必炸 case：本轮 chunk 里 ``` 只开没闭，若不做处理，后续所有内容
	// 都会被当成代码吞掉，表现为「表格越写越少」。这里记警告，供上层决定显示骨架屏。
	if (fenceOpen !== -1) {
		warnings.push(
			`第 ${fenceOpen + 1} 行的代码围栏未闭合，其后 ${lines.length - fenceOpen - 1} 行已按代码跳过（流式未到达？）`
		)
	}

	return { blocks, sections, warnings }
}
