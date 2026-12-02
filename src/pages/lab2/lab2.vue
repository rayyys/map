<template>
	<view class="lab2-page">
		<!-- 页头：说清这一页在证什么，以及它和 lab 页 ⑤ 段的关系（两页并存不是重复，是对照） -->
		<view class="hd">
			<text class="hd-t">试验台 lab2 · Markdown 解析 → 柱状图下钻</text>
			<text class="hd-s">数据源是一段含多张表格的 Markdown，全程零请求。图表走 uni-echarts（canvas 桥接，echarts 待在逻辑层），与 lab 页 ⑤ 段的页面内联 renderjs 路线互为对照。</text>
		</view>

		<!-- 五格指标：移动端「算得出但说不出」的状态等于没有（learn-chart.md 第五节那条结论） -->
		<view class="grid">
			<view class="cell"><text class="cell-v">{{ stats.tables }}</text><text class="cell-k">表格数</text></view>
			<view class="cell"><text class="cell-v">{{ stats.rows }}</text><text class="cell-k">数据行</text></view>
			<view class="cell"><text class="cell-v">{{ treeDepth }}</text><text class="cell-k">可钻层级</text></view>
			<view class="cell"><text class="cell-v">{{ parseMs }}ms</text><text class="cell-k">解析耗时</text></view>
			<view class="cell" :class="{ dim: layer.length > 24 }">
				<text class="cell-v">{{ layer.length }}</text><text class="cell-k">本层实体</text>
			</view>
		</view>

		<!-- 数据源：换文档必须退回根，否则会停在一个新文档里不存在的节点上（组件内部已处理，这里给提示） -->
		<view class="row">
			<text class="row-k">数据源</text>
			<view class="chips">
				<view v-for="s in SOURCES" :key="s.key" class="chip" :class="{ on: s.key === sourceKey }" @click="pickSource(s.key)">
					<text>{{ s.label }}</text>
				</view>
			</view>
		</view>

		<!-- 指标列：列名从解析结果里来，不写死 —— 写死就测不出「换列后量纲跟着变」这件事 -->
		<view class="row">
			<text class="row-k">Y 轴列</text>
			<view class="chips">
				<view v-for="c in valueCols" :key="c" class="chip" :class="{ on: c === valueCol }" @click="pickCol(c)">
					<text>{{ c }}</text>
				</view>
			</view>
			<text class="row-note">当前：{{ valueCol || '自动' }}</text>
		</view>

		<!-- ★ 主角：可下钻柱状图（组件顶部自带「返回上一级」与面包屑） -->
		<drill-chart
			ref="chartRef"
			:rows="rows"
			height="400px"
			@change="onChange"
			@drill="onDrill"
			@dispose="onDispose"
		/>

		<!-- 明细表：与图同一层、同一份数字。点一行 = 点一根柱（都走组件的 drillDown 入口） -->
		<view class="sec">
			<view class="sec-hd">
				<text class="sec-t">当前层明细 · {{ crumbs.join(' / ') || '（空）' }}</text>
				<text class="sec-s">点行下钻</text>
			</view>
			<scroll-view class="tbl" scroll-y>
				<view class="tr th">
					<text class="td n">名称</text>
					<text class="td v">数值</text>
					<text class="td c">下级</text>
					<text class="td m">匹配</text>
				</view>
				<view
					v-for="r in layer"
					:key="r.name"
					class="tr"
					:class="{ drillable: r.drillable }"
					@click="enter(r)"
				>
					<text class="td n">{{ r.name }}</text>
					<text class="td v">{{ r.shown }}</text>
					<text class="td c">{{ r.drillable ? r.childCount : '—' }}</text>
					<text class="td m">{{ r.matchedBy === 'normalized' ? '推断' : '' }}</text>
				</view>
				<view v-if="!layer.length" class="tr empty"><text class="td n">这一层没有数据（文档没给下一级表）</text></view>
			</scroll-view>
		</view>

		<!-- 诊断区：解析告警 + 森林（不连通根）+ 点击结果。静默错必须有个出口 -->
		<view class="sec">
			<view class="sec-hd" @click="showDiag = !showDiag">
				<text class="sec-t">诊断 · {{ diagCount }} 条{{ showDiag ? '' : '（点开看）' }}</text>
				<text class="sec-s">{{ showDiag ? '收起' : '展开' }}</text>
			</view>
			<view v-if="showDiag" class="diag">
				<text class="diag-line strong">最后一次点击：{{ lastDrill }}</text>
				<text class="diag-line">卸载清理：{{ disposeText }}</text>
				<text v-if="orphanText" class="diag-line warn">{{ orphanText }}</text>
				<text v-for="(w, i) in warns" :key="i" class="diag-line">{{ w }}</text>
				<text v-if="!warns.length && !orphanText" class="diag-line ok">解析零告警</text>
			</view>
		</view>

		<view class="foot">
			<text class="foot-t">取证要点</text>
			<text class="foot-s">① 顶层 5 个大区数值两两不同且加和 = 父级；② 钻到华南点「深圳市」，明细表「匹配」列会写「推断」；③ 点「南京 / 武汉 / 成都」应给「没有下一级表」而不是崩或没反应；④ 附录表在文档里存在但谁也点不到，诊断区必须报出来。</text>
		</view>
	</view>
</template>

<script setup>
/**
 * lab2.vue — 试验台第二页：基于 Markdown 解析的柱状图下钻（本次任务的全部成果落在这页）
 *
 * 与 lab 页的关系（为什么新开一页而不是往 lab 里加段落）：
 * - lab 页 ⑤ 段是「renderjs 壳」：echarts 在视图层，逻辑层必须 JSON-safe，卸载钩子还不能用；
 * - 本页是「uni-echarts 壳」：echarts 在逻辑层的 canvas 上，option 能带函数，组件化与 dispose 都正常。
 * 两条路线读同一份约定、同一批纯函数（toNumber / inferAgg / normLabel / fmtValue / pickBand），
 * 所以数字必须一致；不一致就是 bug，这一页存在的意义一半在这里。
 *
 * 页面只做三件事：把 md 交给解析、把行交给图表组件、把组件抛出来的当前层显示成表格与指标。
 * 下钻状态**不在页面里**，住在 DrillChart（组件自带返回按钮与面包屑，用户第 4 步的要求），
 * 页面通过 ref 调它的 drillDown，避免同一份 pathStack 存在两处（两份栈迟早分叉）。
 */
import { computed, onMounted, ref } from 'vue'
import DrillChart from '@/components/drill-chart/DrillChart.vue'
import { useMarkdownParser } from '@/composables/useMarkdownParser.js'
import { buildTree } from '@/composables/useDrillDown.js'
import { DRILL_TREE_MD, TWO_LEVEL_MD } from '@/mock/drill-tree.js'

/** 数据源候选：主夹具是三级文档，另两个用来验「层级不够」和「空文档」两条降级路径 */
const SOURCES = [
	{ key: 'tree', label: '三级层级文档' },
	{ key: 'two', label: '两级样例' },
	{ key: 'empty', label: '空文档' }
]
const DOCS = { tree: DRILL_TREE_MD, two: TWO_LEVEL_MD, empty: '' }

const sourceKey = ref('tree')
const md = computed(() => DOCS[sourceKey.value] || '')

/**
 * 指标列：不写死列表，从解析结果里捞。
 * 每条 chip 换一次 `valueCol` → 重新解析（解析是纯函数 + computed 缓存，实测毫秒级），
 * 而不是在前端拿 metrics 自己凑 —— 凑出来的口径和 pickValueCol 的默认选择不是一套，
 * 那就变成「同一个文档两种口径」，正是本仓库最忌的那类错。
 */
const valueCol = ref('')
const parser = useMarkdownParser(md, () => ({ valueCol: valueCol.value }))
const rows = parser.rows
const stats = parser.stats
const warnings = parser.warnings
const parseMs = parser.parseMs

/** 候选列 = 第一张表里「至少有一个格子能转成数」的非首列 */
const valueCols = computed(() => {
	const t = (parser.tables.value || [])[0]
	if (!t) return []
	return t.columns.slice(1).filter((c, ci) => t.rows.some((r) => r[ci + 1] != null && String(r[ci + 1]).trim() !== ''))
})

/** 森林判据：把行喂给同一个 buildTree，页面只取「有几个根」这一项信息 */
const tree = computed(() => buildTree(rows.value))
const treeDepth = computed(() => {
	// 层级数 = 根往下能走几层。空文档时 buildTree 判不出根，这里给 0 而不是 1
	if (!tree.value.rootName) return 0
	let level = 1
	const seen = new Set([tree.value.rootName])
	let frontier = rows.value.filter((r) => r.parent === tree.value.rootName).map((r) => r.name)
	while (frontier.length && level < 12) {
		const next = []
		for (const n of frontier) {
			if (seen.has(n)) continue
			seen.add(n)
			for (const c of rows.value) if (c.parent === n) next.push(c.name)
		}
		if (!next.length) break
		level++
		frontier = next
	}
	return level
})
/** 不连通的根（附录那种）：文档里有、图上永远走不到，必须说破而不是假装只有一棵树 */
const orphanText = computed(() => {
	const rs = tree.value.roots || []
	if (rs.length <= 1) return ''
	return `文档里有 ${rs.length} 个不连通的根：${rs.map((r) => `${r.name}(${r.rows} 行)`).join('、')} —— 图上只有「${tree.value.rootName}」那棵，其余谁也点不到`
})

/** 警告去重 + 截断：列数不齐这类警告会一行一条刷屏，20 条足够定位 */
const warns = computed(() => [...new Set(warnings.value || [])].slice(0, 20))
const diagCount = computed(() => warns.value.length + (orphanText.value ? 1 : 0) + 2)

const chartRef = ref(null)
const layer = ref([])
const crumbs = ref([])
const showDiag = ref(true)
const lastDrill = ref('还没点过')
const disposeText = ref('未触发（离开本页时应变「已 dispose」）')

function pickSource(k) {
	if (sourceKey.value === k) return
	sourceKey.value = k
	valueCol.value = ''
	lastDrill.value = '数据源已换，回到顶层'
}

function pickCol(c) {
	valueCol.value = c
}

/** 组件把当前层抛出来（图与表同源，靠这个回调，不靠页面自己再算一遍） */
function onChange(e) {
	layer.value = e.data || []
	crumbs.value = e.path || []
}

/** 点明细表一行 = 点一根柱：入口在组件里，页面不自己维护路径栈；
 * 反馈文案也**不在这里写** —— 组件无论成功失败都会 emit('drill')，两处各写一遍迟早分叉。 */
function enter(r) {
	if (chartRef.value && chartRef.value.drillDown) chartRef.value.drillDown(r.name)
}

function onDrill(res) {
	const map = {
		ok: `进「${res.name}」${res.matchedBy === 'normalized' ? '（名称推断匹配）' : ''}`,
		no_child: `「${res.name || '这一格'}」在文档里没有下一级表`,
		loop: `「${res.name}」已在路径里，拒接（防回环）`,
		empty_label: '点到的格子没有名字',
		stale: '图未重绘完，这次点击按身份对不上已拒接'
	}
	lastDrill.value = (res && res.ok ? map.ok : map[res && res.reason]) || JSON.stringify(res)
}

/** 卸载钩子的可见证据：从本页返回时如果这条还是「未触发」，说明 dispose 没跑到 */
function onDispose(e) {
	disposeText.value = e && e.ok ? '已 dispose（组件卸载钩子跑到）' : `dispose 异常：${(e && e.error) || '未知'}`
}

onMounted(() => {
	// 首屏兜底：组件的 onMounted 先于父页面？不一定 —— Vue 里子组件 mounted 先跑，
	// 所以正常路径下这里已经收到过 @change。留一手是为了 rows 为空时表格不是一片空白。
	if (!layer.value.length && chartRef.value && chartRef.value.getState) {
		const s = chartRef.value.getState()
		layer.value = s.data || []
		crumbs.value = s.path || []
	}
})
</script>

<style scoped>
.lab2-page {
	min-height: 100vh;
	padding: 20rpx 20rpx 60rpx;
	box-sizing: border-box;
	background: #f5f6f8;
}
.hd {
	padding: 20rpx 24rpx;
	background: #fff;
	border-radius: 16rpx;
}
.hd-t {
	font-size: 30rpx;
	font-weight: 700;
	color: #1f2937;
}
.hd-s {
	display: block;
	margin-top: 10rpx;
	font-size: 22rpx;
	line-height: 1.6;
	color: #7d8ba8;
}
.grid {
	display: flex;
	flex-wrap: wrap;
	margin-top: 16rpx;
	background: #fff;
	border-radius: 16rpx;
	padding: 12rpx 0;
}
.cell {
	width: 20%;
	display: flex;
	flex-direction: column;
	align-items: center;
}
.cell.dim .cell-v {
	color: #d14343;
}
.cell-v {
	font-size: 30rpx;
	font-weight: 700;
	color: #2e6bff;
}
.cell-k {
	margin-top: 4rpx;
	font-size: 20rpx;
	color: #98a2b3;
}
.row {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	margin-top: 16rpx;
	padding: 12rpx 20rpx;
	background: #fff;
	border-radius: 16rpx;
}
.row-k {
	font-size: 22rpx;
	color: #667085;
	margin-right: 12rpx;
}
.row-note {
	font-size: 20rpx;
	color: #98a2b3;
	margin-left: 8rpx;
}
.chips {
	display: flex;
	flex-wrap: wrap;
}
.chip {
	padding: 6rpx 18rpx;
	border: 1rpx solid #e3e8ef;
	border-radius: 30rpx;
	margin-right: 10rpx;
	margin-top: 4rpx;
}
.chip text {
	font-size: 22rpx;
	color: #667085;
}
.chip.on {
	background: #2e6bff;
	border-color: #2e6bff;
}
.chip.on text {
	color: #fff;
}
.sec {
	margin-top: 16rpx;
	background: #fff;
	border-radius: 16rpx;
	padding: 16rpx 20rpx;
}
.sec-hd {
	display: flex;
	justify-content: space-between;
	align-items: baseline;
}
.sec-t {
	font-size: 24rpx;
	font-weight: 600;
	color: #344054;
}
.sec-s {
	font-size: 20rpx;
	color: #98a2b3;
}
.tbl {
	max-height: 480rpx;
	margin-top: 10rpx;
}
.tr {
	display: flex;
	align-items: center;
	padding: 10rpx 0;
	border-bottom: 1rpx solid #f0f2f5;
}
.tr.th {
	border-bottom: 1rpx solid #dfe3ea;
}
.tr.th .td {
	color: #98a2b3;
	font-size: 20rpx;
}
.tr.drillable .td.n {
	color: #2e6bff;
	font-weight: 600;
}
.tr.empty {
	justify-content: center;
}
.td {
	font-size: 22rpx;
	color: #475569;
}
.td.n {
	flex: 2;
}
.td.v {
	flex: 1.4;
	text-align: right;
}
.td.c {
	flex: 1;
	text-align: center;
}
.td.m {
	flex: 1;
	text-align: center;
	color: #b54708;
}
.diag {
	margin-top: 10rpx;
	display: flex;
	flex-direction: column;
}
.diag-line {
	font-size: 20rpx;
	line-height: 1.7;
	color: #667085;
	word-break: break-all;
}
.diag-line.strong {
	color: #344054;
	font-weight: 600;
}
.diag-line.warn {
	color: #b54708;
}
.diag-line.ok {
	color: #12a05c;
}
.foot {
	margin-top: 16rpx;
	padding: 16rpx 20rpx;
	background: #fffdf3;
	border: 1rpx solid #f2e3b5;
	border-radius: 16rpx;
}
.foot-t {
	font-size: 22rpx;
	font-weight: 700;
	color: #8a6d1f;
}
.foot-s {
	display: block;
	margin-top: 6rpx;
	font-size: 20rpx;
	line-height: 1.7;
	color: #8a6d1f;
}
</style>
