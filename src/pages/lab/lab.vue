<template>
	<view class="lab">
		<view class="sec">
			<text class="sec-title">① transform.js 单测（T1.1）</text>
			<view class="btn" @click="runSpec"><text>运行断言</text></view>
			<view v-for="(r, i) in specResults" :key="i" class="row" :class="rowClass(r)">
				<text class="mark">{{ r.pass === null ? '·' : (r.pass ? '✓' : '✗') }}</text>
				<view class="row-txt">
					<text class="row-name">{{ r.name }}</text>
					<text class="row-detail">{{ r.detail }}</text>
				</view>
			</view>
			<text v-if="specSummary" class="summary">{{ specSummary }}</text>
		</view>

		<view class="sec">
			<text class="sec-title">② 三家 scheme 预览与唤起（T2.1 / T2.2 / T2.3）</text>
			<text class="tip">预览=把拼好的 URL 打出来肉眼查参数顺序；唤起=真机验证，需打包到手机</text>
			<view v-for="p in providers" :key="p.id" class="prov">
				<text class="prov-name">{{ p.name }}（{{ p.coord }}）</text>
				<view class="btns">
					<view class="btn sm" @click="preview(p)"><text>预览</text></view>
					<view class="btn sm" @click="jump(p)"><text>唤起</text></view>
				</view>
				<text v-if="urls[p.id]" class="url">{{ urls[p.id] }}</text>
			</view>
		</view>

		<view class="sec">
			<text class="sec-title">③ 弹层选项文案（T2.4）</text>
			<view class="btns">
				<view class="btn" @click="showSheet"><text>uni.showActionSheet</text></view>
				<view class="btn" @click="runPicker"><text>openMapPicker 完整链</text></view>
			</view>
			<text class="tip">左：只弹不问，验渲染形态与项数上限（T2.3）；右：弹层→scheme→兜底全跑一遍，真机上验（T2.4）</text>
			<text v-for="(it, i) in sheetItems" :key="'s' + i" class="url">{{ i + 1 }}. {{ it }}</text>
		</view>

		<view class="sec">
			<text class="sec-title">④ 真实体量 md 表格下钻（T4.1 / T5.6）</text>
			<text class="tip">数据源：src/mock/weekly-report.md（`node scripts/gen-mock-doc.mjs` 生成，{{ docStats.rows }} 数据行 / {{ docStats.tables }} 张表，每张主表 100+ 行）。非后端真实产出。点行下一层，点面包屑回层 —— 全程零请求。</text>
			<view class="btns">
				<view class="btn sm" @click="runDrillSpec"><text>小样例断言</text></view>
				<view class="btn sm" @click="runBigSpec"><text>大文档断言</text></view>
			</view>
			<view v-for="(r, i) in drillResults" :key="'d' + i" class="row" :class="rowClass(r)">
				<text class="mark">{{ r.pass === null ? '·' : (r.pass ? '✓' : '✗') }}</text>
				<view class="row-txt">
					<text class="row-name">{{ r.name }}</text>
					<text class="row-detail">{{ r.detail }}</text>
				</view>
			</view>
			<text v-if="drillSummary" class="summary">{{ drillSummary }}</text>

			<!-- 体量与性能：真实体量下要盯的不是“能不能下钻”，是这几个数 -->
			<view class="metric">
				<text class="metric-i">全量解析 {{ parseMs }}ms</text>
				<text class="metric-i">本层 {{ curTable.rows.length }} 行</text>
				<text class="metric-i">{{ curEntities }} 个实体</text>
				<text v-if="curPeriods" class="metric-i">{{ curPeriods }} 个周次</text>
				<text class="metric-i">节点 ≈ {{ nodeCount }}</text>
			</view>

			<!-- 面包屑：md 里不会给，前端自己维护 -->
			<view class="crumb">
				<text v-for="(c, i) in crumbs" :key="'c' + i" class="crumb-item" @click="goCrumb(i)">
					{{ c }}{{ i < crumbs.length - 1 ? ' ›' : '' }}
				</text>
			</view>

			<!-- 当前层表格：用 v-for 组件树渲染，不用 rich-text（里面绑不了点击） -->
			<view class="tbl">
				<view class="tr th">
					<text v-for="(col, ci) in curTable.columns" :key="'h' + ci" class="td" :class="'al-' + curTable.aligns[ci]">{{ col }}</text>
				</view>
				<view
					v-for="(row, ri) in visibleRows"
					:key="'r' + ri"
					class="tr"
					:class="{ drillable: rowDrillable(row[0]) }"
					@click="onRow(row)"
				>
					<text v-for="(cell, ci) in row" :key="'c' + ci" class="td" :class="'al-' + curTable.aligns[ci]">
						{{ ci === 0 ? (rowDrillable(cell) ? '› ' : '  ') + cell : cell }}
					</text>
				</view>
			</view>
			<!-- 分页：实测单层最多 1008 个节点，整表 v-for 在 App 端会卡 -->
			<view v-if="remain > 0" class="btn" @click="loadMore">
				<text>继续显示（还有 {{ remain }} 行未渲染）</text>
			</view>
			<text class="tip">列agg：{{ aggText }}</text>
			<text v-if="drillMsg" class="summary">{{ drillMsg }}</text>
		</view>

		<view class="sec">
			<text class="sec-title">⑤ 下钻柱状图（T4.4 / ECharts 壳）</text>
			<text class="tip">与 ④ 共用同一个 drill 实例：表格与图只是同一份 spec 的两个壳，点柱子 = 点行。数据源同样是本地 mock，零请求。</text>
			<view class="btns">
				<view class="btn sm" @click="runChartSpec"><text>spec 断言</text></view>
				<view class="btn sm" @click="cycleY"><text>换 Y 列</text></view>
			</view>
			<view class="metric">
				<text class="metric-i">第 {{ crumbs.length }} 层</text>
				<text class="metric-i">{{ foldText }}</text>
				<text class="metric-i">{{ morphText }}</text>
				<text class="metric-i">{{ pickText }}</text>
			</view>
			<bar-chart :option="chartOption" @pick="onBar" @env="onEnv" />
			<text v-for="(w, i) in chartSpec.warnings" :key="'w' + i" class="url">⚠ {{ w }}</text>
			<view v-for="(r, i) in chartResults" :key="'ct' + i" class="row" :class="rowClass(r)">
				<text class="mark">{{ r.pass === null ? '·' : (r.pass ? '✓' : '✗') }}</text>
				<view class="row-txt">
					<text class="row-name">{{ r.name }}</text>
					<text class="row-detail">{{ r.detail }}</text>
				</view>
			</view>
			<text v-if="chartSummary" class="summary">{{ chartSummary }}</text>
			<!-- 跨层能力探针：这几行就是 ECharts 能不能用的判据，不要拿文档结论代替它 -->
			<text class="tip">跨层能力探针（v17 真机已拿到：逻辑层三个全 undefined，视图层两个「未回传」）：</text>
			<!--
				下面两行是 v18 加的**对照实验**，它们不靠 callMethod，只由视图层自己改写 DOM。
				为什么要两个：上一轮只看到「未回传」，但这一个值同时兼容两种完全不同的病因 ——
				① renderjs 根本没跑；② renderjs 跑了但 callMethod 送不到（官方文档：只能调逻辑层**选项式** methods，
				而 lab.vue 是 script setup）。两者修法相反，必须先用一个不依赖 callMethod 的证据把它们分开。
			-->
			<text class="probe-line" id="page-probe">页面级 renderjs ：未执行</text>
			<text class="tip">判定读法：页面行变了而图上方那行没变 → 组件内 renderjs 不支持，把图搬成页面级；
				两行都变了但下面「视图层」仍显示未回传 → callMethod 送不到，页面需补选项式 methods；
				两行都没变 → renderjs 整体未执行。</text>
			<text v-for="(v, k) in envRows" :key="'e' + k" class="url">{{ k }} = {{ v }}</text>
		</view>
	</view>
</template>

<script setup>
/**
 * 实验专用页，不属于交付物。
 * 目的：把「只有前端能验证的事实」跑成可截图的证据（docs/todo-v3.md 阶段 1、2）。
 * 现有 chat 链路与 mapJump.js 不受本页影响。
 */
import { ref, computed } from 'vue'
import { run as runSpecFn } from '@/utils/__tests__/transform.spec.js'
import { run as runDrillSpecFn } from '@/utils/__tests__/drill.spec.js'
import { run as runBigSpecFn } from '@/utils/__tests__/bigdoc.spec.js'
import { run as runChartSpecFn } from '@/utils/__tests__/chart.spec.js'
import { PROVIDERS, buildSheetItems, openMapPicker } from '@/utils/providers.js'
import { parse } from '@/utils/mdparse.js'
import { createDrill, distinctEntities } from '@/utils/drill.js'
import { buildBar, toEChartsOption, canMorph } from '@/utils/chart.js'
import { WEEKLY_REPORT_MD } from '@/mock/weekly-report.js'

/** 测试 POI：BD09 坐标，正式链路由后端下发，这里手填一个杭州样本即可 */
const TEST_POI = { name: '杭州西湖', lng: 120.155, lat: 30.246 }
const TEST_ORIGIN = { name: '杭州东站', lng: 120.212, lat: 30.290 }
const TEST_MODE = 'driving'

const providers = ref(PROVIDERS)
const specResults = ref([])
const specSummary = ref('')
const urls = ref({})
const sheetItems = ref(buildSheetItems('baidu', TEST_MODE))

// ---- ④ 下钻区状态 ----
// drill 实例内含 Map 与循环引用，故意**不进 reactive**，只把要渲染的两样东西拷进 ref。
// 这跟 uni-app 里踩过的坑有关：把带 Map 的对象交给 Proxy 包裹，get 会丢失 this 绑定。
const tParse = Date.now()
const parsedBig = parse(WEEKLY_REPORT_MD)
const parseMs = ref(Date.now() - tParse) // 实测：188KB / 3533 行 个位数 ms
const drill = createDrill(parsedBig)
const docStats = {
	rows: parsedBig.blocks.filter((b) => b.type === 'table').reduce((a, b) => a + b.table.rows.length, 0),
	tables: parsedBig.blocks.filter((b) => b.type === 'table').length,
	sections: parsedBig.sections.length
}
const drillResults = ref([])
const drillSummary = ref('')
const crumbs = ref(drill.breadcrumb())
const curTable = ref(drill.current().table)
const aggText = ref('')
const drillMsg = ref('')

/**
 * 分页上限。真实体量下每层 100+ 行 × 7 列 ≈ 800–1000 个节点，
 * 整表直接 v-for 在 App 端（webview）会造成明显掉帧，小程序端 setData 体积也会撑爆。
 * 真实项目里该上 scroll-view + 虚拟列表；这里先做最简分页，把问题暴露出来。
 */
const PAGE = 30
const limit = ref(PAGE)
const visibleRows = computed(() => curTable.value.rows.slice(0, limit.value))
const remain = computed(() => Math.max(0, curTable.value.rows.length - limit.value))
const curEntities = computed(() => distinctEntities(curTable.value).length)
const curPeriods = computed(() => {
	const ci = curTable.value.columns.indexOf('周次')
	if (ci < 0) return 0
	return new Set(curTable.value.rows.map((r) => r[ci])).size
})
const nodeCount = computed(
	() => (Math.min(visibleRows.value.length, curTable.value.rows.length) + 1) * curTable.value.columns.length
)

function loadMore() {
	limit.value += PAGE
}

function syncDrill() {
	const cur = drill.current()
	crumbs.value = drill.breadcrumb()
	curTable.value = cur.table
	aggText.value = cur.table.agg.map((a) => `${a.name}:${a.agg}`).join('  ')
	limit.value = PAGE // 换层就重置分页，别把上一层的滚动位置带过来
}
syncDrill()

function rowClass(r) {
	return r.pass === null ? 'pending' : (r.pass ? 'pass' : 'fail')
}

function runSpec() {
	try {
		specResults.value = runSpecFn()
	} catch (e) {
		specResults.value = [{ name: '断言集抛出异常', pass: false, detail: e.message }]
		return
	}
	const pass = specResults.value.filter(r => r.pass === true).length
	const fail = specResults.value.filter(r => r.pass === false).length
	const pending = specResults.value.filter(r => r.pass === null).length
	specSummary.value = `通过 ${pass} / 失败 ${fail} / 待补 ${pending}`
}

function preview(p) {
	try {
		urls.value = {
			...urls.value,
			[p.id]: p.direction({ to: TEST_POI, from: TEST_ORIGIN, mode: TEST_MODE })
		}
	} catch (e) {
		urls.value = { ...urls.value, [p.id]: e.message }
	}
}

function openUrl(url) {
	// #ifdef APP-PLUS
	plus.runtime.openURL(url, () => {
		uni.showToast({ title: '唤起失败（未安装或系统限制）', icon: 'none' })
	})
	// #endif
	// #ifdef H5
	window.location.href = url
	// #endif
}

function jump(p) {
	let url
	try {
		url = p.direction({ to: TEST_POI, from: TEST_ORIGIN, mode: TEST_MODE })
	} catch (e) {
		uni.showToast({ title: e.message, icon: 'none' })
		return
	}
	urls.value = { ...urls.value, [p.id]: url }
	openUrl(url)
}

function showSheet() {
	uni.showActionSheet({
		itemList: sheetItems.value,
		success: res => {
			uni.showToast({ title: `选中第 ${res.tapIndex + 1} 项`, icon: 'none' })
		},
		fail: () => {
			// 用户取消必须静默，不弹错误（T2.4 验收第 4 条）
		}
	})
}

/** 用测试 POI 走一次真入口：验弹层选完之后能否真跳出去，以及未安装时的兜底 */
function runPicker() {
	openMapPicker({ poi: TEST_POI, mode: TEST_MODE, origin: TEST_ORIGIN })
}

/* ---------------- ④ 下钻交互 ---------------- */

/** 两套断言共用一个渲染入口，差别只在跑哪个 spec 与标题 */
function execSpec(label, fn) {
	try {
		drillResults.value = fn()
	} catch (e) {
		drillResults.value = [{ name: '断言集抛出异常', pass: false, detail: e.message }]
		drillSummary.value = ''
		return
	}
	const pass = drillResults.value.filter(r => r.pass === true).length
	const fail = drillResults.value.filter(r => r.pass === false).length
	const pending = drillResults.value.filter(r => r.pass === null).length
	drillSummary.value = `${label}：通过 ${pass} / 失败 ${fail} / 待补 ${pending}`
}

function runDrillSpec() {
	execSpec('小样例断言（drillDoc.js）', runDrillSpecFn)
}

function runBigSpec() {
	execSpec('大文档断言（weekly-report.md）', runBigSpecFn)
}

/**
 * 首列有没有下一层 —— 决定要不要画「›」（T5.6：可下钻行要有视觉区分）
 * 注意 drill.childOf 是纯查找，不会改状态，所以能放心在 v-for 里反复调。
 */
function rowDrillable(label) {
	return !!drill.childOf(label)
}

const FAIL_TEXT = {
	empty_label: '这一行首列是空的，没有可匹配的层级名',
	no_child: '这一层在文档里没有更细的表',
	self_loop: '该行指向的就是当前层，已阻止',
	loop: '该层已在下钻路径里，阻止回环'
}

function onRow(row) {
	const label = row && row[0]
	// 真实体量下第二列通常是周期（周次）。把它作为上下文传进去：
	// 只能用于展示，**不参与子层定位**（标题里没有周期信息）—— 这就是大文档暴露出的新坑。
	const pci = curTable.value.columns.indexOf('周次')
	enterLayer(label, pci >= 0 && row[pci] ? { period: row[pci] } : null)
}

/**
 * 进层的唯一入口。表格与柱状图共用它 —— 两处各写一遍 enter 逻辑迟早分叉，
 * 跟「弹层文案与下标同源」是同一条教训（docs/porting-checklist.md 第 5 节第 10 条）。
 */
function enterLayer(label, ctx) {
	const periods = curPeriods.value
	const r = drill.enter(label, ctx)
	if (r.ok) {
		const hit = drill.current()
		// 归一化命中要明说：这是妥协而不是正确，需求方有权知道这次是「猜」上的
		drillMsg.value =
			`已进入「${hit.section.title}」` +
			(hit.matchedBy === 'normalized'
				? `（行标签「${label}」与标题不完全相同，靠归一化对上）`
				: '（精确命中标题）') +
			(ctx ? `｜你点的是 ${ctx.period}，但下一层仍带着全部 ${periods} 个周次 —— 周期维度在本模型下会丢失` : '')
	} else {
		// 失败路径也必须给反馈 —— 静默无反应会被当成「功能坏了」
		drillMsg.value = `${FAIL_TEXT[r.reason] || r.reason}（行「${label || '空'}」，仍停在「${drill.current().section.title}」）`
	}
	syncDrill()
}

function goCrumb(i) {
	markPrev()
	drill.popTo(i)
	drillMsg.value = `回到「${drill.current().section.title}」——数据仍在内存里，零请求`
	syncDrill()
}

/* ---------------- ⑤ 柱状图（T4.4 / ECharts 壳）---------------- */

/**
 * 图与表共用上面那个 drill 实例，所以这里只需要把当前层转成 spec。
 * 注意 chartSpec 是 computed：curTable 一变就重算，图自动跟面包屑同步。
 */
const EMPTY_SPEC = {
	type: 'bar',
	bands: [],
	baseline: 0,
	ticks: { step: 1, top: 1 },
	animation: { enabled: false, duration: 0, stagger: 0 },
	y: { name: '', unit: '', scale: 1 },
	meta: null,
	warnings: []
}
const yPick = ref(0)
const yCandidates = computed(() =>
	curTable.value.agg.filter((a) => a.agg === 'sum' || a.agg === 'avg' || a.agg === 'ratio').map((a) => a.name)
)
const chartSpec = computed(() => {
	const cols = yCandidates.value
	try {
		return buildBar(curTable.value, {
			yCol: cols[Math.min(yPick.value, cols.length - 1)],
			childOf: (l) => drill.childOf(l)
		})
	} catch (e) {
		// 某层真可能没有可画的列（如附录的纯文本表），崩了会整页白屏，比不画图严重
		return { ...EMPTY_SPEC, warnings: [e.message] }
	}
})
const chartOption = computed(() => toEChartsOption(chartSpec.value))

/** 上一批柱子的实体身份，用来判「能不能逐柱过渡」。只在用户动作前记录 */
const prevKeys = ref([])
function markPrev() {
	prevKeys.value = chartSpec.value.bands.map((b) => b.key)
}
const morphText = computed(() =>
	canMorph({ type: 'bar', bands: prevKeys.value.map((k) => ({ key: k })) }, chartSpec.value)
		? '同一批实体 → 允许逐柱过渡'
		: '实体集变了 → 只能整层推进'
)
const foldText = computed(() => {
	const m = chartSpec.value.meta
	return m ? `${m.rowCount} 行 → ${m.bandCount} 柱` : '本层无数据'
})
const pickText = ref('dataIndex 未触发')

function cycleY() {
	if (yCandidates.value.length > 1) {
		markPrev()
		yPick.value = (yPick.value + 1) % yCandidates.value.length
	}
}

/** 点柱子 —— 壳只交回下标，语义全在 spec 里查，与表格点行走同一条 enter 路径 */
function onBar(i) {
	const b = chartSpec.value.bands[i]
	markPrev()
	pickText.value = `点中「${b ? b.label : '?'}」dataIndex=${i}`
	if (!b) return
	enterLayer(b.label, b.periods > 1 ? { period: `${b.periods} 个周次聚合` } : null)
}

/** 壳回传的跨层能力——这六行就是 ECharts 路线的可行性判据（T2.3 矩阵缺的那一行） */
const env = ref(null)
function onEnv(e) {
	env.value = e
}
const envRows = computed(() => {
	const L = (env.value && env.value.logic) || {}
	const V = (env.value && env.value.view) || {}
	const n = (v) => v || '未回传'
	return {
		'逻辑层 document': n(L.document),
		'逻辑层 window': n(L.window),
		'逻辑层 requestAnimationFrame': n(L.requestAnimationFrame),
		'视图层 document': n(V.document),
		'视图层 echarts': n(V.echarts),
		'视图层 canvas.getContext': n(V.canvas)
	}
})

const chartResults = ref([])
const chartSummary = ref('')
function runChartSpec() {
	try {
		chartResults.value = runChartSpecFn()
	} catch (e) {
		chartResults.value = [{ name: '断言集抛出异常', pass: false, detail: e.message }]
		chartSummary.value = ''
		return
	}
	const pass = chartResults.value.filter((r) => r.pass === true).length
	const fail = chartResults.value.filter((r) => r.pass === false).length
	const pending = chartResults.value.filter((r) => r.pass === null).length
	chartSummary.value = `spec 断言：通过 ${pass} / 失败 ${fail} / 待补 ${pending}`
}
</script>

<!--
	页面级 renderjs 探针（v18）。跟 bar-chart.vue 里的组件级 renderjs 做对照：
	官方文档只说 renderjs「目前仅支持内联使用」，没说组件内算不算内联 —— 这个只能靠真机定。
	这里**故意不走 callMethod**：页面是 script setup，没有选项式 methods，官方文档明写 callMethod
	只能调选项式 methods；探针要的就是一个只依赖视图层自身的证据，所以它跟 callMethod 完全解耦。
-->
<script module="probe" lang="renderjs">
export default {
	mounted() {
		let out = '页面级 renderjs ：已执行'
		try {
			const el =
				document.getElementById('page-probe') ||
				(this.$el && this.$el.querySelector && this.$el.querySelector('#page-probe'))
			out += '（document=' + typeof document + (el ? '，节点已改写）' : '，未找到探针节点）')
			if (el) el.textContent = out
			else this.writeFallback(out)
		} catch (e) {
			this.writeFallback('页面级 renderjs ：异常 ' + e.message)
		}
	},
	methods: {
		// 万一 id 没被保留，至少要在屏幕上看见“这个块跑过”
		writeFallback(text) {
			try {
				const box = document.createElement('div')
				box.textContent = text
				box.style.cssText = 'font-size:11px;color:#8a6d1a;background:#fff8e1;padding:3px 5px'
				document.body.appendChild(box)
			} catch (e) {}
		}
	}
}
</script>

<style scoped>
.lab {
	padding: 24rpx;
}
.sec {
	background: #fff;
	border-radius: 14rpx;
	padding: 24rpx;
	margin-bottom: 24rpx;
}
.sec-title {
	display: block;
	font-size: 28rpx;
	font-weight: 600;
	color: #1a1a1a;
	margin-bottom: 16rpx;
}
.tip {
	display: block;
	font-size: 22rpx;
	color: #999;
	margin-bottom: 16rpx;
}
/* 页面级 renderjs 探针：黄底，跟图组件里那条同色，真机截图里一眼能看出变没变 */
.probe-line {
	display: block;
	font-size: 20rpx;
	color: #8a6d1a;
	background: #fff8e1;
	padding: 6rpx 10rpx;
	margin-bottom: 10rpx;
}
.btn {
	background: #2e6bff;
	border-radius: 10rpx;
	padding: 14rpx 0;
	text-align: center;
	margin-bottom: 16rpx;
}
.btn text {
	color: #fff;
	font-size: 26rpx;
}
.btn.sm {
	flex: 1;
	margin-bottom: 0;
	margin-right: 12rpx;
	padding: 10rpx 0;
}
.btns {
	display: flex;
	margin-bottom: 12rpx;
}
.row {
	display: flex;
	padding: 10rpx 0;
	border-bottom: 1rpx solid #f2f4f7;
}
.row.pass .mark {
	color: #1aad19;
}
.row.fail .mark {
	color: #e33;
}
.row.pending .mark {
	color: #bbb;
}
.mark {
	width: 36rpx;
	font-size: 26rpx;
}
.row-txt {
	flex: 1;
}
.row-name {
	display: block;
	font-size: 24rpx;
	color: #333;
}
.row-detail {
	display: block;
	font-size: 20rpx;
	color: #999;
	word-break: break-all;
}
.summary {
	display: block;
	font-size: 24rpx;
	color: #2e6bff;
	margin-top: 12rpx;
}
.prov {
	margin-bottom: 20rpx;
}
.prov-name {
	display: block;
	font-size: 24rpx;
	color: #555;
	margin-bottom: 10rpx;
}
.url {
	display: block;
	font-size: 20rpx;
	color: #666;
	background: #f7f8fa;
	padding: 10rpx;
	border-radius: 8rpx;
	word-break: break-all;
	margin-bottom: 8rpx;
}

/* ---- ④ 下钻表格 ---- */
.metric {
	display: flex;
	flex-wrap: wrap;
	margin-bottom: 8rpx;
}
.metric-i {
	font-size: 20rpx;
	color: #666;
	background: #f2f4f7;
	border-radius: 6rpx;
	padding: 6rpx 12rpx;
	margin: 0 8rpx 8rpx 0;
}
.crumb {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	background: #f2f6ff;
	border-radius: 8rpx;
	padding: 12rpx 16rpx;
	margin-bottom: 12rpx;
}
.crumb-item {
	font-size: 24rpx;
	color: #2e6bff;
}
.tbl {
	border: 1rpx solid #e5e7eb;
	border-radius: 8rpx;
	overflow: hidden;
}
.tr {
	display: flex;
	padding: 14rpx 10rpx;
	border-bottom: 1rpx solid #eef0f3;
}
.tr:last-child {
	border-bottom: none;
}
.tr.th {
	background: #fafbfc;
}
.tr.th .td {
	font-weight: 600;
	color: #555;
}
/* 有下一层的行：背景提示 + 前面模板里已经加了「›」前缀 */
.tr.drillable {
	background: #fffdf3;
}
.tr.drillable .td {
	color: #1a1a1a;
}
.td {
	flex: 1;
	font-size: 22rpx;
	color: #333;
	word-break: break-all;
	padding-right: 8rpx;
}
/* 首列是维度名，通常最长，给它多一点宽度 */
.td:first-child {
	flex: 1.5;
}
.al-left {
	text-align: left;
}
.al-right {
	text-align: right;
}
.al-center {
	text-align: center;
}
</style>
