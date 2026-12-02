/**
 * useDrillDown.js — 下钻状态管理 Composable（试验台 lab2 第 3 步交付）
 *
 * 输入：useMarkdownParser 产出的**扁平数组** `[{ name, value, parent }]`
 * 输出：一个响应式的下钻会话（路径栈 + 当前层级数据 + 进/退接口）。
 *
 * 与 src/utils/drill.js 的关系（两条并行的下钻模型，别混）：
 * - drill.js：**靠小标题表达归属**。子层 = 与行首列同名的 section，索引是「标题 → section」。
 * - 本文件：**靠 parent 字段表达归属**。索引是「parent → 子行数组」，一次建表，O(1) 取子级。
 * 后者更接近正式项目该有的形态（前提是后端肯给 parent 列），前者只在文档已经写好层级标题时可用。
 * 归一化用的 `normLabel` 本文件自带一份（不 import drill.js），层级模型本身仍是两套。
 * 之所以「表里写深圳市、标题是深圳」这种两边行为还能一致，靠的不是共用文件而是
 * check:port 里那组跨侧等价断言 —— 副本分叉会红，不会静默。
 *
 * ⚠ 三条判据都写在纯函数里而不是组件里，因为它们错了**不报错、不崩，只是数据在说谎**：
 * 1. 根节点判据 = 「当过别人爹、自己不是任何人的儿子」。文档开头那个不带表的封面标题
 *    不会成为根，而「附录」这种谁也点不到的表会被识别成**第二棵树**并报错，而不是抢当根。
 * 2. 父子匹配先精确后归一化，命中方式要写进 `matchedBy` 让 UI 说清「这次是猜上的」。
 * 3. 率值列（格子带 %）传给 ECharts 前必须 ×100，否则柱高 0.96 配标签「0.96%」+ 静默错 100 倍
 *    —— 这条坑在 docs/learn-chart.md 第十一节第 14 条，判据见 resolveScale。
 *
 * 零 DOM、零 uni.*，可被 Node 直接 import 跑断言（npm run check:lab2）。
 */

import { computed, ref } from 'vue'
// 刻意不 import ../utils/drill.js 与 ../utils/chart.js：lab2 侧要完全自包含。
// 那边真正用得到的层级模型（drill.createDrill、chart 的 spec 投影）本来也没引，
// 借的只有下面三个十几行的纯函数，现在各自实现一份。

/* ---------------- 本地实现（src/utils/drill.js、chart.js 的刻意副本）----------------
 * ⚠ 「复制就会分叉」这条风险没有消失，只是换了保证方式：
 * scripts/check-port.mjs 对 normLabel / fmtValue / pickBand 各有一组等价断言，
 * 同一批样本分别喂两边实现，输出不等就红。改任何一边后请跑 `npm run check:port`。
 */

/**
 * 行标签 / 小标题归一化 —— 父子精确匹配不中时的兜底键。
 *
 * 为什么必须有它：表格行写「深圳市」而子层标题写「深圳」，或者反过来；
 * 也可能带空格、全角括号。所以必须有归一化，也必须让 UI 说清「这次是靠归一化对上的」——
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
 * 数值的显示文本 —— 为什么写在数据层而不是组件里：组件只能套通用规则，
 * 而「这一列该留几位」是数据语义（率值留两位、千级整数加千分位、null 得写成 —）。
 * 同一列在轴上、柱顶标签上、明细表里必须是同一套口径，否则看着就是 bug。
 * 注意它只用于显示，`value` 本身不动（柱高要精度，断言钉的也是 value）。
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

/** 值相同的排稳定序时用原名，避免同一层每次重排（Vue 的 key 会跟着抖） */
function byValueDesc(a, b) {
	const x = a.value == null ? NaN : Number(a.value)
	const y = b.value == null ? NaN : Number(b.value)
	// null 一律沉底而不是抛异常：NaN 参与减法会得到 NaN，排序结果不可预期
	if (Number.isNaN(x) && Number.isNaN(y)) return a.name < b.name ? -1 : 1
	if (Number.isNaN(x)) return 1
	if (Number.isNaN(y)) return -1
	return y - x
}

/**
 * 扁平数组 → 索引树（纯函数）。
 *
 * @param {Array<{name:string,parent:string}>} rows
 * @returns {{exact:Map, norm:Map, names:Set, roots:Array, rootName:string, collisions:string[], stats:object}}
 */
export function buildTree(rows) {
	const list = Array.isArray(rows) ? rows : []
	const exact = new Map() // parent 原文 → 子行数组
	const norm = new Map() // normLabel(parent) → 子行数组（归一化兜底）
	const names = new Set() // 当过「儿子」的名字（归一化后），用来找根
	const collisions = []

	for (const r of list) {
		if (!r || !r.name) continue
		names.add(normLabel(r.name))
		const p = String(r.parent == null ? '' : r.parent)
		if (!exact.has(p)) exact.set(p, [])
		exact.get(p).push(r)
		const k = normLabel(p)
		if (!norm.has(k)) norm.set(k, [])
		const bucket = norm.get(k)
		// 同一个归一化键下挂了两个不同原文的 parent（「深圳」与「深圳市」）→ 合并但留痕。
		// 不合并会让其中一半子行在图上凭空消失；不留痕就会让人以为数据是对的。
		if (bucket.length && bucket[0].parent !== p) collisions.push(`${bucket[0].parent} / ${p}`)
		bucket.push(r)
	}

	// 根候选：出现在 parent 里、但自己从没当过任何行的 name
	const roots = []
	for (const [p, children] of exact) {
		if (p === '' || names.has(normLabel(p))) continue
		roots.push({ name: p, rows: children.length, level: children[0] && children[0].level != null ? children[0].level : 0 })
	}
	// 多个根 = 文档不连通。取**子行最多**的那棵当主树（最大的连通分量就是正片），
	// 其余必须报出来 —— 按 Map 插入顺序选根的话，附录表有可能抢到根位，
	// 于是整页第一屏画的是「口径版本 / 生效日期」，而不报错也不崩。
	roots.sort((a, b) => b.rows - a.rows || a.level - b.level)

	return {
		exact,
		norm,
		names,
		roots,
		rootName: roots.length ? roots[0].name : '',
		collisions: [...new Set(collisions)],
		stats: {
			rows: list.length,
			nodes: exact.size,
			roots: roots.length,
			// 图上一个可下钻节点 = 一个既是别人儿子、又当过别人爹的名字
			drillable: list.filter((r) => r && r.name && findChildren({ exact, norm }, r.name).rows.length > 0).length
		}
	}
}

/**
 * 找某节点的子行：先精确匹配 parent 原文，再退归一化。
 * @returns {{rows:Array, matchedBy:'exact'|'normalized'|'none'}}
 */
export function findChildren(tree, name) {
	const key = String(name == null ? '' : name)
	const hit = tree.exact && tree.exact.get(key.trim())
	if (hit) return { rows: hit, matchedBy: 'exact' }
	const n = tree.norm && tree.norm.get(normLabel(key))
	if (n) return { rows: n, matchedBy: 'normalized' }
	return { rows: [], matchedBy: 'none' }
}

/**
 * 这一层有几个实体真能继续点下去（UI 用来提示「本层不可下钻」）。
 * 只在当前层算一次，别在 v-for 里反复调。
 */
export function hasChildren(tree, name) {
	return findChildren(tree, name).rows.length > 0
}

/**
 * 率值列的量纲闸（详见文件头第 3 条）。
 * 判据是**格子里有没有 %**，不是列名 —— 「不可求和」与「是百分数」是两件事。
 */
export function resolveScale(data) {
	let n = 0
	let pct = 0
	for (const d of data || []) {
		const v = Number(d && d.value)
		if (d && d.value != null && Number.isFinite(v)) {
			n++
			if (d.pct) pct++
		}
	}
	if (n === 0) return { scale: 1, unit: '', warn: '' }
	if (pct === n) return { scale: 100, unit: '%', warn: '' }
	if (pct > 0) {
		return { scale: 1, unit: '', warn: `本列只有 ${pct}/${n} 个格子带 %，形态混杂 —— 一律按不带 % 处理，请核对数据源` }
	}
	return { scale: 1, unit: '', warn: '' }
}

/**
 * 底部标签的横向预算，配合下面 xAxis.axisLabel 的注释读。
 *
 * PLOT_W_PX：375px 屏上绘图区的量级 —— 375 减 y 轴标签 ≈45 减 grid.left 12 减 grid.right 16 ≈ 302，取整 300。
 * LABEL_MIN_W：34px ≈ fontSize 10 的两个半汉字，再收缩就只是在截一串省略号。
 * 两个都是**按屏宽估的常数**而不是实测：屏更宽时只是少截几个字，不影响「恒水平」这个结论。
 */
const PLOT_W_PX = 300
const LABEL_MIN_W = 34

/**
 * 当前层级数据 → ECharts option（纯投影，第 4 步要的东西）。
 *
 * ⚠ 与 src/utils/chart.js 的 `toEChartsOption` 有一处刻意的不同：
 * 这里**允许出现函数**（formatter / animationDelay）。因为 uni-echarts 全程待在逻辑层，
 * option 是直接交给 `chart.setOption` 的普通 JS 对象，没有「逻辑层 → 视图层序列化」这一步；
 * 而 lab 页 ⑤ 段的 renderjs 壳必须 JSON-safe（函数会被静默丢掉，那条断言专门钉它）。
 * 换回 renderjs 壳时，这个函数里的 formatter 必须搬进视图层 —— 已在 docs/learn-drill2.md 记为可逆点。
 *
 * @param {Array} data useDrillDown().currentData 的结果
 * @param {object} [opt] { title, duration, morph }
 * @returns {{option:object, warnings:string[], nums:number[], shown:string[], unit:string, scale:number}}
 */
export function toBarOption(data, opt = {}) {
	const rows = Array.isArray(data) ? data : []
	const warnings = []
	const { scale, unit, warn } = resolveScale(rows)
	if (warn) warnings.push(warn)

	const labels = rows.map((r) => r.name)
	// ★ 类型清洗：md 里所有格子都是字符串，Number() 之后再判有限性。
	// 不转的话 H5 会把 '1,240' 当 NaN（或干脆当 1240 的字符串比较），App 端又按另一套走，
	// 两端表现不一致还都不报错 —— 这是用户规范第 3 条要钉死的那件事。
	const nums = rows.map((r) => {
		const raw = r.value == null ? null : Number(r.value)
		return raw != null && Number.isFinite(raw) ? raw * scale : null
	})
	const nullish = nums.filter((v) => v === null).length
	if (nullish === labels.length && labels.length) {
		warnings.push(`本层 ${labels.length} 个实体在「${rows[0].valueCol || '数值'}」列都取不到数，图会是空的`)
	} else if (nullish) {
		warnings.push(`${nullish} 个实体取不到数值，已排到末尾而不是丢掉`)
	}

	const duration = opt.duration == null ? 420 : Number(opt.duration)
	/**
	 * 显示文本在协议层算一次就好：柱顶 label、tooltip、y 轴、页面明细表必须同口径。
	 * ⚠ 把它放回 UI 层（页面自己 `toFixed`）就是 v21 那个「tooltip 印 96.1667% 而轴上是整数格」
	 * 的重演 —— 同一个数字两套写法，看着就像 bug。
	 */
	const shown = rows.map((r, i) => fmtValue(nums[i], unit))

	return {
		warnings,
		// 给调用方的三份旁路数据：清洗后的数值、量纲、显示文本（明细表与统计格读它们）
		nums,
		unit,
		scale,
		shown,
		option: {
			// 动画：进/退都补间。easing 用 quarticOut（起步快、收尾稳），
			// 更新用 cubicInOut —— 下钻时柱子是「整层换血」，两头都要慢才看得清对应关系。
			animation: true,
			animationDuration: duration,
			animationDurationUpdate: duration,
			animationEasing: 'quarticOut',
			animationEasingUpdate: 'cubicInOut',
			// 逐柱错峰：从左到右依次起画，观感上「一层」变成「一排」，
			// 也让用户看清自己点的那根柱子在下一层变成了哪一根。函数在这里是安全的（见上面注释）
			animationDelay: (idx) => Math.min(idx, 20) * 22,
			animationDelayUpdate: (idx) => Math.min(idx, 20) * 16,
			// 不写 title：按需引入时没装 TitleComponent，只要 option 里出现 title 这个键，
			// echarts 就在控制台报「Component title is used but not imported」（实测 H5 端命中过）。
			// 我们本来也不画图标题，写 `{ show: false }` 是多余的。
			// 不写 containLabel：它是 echarts 6 的 legacy 开关，写了反而会走降级布局并打警告
			// （证据与结论见 chart.js toEChartsOption 的同名注释）。这里只给初始边距。
			grid: { left: 12, right: 16, top: 34, bottom: 10 },
			tooltip: {
				trigger: 'axis',
				axisPointer: { type: 'shadow' },
				// 移动端 tooltip 超出容器会被裁，confine 在 App 与 H5 都是必需的
				confine: true,
				formatter: (params) => {
					const p = Array.isArray(params) ? params[0] : params
					if (!p) return ''
					const d = p.data && typeof p.data === 'object' ? p.data : {}
					return (
						`<b>${p.name}</b><br/>${p.seriesName || ''}: ${d.text != null ? d.text : p.value}` +
						(d.drillable ? '<br/><span style="color:#2e6bff">点击进入下一层</span>' : '<br/>无更细数据')
					)
				}
			},
			xAxis: {
				type: 'category',
				data: labels,
				axisTick: { alignWithLabel: true },
				/**
				 * 底部标签**恒水平**（用户要求：斜着读起来费劲）。
				 * 原来那句 `rotate: labels.length > 4 ? 30 : 0` 是「排不下就斜排」的兜底，
				 * 而 mock 每张表都是 5 行 —— 等于每一层都在斜。撤掉这个兜底就得换另一个：
				 * 让每格的可写宽度跟着柱子数收缩，超出部分截断。两者不能都不写，否则柱子一多，
				 * 居中的相邻标签直接叠字（斜排时同一份宽度安全，是因为它的横向占位是
				 * `字宽·cos30° + 字高·sin30°` ≈ 0.87w + 5px，比平着窄一截）。
				 * ⚠ 别指望库替我们兜底：echarts 6 的轴标签角度**只读** `axisLabel.rotate`
				 *   （component/axis/AxisBuilder.js:875 `(retrieve(cfg.raw.labelRotate, labelModel.get('rotate')) || 0) * PI / 180`），
				 *   没有「太挤就自己转一下」的自动倾斜 —— 不写这一行也是 0，写出来是为了让形状稳定、断言钉得住。
				 *   截断这条路是真读的：`createTextStyle` 取 overflow（label/labelStyle.js:280）、
				 *   width/ellipsis 在 TEXT_PROPS_SELF（同文件 339），落到 zrender `parsePlainText` 的 `overflow === 'truncate'`。
				 */
				axisLabel: {
					interval: 0,
					rotate: 0,
					fontSize: 10,
					margin: 8,
					// `|| 1` 挡空层：300/0 得到 Infinity，而 JSON.stringify(Infinity) 是 null
					width: Math.max(LABEL_MIN_W, Math.floor(PLOT_W_PX / (labels.length || 1))),
					overflow: 'truncate',
					// 单个「…」而不是默认的三个点：这是排版选择而不是宽度账（窄屏上 CJK 全角 ellipsis
					// 与三个 ASCII 点差不多宽），真嫌占位就删这一行；zrender 自会「省略号装不下就不加」
					ellipsis: '…'
				}
			},
			yAxis: {
				type: 'value',
				// min 不写死 0：echarts 默认会包到 0，而这里显式给 min:0 会把负值列（环比）整条裁掉，
				// 看上去就像「没有数据」。改成让数据自己决定下限，但保证 0 在轴内。
				// ⚠ v.min 在**空层**（没一行数据）时不是数字，不挡就得到 NaN 轴 → echarts 只告警不报错，
				// 而页面看起来就是“图坏了”；退化到 0 是空图该有的样子。
				min: (v) => (v && Number.isFinite(v.min) ? Math.min(0, Math.floor(v.min)) : 0),
				axisLabel: {
					fontSize: 10,
					// 千分位 + 单位：字符串模板做不到千分位，所以这里是函数（同样是 JSON-不安全的那一类）
					formatter: (v) => fmtValue(v, unit)
				},
				splitLine: { lineStyle: { type: 'dashed', color: '#e8ecf2' } }
			},
			series: [
				{
					type: 'bar',
					name: (rows[0] && rows[0].valueCol) || '数值',
					barMaxWidth: 44,
					barWidth: '56%',
					/**
					 * 跨层 morph（一根柱裂成 N 根）默认关。理由与 lab 页 v28 的结论一致：
					 * 我们顶层是「1 个 series 的 N 根聚合柱」，点 1 根必然剩下 N-1 根无处可去，
					 * 开着只会得到「闪一下 → 一根柱裂开 → 其余浮出」。要顺不要炫。
					 */
					universalTransition: { enabled: !!opt.morph, divideShape: 'clone' },
					data: rows.map((r, i) => ({
						value: nums[i],
						// key 给 pickBand 当身份用（下标在图重绘完成前不可信，见本文件末尾 pickBand）
						itemId: r.name,
						drillable: !!r.drillable,
						text: shown[i],
						// 可下钻的柱子高亮，不可下钻的描边 —— 用描边而不是透明度，
						// 透明度会被 morph 的叠加还原逻辑二次计算（chart.js 里同一条教训）
						itemStyle: r.drillable
							? { color: '#2e6bff', borderRadius: [6, 6, 0, 0] }
							: { color: '#aeb9cc', borderColor: '#8f9bb0', borderWidth: 1, borderRadius: [6, 6, 0, 0] },
						/**
						 * 深蓝 = 「这根能点进去」的专属信号，所以命中色必须写在 **item 级**并按 drillable 分支。
						 * 写在 series 级等于连灰柱也声明了 fill：echarts 只在**没声明** emphasis.fill 时才退化成
						 * liftColor(normalFill)（util/states.js:177），声明了就无条件盖掉 normal 色 —— 于是点一根
						 * 没有下级的柱子它也变蓝，而移动端 tap 之后没有 mouseout，这层蓝会一直停在那根柱上
						 * （DrillChart 的 clearEmphasis 是第二道闸，只管「点了却没进层」）。
						 * 不可钻的留空对象 → 走默认提亮，得到浅灰反馈：有响应，但不冒充可下钻。
						 */
						emphasis: r.drillable ? { itemStyle: { color: '#1f4fd8' } } : {}
					})),
					label: {
						show: true,
						position: 'top',
						fontSize: 9,
						color: '#475569',
						formatter: (p) => (p.data && p.data.text) || ''
					},
					// focus 留在 series 级（每根柱子都继承）；命中色不在这儿，见上面 data item 的注释
					emphasis: { focus: 'none' }
				}
			]
		}
	}
}

/**
 * Composable：下钻会话（用户第 3 步要的 API）。
 *
 * @param {Array|Function|{value:Array}} source 扁平 rows（数组 / getter / ref 都收）
 * @param {object} [options] { rootName?:string, sort?:boolean }
 * @returns {{pathStack:import('vue').Ref, currentNode:import('vue').ComputedRef, currentData:import('vue').ComputedRef,
 *   breadcrumb:import('vue').ComputedRef, isRoot:import('vue').ComputedRef,
 *   depth:import('vue').ComputedRef, rootName:import('vue').ComputedRef, tree:import('vue').ComputedRef,
 *   drillDown:Function, goBack:Function, goTo:Function, reset:Function, canDrill:Function}}
 */
export function useDrillDown(source, options = {}) {
	const rowsOf = typeof source === 'function' ? source : () => (source && 'value' in source ? source.value : source)
	const tree = computed(() => buildTree(rowsOf() || []))
	const rootName = computed(() => (options.rootName != null && options.rootName !== '' ? String(options.rootName) : tree.value.rootName))

	/**
	 * 路径栈。栈顶就是当前层，栈里的每一项是一次「点了谁」。
	 * 刻意不放进 reactive：里面挂的是解析出的行对象，Proxy 包裹后 Map 的 this 绑定会丢
	 * （lab 页那边同样的坑，见 lab.vue ④ 段开头那条注释）。这里只存名字，渲染用的数据走 computed。
	 */
	const pathStack = ref([{ name: rootName.value, matchedBy: 'root' }])

	/**
	 * 栈顶节点 = 当前层归属的节点。
	 * ⚠ 做成**只读派生**：长度 ≤ 1（也就是在根层级）时，根名直接取 rootName（computed），
	 * 绝不回写 pathStack。初版是在 currentData 的 computed 里调 syncRoot() 把新根名写回栈的 ——
	 * computed 里改状态等于让它依赖自己写的 ref，一次求值触发一次重算，再叠上 DrillChart 里
	 * 那个 watch([currentData, pathStack])，直接撞「Maximum recursive updates exceeded」，
	 * 页面表现就是「明细表数字全对、但点了不动、面包屑不变」（实测踩过）。
	 * 现在文档换了根名，根层自动跟着变，不需要任何同步动作。
	 */
	const currentNode = computed(() =>
		pathStack.value.length > 1
			? pathStack.value[pathStack.value.length - 1]
			: { name: rootName.value, matchedBy: 'root' }
	)

	/** 当前层 = 栈顶节点的子行，带 drillable / matchedBy */
	const currentData = computed(() => {
		const { rows, matchedBy } = findChildren(tree.value, currentNode.value.name)
		const mapped = rows.map((r) => ({
			name: r.name,
			parent: r.parent,
			value: r.value,
			pct: r.pct,
			agg: r.agg,
			valueCol: r.valueCol,
			metrics: r.metrics,
			pctFlags: r.pctFlags,
			path: r.path,
			// key 与 name 同值但单独留一份：pickBand 认的是 key，别哪天改名把点击命中一起改坏
			key: r.name,
			matchedBy,
			drillable: findChildren(tree.value, r.name).rows.length > 0,
			childCount: findChildren(tree.value, r.name).rows.length
		}))
		return options.sort === false ? mapped : mapped.slice().sort(byValueDesc)
	})

	// 栈里只有根一项时，面包屑的根名同样走派生（理由同 currentNode）
	const breadcrumb = computed(() =>
		pathStack.value.length > 1 ? pathStack.value.map((p) => p.name) : [rootName.value]
	)
	const isRoot = computed(() => pathStack.value.length <= 1)
	const depth = computed(() => pathStack.value.length)
	const maxDepth = computed(() => {
		// 文档侧的最大深度：从根一路 BFS。有环也要能收（归一化撞名会造出假环）
		const seen = new Set([normLabel(rootName.value)])
		let level = 1
		let frontier = findChildren(tree.value, rootName.value).rows.map((r) => r.name)
		while (frontier.length && level < 20) {
			const next = []
			for (const n of frontier) {
				if (seen.has(normLabel(n))) continue
				seen.add(normLabel(n))
				for (const c of findChildren(tree.value, n).rows) next.push(c.name)
			}
			if (!next.length) break
			level++
			frontier = next
		}
		return level
	})

	/**
	 * 下钻：把节点压栈。
	 * @returns {{ok:boolean, reason?:string, name?:string, matchedBy?:string}}
	 * ⚠ 失败一定要返回原因，让 UI 说话 —— 点了没反应会被当成「功能坏了」。
	 */
	function drillDown(node) {
		const name = node && typeof node === 'object' ? node.name : node
		if (name == null || String(name).trim() === '') return { ok: false, reason: 'empty_label' }
		const { rows, matchedBy } = findChildren(tree.value, name)
		if (!rows.length) return { ok: false, reason: 'no_child', name: String(name).trim() }
		// 防回环：A→B→A 会把栈长到无限深，而面包屑看起来全是同一个名字
		if (pathStack.value.some((p) => normLabel(p.name) === normLabel(name))) {
			return { ok: false, reason: 'loop', name: String(name).trim() }
		}
		pathStack.value = pathStack.value.concat([{ name: String(name).trim(), matchedBy }])
		return { ok: true, name: String(name).trim(), matchedBy }
	}

	/** 回退一层 */
	function goBack() {
		if (pathStack.value.length <= 1) return { ok: false, reason: 'root' }
		const popped = pathStack.value[pathStack.value.length - 1]
		pathStack.value = pathStack.value.slice(0, -1)
		return { ok: true, from: popped.name, name: pathStack.value[pathStack.value.length - 1].name }
	}

	/** 点面包屑直接回某层（i=0 是根） */
	function goTo(i) {
		const n = Math.max(1, Number(i) + 1)
		pathStack.value = pathStack.value.slice(0, n)
		return currentData.value
	}

	function reset(name) {
		pathStack.value = [{ name: name == null ? rootName.value : String(name), matchedBy: 'root' }]
		return currentData.value
	}

	function canDrill(node) {
		const n = node && typeof node === 'object' ? node.name : node
		return findChildren(tree.value, n).rows.length > 0
	}

	return {
		pathStack,
		currentNode,
		currentData,
		breadcrumb,
		isRoot,
		depth,
		maxDepth,
		rootName,
		tree,
		drillDown,
		goBack,
		goTo,
		reset,
		canDrill
	}
}

/**
 * 点击载荷 → 具体某一行。
 * 为什么不能只信 dataIndex：从改数据到图重绘完成之间有一个窗口，
 * 期间用户点的还是旧图，回传的下标却会被拿去查新数据 ——
 * 结果是「点杭州、进了宁波」这种不报错的数据错。
 * key / itemId 是数据身份：它在当前 rows 里找不到，说明图还停在上一层，
 * 此时按 i 取会取到另一个实体，所以宁可返回 null 让调用方明确拒接。
 * （与 src/utils/chart.js 的同名函数是刻意副本，等价性由 check-port 断言核对。）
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
