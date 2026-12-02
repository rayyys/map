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
				<!-- 只剩一列可画时按下去什么都不会发生（cycleY 里的守卫）。必须把“没得切”画出来，
					 否则它会被当成投影层的 bug 去查 —— v20 的 back 按钮就是“能力有、入口无”这类坑。 -->
				<view class="btn sm" :class="{ dim: yCandidates.length < 2 }" @click="cycleY"><text>换 Y 列</text></view>
			</view>
			<view class="metric">
				<text class="metric-i">第 {{ crumbs.length }} 层</text>
				<text class="metric-i">{{ yText }}</text>
				<text class="metric-i">{{ foldText }}</text>
				<text class="metric-i">{{ morphText }}</text>
				<text class="metric-i">{{ pickText }}</text>
			</view>
			<!--
				图表容器：v19 从 `<bar-chart>` 组件改成页面内联。
				原因不是“组件封装不好”，而是真机实测（v19）：**组件里的 renderjs 块根本不执行**，
				而页面内联的 renderjs 块正常执行（document=object）。官方文档那句「目前仅支持内联使用」就这个意思。
				:prop 会做 JSON 序列化（函数静默丢失，chart.spec.js 有断言钉），:change:prop 把值送到视图层的 rc.apply。
			-->
			<!--
				⑤ 段的回退入口。**布局是一上一下两个并列盒子，不是堆叠**：
				v20 把它做成绝对定位盖在图左上角，当时就记了一句「当前 option 无标题，左上角是空白区，
				不遮挡数据」—— 那句话只对**顶层**成立（只有 8 根矮柱），往下一层柱子变高变密就被挡了。
				改成正常流还顺手消掉了一个待验项：旧写法依赖「z-index 能不能真盖住 echarts canvas」，
				而这件事到现在也只有静态截图证据；不重叠就不需要它成立。
				按钮仍然必须是 #chart-dom 的**兄弟**而不是子节点：echarts.init 会接管容器内容。
				按钮留在逻辑层（走 uni 的 @click）而不是由视图层 createElement，
				是为了不依赖 callMethod —— 那条通路目前仍待真机验证，不该再压功能上去。
			-->
			<view class="chart-wrap">
				<view class="chart-back" :class="{ off: crumbs.length <= 1 }" @click="backLayer">
					<text class="chart-back-t">‹ {{ backLabel }}</text>
				</view>
				<!-- 壳开关（v26）：两个壳读同一份 chartSpec，切过去柱高/标签/点击落点必须一模一样 -->
				<view class="chart-shell" @click="switchShell">
					<text class="chart-shell-t">{{ shellText }} ｜点击换壳</text>
				</view>
				<!-- v-show 而不是 v-if：#chart-dom 一旦被销毁，echarts 实例就挂在移除节点上，
				     切回来时 getInstanceByDom 拿不到它，而 renderjs 不支持卸载钩子（见下方 679 行那条） -->
				<view v-show="chartShell === 'ec'" class="chart-dom" id="chart-dom" :prop="chartOption" :change:prop="rc.apply"></view>
				<!--
					DOM 壳：零跨层、零视图层依赖。柱高直接吃 toDomBars 算好的百分比 ——
					这里不做任何数学，数学全在 chart.js 里（这样两条壳才能共用第十六组那些断言）。
					点击走 uni 的 @click 直接进 onBar，不经过 callMethod 那条尚未真机验证的通路。
				-->
				<view v-if="chartShell === 'dom'" class="bars-wrap">
					<view class="bars-plot">
						<view v-for="(g, gi) in domBars.grid" :key="'bg' + gi" class="bars-gl" :style="{ bottom: g.pct + '%' }">
							<text class="bars-gt">{{ g.label }}</text>
						</view>
						<view class="bars-base" :style="{ bottom: domBars.baselinePct + '%' }"></view>
						<view class="bars-row">
							<view v-for="(b, bi) in domBars.bars" :key="b.key" class="bars-col" @click="onBar({ i: bi, key: b.key })">
								<view class="bars-bar" :class="{ dim: !b.drillable }" :style="{ bottom: b.bottom + '%', height: b.heightPct + '%' }"></view>
							</view>
						</view>
					</view>
					<view class="bars-labs">
						<view v-for="(b, bi) in domBars.bars" :key="'bl' + b.key" class="bars-cell" @click="onBar({ i: bi, key: b.key })">
							<text class="bars-lb" :style="{ transform: 'rotate(' + domBars.rotate + 'deg)' }">{{ b.label }}</text>
							<!-- DOM 壳没有 tooltip，值就常驻标在标签下面（14.0 对照表里记的它那一项短板） -->
							<text class="bars-vb">{{ b.text }}</text>
						</view>
					</view>
					<text v-if="!domBars.bars.length" class="bars-nil">本层无可画数值</text>
				</view>
			</view>
			<!--
				错误回显故意开两份，因为它们能分开两件不同的事：
				【逻辑层】有字 = chartErr 被写上了 = callMethod 通路可用；
				只有【视图层】有字 = 图那边确实报错了，但回传送不到逻辑层。
				#chart-msg 必须是独立节点，写进 #chart-dom 会把 echarts 的 canvas 清掉。
			-->
			<text v-if="chartErr" class="chart-err">【逻辑层】{{ chartErr }}</text>
			<text class="chart-msg" id="chart-msg"></text>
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
			<text class="tip">跨层能力探针（实测链：v17 逻辑层三个全 undefined + 视图层未回传；v18 对比出“页面级活、组件级死”；v19 已改成页面级）：</text>
			<!--
				这行探针**不依赖 callMethod**，由视图层自己改写，所以它只回答“renderjs 跑没跑”。
				v19 起它额外报 typeof echarts / canvas —— 这是 echarts 在本项目里**第一次真正被求值**，
				之前组件级块里那个 import 从未执行过，所以旧截图不能当“echarts 不兼容”的证据。
				图能不能画 = apply 通不通；点柱子能不能下钻 = callMethod 通不通。两者失败长得不一样，不要归因错。
			-->
			<text class="probe-line" id="page-probe">页面级 renderjs ：未执行</text>
			<text class="tip">v19 读法：探针里 echarts=object 但图空白 → apply/init 的问题（看上方红字）；
				echarts=undefined → import 方式不行，改动态注入 static/echarts.min.js；
				图出来了但点柱子 pickText 不变 → callMethod 送不到（下方「视图层」也会一直是未回传）。</text>
			<text v-for="(v, k) in envRows" :key="'e' + k" class="url">{{ k }} = {{ v }}</text>
		</view>
	</view>
</template>

<!--
	选项式桥接块（v19）。为什么需要它：官方硬约束「$ownerInstance.callMethod() 只能调逻辑层 vue **选项式** 里的
	methods」，而本页主体是 script setup —— 那里根本没有选项式 methods，所以点柱子的回传会静默落空。
	两个 script 块会编译成同一个组件，模块级变量 chartHooks 两边都可见，靠它把视图层事件接回 setup 里的函数。
	若 uni-app 编译器不允许多 script 块并存，构建会直接报错 —— 那也是一条结论。
-->
<script>
/**
 * 视图层 → setup 的桥。setup 侧在首次渲染前赋值；为 null 说明桥没接上，callMethod 到了也会静默丢。
 * ⚠ 它是**模块级单例**：同一页面开多个实例（navigateTo 同一个 lab 两次）时，后初始化的会覆盖前者，
 * 导致前一个实例的柱子回传打到后一个的钩子上。demo 页不会这样用；若将来要复用这个写法，
 * 改成按实例 id 存一个 Map，而不是单变量。
 */
let chartHooks = null

export default {
	methods: {
		onChartPick(i) {
			if (chartHooks && chartHooks.pick) chartHooks.pick(i)
		},
		onChartEnv(v) {
			if (chartHooks && chartHooks.env) chartHooks.env(v)
		},
		onChartErr(m) {
			if (chartHooks && chartHooks.err) chartHooks.err(m)
		}
	}
}
</script>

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
import { buildBar, toEChartsOption, toDomBars, morphState, pickBand, layerGroupId, EMPTY_SPEC } from '@/utils/chart.js'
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
const parseMs = ref(Date.now() - tParse) // 实测：190KB / 3538 行 个位数 ms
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
// ⚠ 声明位置不能往后挪：syncDrill() 在下面就被调一次，而它要清 chartErr。
// 把 ref 留到 ⑤ 段那里去，这一行会直接撞 TDZ（setup 顶部报 ReferenceError，整页挂）。
const chartErr = ref('')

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
	// 换层就清旧错误：以前它一旦写上就永不清除，图都画对了红字还挂着
	chartErr.value = ''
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

/** back 按钮的字：能退就显示目标层名，退不了就明说，不要做成一个按了没反应的哑按钮 */
const backLabel = computed(() =>
	crumbs.value.length > 1 ? crumbs.value[crumbs.value.length - 2] : '已在最上层'
)

/** 退一层。⑤ 段此前没有任何导航入口，滚回 ④ 点面包屑是唯一出路 */
function backLayer() {
	if (crumbs.value.length <= 1) {
		drillMsg.value = `已经在最上层「${drill.current().section.title}」，没有上一层可回`
		return
	}
	markPrev() // 和 goCrumb / onBar 一样要先留痕，否则 morphText 会拿旧层比新层
	drill.back()
	drillMsg.value = `退到「${drill.current().section.title}」——还剩 ${drill.breadcrumb().length} 级，数据仍在内存里，零请求`
	syncDrill()
}

/* ---------------- ⑤ 柱状图（T4.4 / ECharts 壳）---------------- */

/**
 * 图与表共用上面那个 drill 实例，所以这里只需要把当前层转成 spec。
 * 注意 chartSpec 是 computed：curTable 一变就重算，图自动跟面包屑同步。
 * 空态兜底用 chart.js 导出的 EMPTY_SPEC —— 不在这里另写一份，
 * 因为页面里那份少了 x/axisMin，而投影层现在依赖它们（v21）。
 */
const yPick = ref(0)
// ⚠ 两个声明不能往后挪到「壳开关」那一节里去：chartOption 在引用它们，
// 而本页已踩过一次「ref 声明位置靠后、被上面同步求值的 computed 撞 TDZ」（见 244 行那条）。
// 把风险消除在结构上而不是依赖「computed 是惰性的」这个推理。
const chartShell = ref('ec')
const EMPTY_EC_OPTION = { series: [{ type: 'bar', name: '', data: [] }], xAxis: { type: 'category', data: [] }, yAxis: { type: 'value' } }
const yCandidates = computed(() =>
	curTable.value.agg.filter((a) => a.agg === 'sum' || a.agg === 'avg' || a.agg === 'ratio').map((a) => a.name)
)
const chartSpec = computed(() => {
	const cols = yCandidates.value
	try {
		return buildBar(curTable.value, {
			yCol: cols[Math.min(yPick.value, cols.length - 1)],
			childOf: (l) => drill.childOf(l),
			/**
			 * ★ 本层的父身份（v27，分裂补间的对应关系就靠它）。
			 * 取值规则不写在页面里了，提到 chart.js 的 layerGroupId：
			 * 这件事写错了不报错、不崩，只是柱子不再分裂，而断言伸不进这个 computed ——
			 * 判据留在视图层就是留在断言够不着的地方。页面只负责递它手上的 crumbs。
			 */
			groupId: layerGroupId(crumbs.value)
		})
	} catch (e) {
		// 某层真可能没有可画的列（如附录的纯文本表），崩了会整页白屏，比不画图严重
		return { ...EMPTY_SPEC, warnings: [e.message] }
	}
})
const chartOption = computed(() => {
	// DOM 壳模式下直接给空 option。不是性能优化，是**避开一个真实坑**：
	// 下面用 v-show 隐容器（display:none），此时容器宽高为 0，还往里 setOption 会得到一个 0 尺寸 canvas，
	// 切回 echarts 时就要多依赖一次「ResizeObserver 能不能把尺寸补回来」（那条链只有静态截图证据）。
	if (chartShell.value === 'dom') return EMPTY_EC_OPTION
	// 这一层必须自己兜住。chartSpec 的 try/catch 只防了 buildBar 抛错，
	// 而投影函数在**另一个 computed** 里裸调 —— 投影层一抛就是渲染期异常、整页白屏。
	// （v21 自检实测到空表正好走这条路）
	try {
		return toEChartsOption(chartSpec.value)
	} catch (e) {
		// 兜底得是 apply() 认得的结构：它判的是 option.series 存在，给空对象只会换来一句「option 为空」
		return EMPTY_EC_OPTION
	}
})

/*
 * ---------------- 壳开关（v26，T4.5）----------------
 * 为什么现在写它：learn-chart.md 3.2 那句「选型可逆」从 v16 起只是设计意图 —— 备用壳一行也没写过。
 * v25 定了「只做柱状图、折线不做」，DOM 壳唯一致命短板（`<view>` 画不了折线）不存在了。
 * 两个壳读**同一份 chartSpec**，数据层完全共享：切壳时图上的柱高、标签、点击落点都必须一致，
 * 否则就是壳在撒谎（chart.spec.js 第十六组有跨壳交叉断言钉这件事）。
 * ⚠ 这是 demo 页的 A/B 对照开关，不是交付功能；定案后只留一个壳。
 */
const domBars = computed(() => {
	// 与 chartOption 对称：投影必须自己兜住，DOM 壳在逻辑层直接参与渲染，一抛就是白屏
	try {
		return toDomBars(chartSpec.value)
	} catch (e) {
		return { type: 'dom-bar', baselinePct: 0, rotate: 0, y: { name: '', unit: '' }, bars: [], grid: [], meta: null, warnings: [e.message] }
	}
})
function switchShell() {
	markPrev()
	chartShell.value = chartShell.value === 'ec' ? 'dom' : 'ec'
}
/** 对照用的真数字，不拿文档里的估算值充数（节点数是 DOM 壳的主要代价） */
const shellText = computed(() => {
	const n = domBars.value.bars.length
	return chartShell.value === 'ec'
		? `echarts 壳：3 个 script 块 + 跨层序列化 + 视图层产物约 502KB`
		: `DOM 壳：1 个 script 块，${n} 柱 ≈ ${n * 5 + domBars.value.grid.length + 4} 个节点`
})

/** 上一批柱子的实体身份，用来判「能不能逐柱过渡」。只在用户动作前记录 */
const prevKeys = ref([])
// v27 补：光有 key 只能判「同一批实体」，判不出「父子分裂」—— 后者靠 childGroupId
const prevChildGroups = ref([])
function markPrev() {
	const bs = chartSpec.value.bands
	prevKeys.value = bs.map((b) => b.key)
	prevChildGroups.value = bs.map((b) => b.childGroupId || '')
}
const morphText = computed(() => {
	// 四态而不是布尔：以前「换 Y 列导致排序变了」会被归进「实体集变了」，
	// 而实体集明明一模一样 —— 那是错的叙述。v27 又拆出第四态 divide。
	// 文案只说「有资格」不说「一定补间」：补间行为发生在库内，断言测不到，真机也没结账。
	// v28：分裂补间已整体关掉（chart.js 的 MORPH_DIVIDE），所以 divide 那支只能说「对得上」
	// 而不能说「会裂开」—— 库里不裂，页面写裂就是文案说谎。
	const st = morphState(
		{ type: 'bar', bands: prevKeys.value.map((k, i) => ({ key: k, childGroupId: prevChildGroups.value[i] })) },
		chartSpec.value
	)
	return st === 'same'
		? '同批同序 → 有逐柱过渡资格'
		: st === 'reorder'
			? '同批仅换序 → 实体没变'
			: st === 'divide'
				? '父子分裂 → 组身份对得上，但本版刻意不做分裂补间（要整层一致，见 learn-chart 5.6）'
				: '实体集无关 → 只能整层推进'
})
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

/**
 * 图到底在画哪一列，以前得把鼠标移到柱子上看 tooltip 才知道。
 * 而「换 Y 列」在只有一列可画时是个哑按钮（下面的守卫直接 return），
 * 不写这一行就区分不出“按了没生效”和“没得切”。
 */
const yText = computed(() => {
	const cols = yCandidates.value
	const cur = cols[Math.min(yPick.value, cols.length - 1)] || '无'
	return cols.length > 1
		? `Y：${cur}（${(Math.min(yPick.value, cols.length - 1) + 1)}/${cols.length}）`
		: `Y：${cur}（本层只有 ${cols.length} 个可画数值列）`
})

/**
 * 点柱子 —— 载荷是 `{ i, key }` 而不是裸下标。
 * 下标单独用不得：spec 改了到视图层重绘完成之间有个窗口，期间回传的 i 是旧图的，
 * 拿去查新 bands 就是「点杭州、进了宁波」这种不报错的数据错（chart.js 的 pickBand 说透了这条）。
 */
function onBar(payload) {
	const b = pickBand(chartSpec.value.bands, payload)
	// 先取 i 再分支：写成块内 const 而在块外引用的话，命中路径会直接撞 TDZ
	const i = payload && typeof payload === 'object' ? payload.i : payload
	markPrev()
	if (!b) {
		pickText.value = `载荷对不上当前 ${chartSpec.value.bands.length} 根柱（i=${i}），已忽略 —— 图还在重绘`
		return
	}
	pickText.value = `点中「${b.label}」dataIndex=${i}`
	enterLayer(b.label, b.periods > 1 ? { period: `${b.periods} 个周次聚合` } : null)
}

/**
 * 壳回传的跨层能力 —— 这几行就是 ECharts 路线的可行性判据（T2.3 矩阵缺的那一行）。
 * v19 改签名：以前收的是 `{logic, view}` 整体，而 logic 那一半本来就该在逻辑层就地取；
 * 现在视图层只回 view，收到就证明 callMethod 通路可用（这本身是第三个待验项，所以显式记一行）。
 */
const env = ref(null)
function onEnvView(view) {
	env.value = {
		logic: {
			document: typeof document,
			window: typeof window,
			requestAnimationFrame: typeof requestAnimationFrame
		},
		view: Object.assign({}, view, { callMethod: '通' })
	}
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
		'视图层 canvas.getContext': n(V.canvas),
		'视图层→逻辑层 callMethod': n(V.callMethod)
	}
})

// 桥接：视图层 callMethod 只能命中选项式 methods（见文件头那个 `<script>` 块），
// 而业务逻辑全在 setup 里，所以把入口函数交给桥。接不上时三个钩子都是空操作，不报错。
chartHooks = {
	pick: (i) => onBar(i),
	env: onEnvView,
	err: (m) => {
		chartErr.value = m
	}
}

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
	页面级 renderjs 壳（v19）。从 bar-chart.vue 组件搬过来，因为真机实测：
	**组件内的 renderjs 块不执行，页面内联的才执行**（v18 对照实验给出的结论）。
	官方文档只说「目前仅支持内联使用」，未解释组件算不算内联 —— 现在有了确切答案：不算。

	职责边界（与已锁前提 1 一致）：这一层只做 DOM / echarts / 事件，**不得出现业务判据**；
	数字、聚合、key 全在 src/utils/chart.js，那边有 97 条断言看着（npm run check:chart）。
-->
<script module="rc" lang="renderjs">
import * as echarts from 'echarts/core'
import { BarChart } from 'echarts/charts'
import { GridComponent, TooltipComponent } from 'echarts/components'
// ★ morph 不是柱状图自带的，它是一个单独注册的 feature。不 use 它，
// option 里写多少 universalTransition 都不会动 —— 与 v21 那个 LegacyGridContainLabel 同坑。
// 依据：node_modules/echarts/lib/export/features.js 导出 installUniversalTransition，
// 它靠 registerUpdateLifecycle('series:beforeupdate') 给 series 打 __universalTransitionEnabled。
import { UniversalTransition } from 'echarts/features'
import { CanvasRenderer } from 'echarts/renderers'

echarts.use([BarChart, GridComponent, TooltipComponent, UniversalTransition, CanvasRenderer])

/** 找出 option 里所有函数字段的路径。逻辑层写的函数到 App 视图层会被静默丢掉 */
function findFns(o, path, acc) {
	path = path || ''
	acc = acc || []
	if (!o || typeof o !== 'object') return acc
	for (const k of Object.keys(o)) {
		const v = o[k]
		if (typeof v === 'function') acc.push(path + '.' + k)
		else if (v && typeof v === 'object') findFns(v, path + '.' + k, acc)
	}
	return acc
}

export default {
	data() {
		return { chart: null }
	},
	mounted() {
		// 1）先写不依赖 callMethod 的 DOM 探针 —— 它是本轮真正要看的证据，不能被后面任何报错挡住
		this.report()
		// 2）再把视图层能力回传逻辑层。送不到也只是探针行空着，不影响第 1 条
		try {
			this.call(this.$ownerInstance, 'onChartEnv', this.envView())
		} catch (e) {}
		// 3）尺寸变化必须重绘，否则 echarts 一直用旧尺寸画 —— 要么留白要么裁切，而且不报错。
		//    两条路盖的不是同一种场景（v21 浏览器实测分出来的）：
		//    · window resize 只管转屏 / 分屏 / 键盘这种**视口**变化；
		//    · 只改外层布局（父级 max-width、字体缩放、兄弟节点增减）时视口没变，
		//      window resize 不触发 —— 实测那时 canvas 保持旧尺寸，图区直接发黑。
		//    所以优先用 ResizeObserver 盯容器本身，window resize 当兜底（旧 webview 可能没这个类）。
		//    监听摘不掉（官方不支持卸载钩子），跟 webview 一起回收；若将来页面改成不销毁的复用容器，这里会变成泄漏点。
		try {
			const el = document.getElementById('chart-dom')
			if (el && typeof ResizeObserver !== 'undefined' && !this.ro) {
				// rAF 合帧：resize 会重排内部节点，不合并的话容易碰出
				// “ResizeObserver loop completed with undelivered notifications” 这条控制台噪声
				this.ro = new ResizeObserver(() => {
					if (this.roRaf) return
					this.roRaf = requestAnimationFrame(() => {
						this.roRaf = 0
						try {
							if (this.chart) this.chart.resize()
						} catch (e) {}
					})
				})
				this.ro.observe(el)
			}
			if (typeof window !== 'undefined' && window.addEventListener && !this.onResize) {
				this.onResize = () => {
					try {
						if (this.chart) this.chart.resize()
					} catch (e) {}
				}
				window.addEventListener('resize', this.onResize)
			}
		} catch (e) {}
		// 4）首次绘图两条路都试：页面级 renderjs 相当于 mixin 可能直接读到 chartOption；
		//    读不到就等 :change:prop。两条路失败表现一样（图空白），所以多一条不花钱的保险
		try {
			if (this.chartOption) this.apply(this.chartOption, null, this.$ownerInstance)
		} catch ( e) {}
	},
	/**
	 * 注意：官方明写 renderjs **不支持 beforeDestroy/destroyed/beforeUnmount/unmounted**，
	 * 所以不能在这里写 dispose。图表随 webview 销毁一起回收。
	 */
	methods: {
		envView() {
			let canvas = 'n/a'
			try {
				canvas = typeof document.createElement('canvas').getContext
			} catch (e) {
				canvas = 'throw:' + e.message
			}
			return {
				document: typeof document,
				window: typeof window,
				raf: typeof requestAnimationFrame,
				echarts: typeof echarts,
				canvas: canvas
			}
		},
		/** 探针直写 DOM，不走 callMethod —— 否则“送不到”与“没跑”又混在一起了 */
		report() {
			try {
				const v = this.envView()
				const el = document.getElementById('page-probe')
				const text = '页面级 renderjs ：已执行（document=' + v.document + ', echarts=' + v.echarts + ', canvas=' + v.canvas + '）'
				if (el) el.textContent = text
			} catch (e) {}
		},
		/** callMethod 只支持目标端的**选项式** methods，而本页是 script setup，所以靠下面的 chartHooks 桥接 */
		call(ownerInstance, name, arg) {
			const oi = ownerInstance || this.$ownerInstance
			if (oi && typeof oi.callMethod === 'function') oi.callMethod(name, arg)
		},
		/**
		 * 错误文本**绝不能写进 #chart-dom** —— 那是 echarts 的挂载容器。
		 * 一次 textContent 赋值会把它内部的 canvas 节点整体清掉，而 this.chart 仍指向
		 * 那个已被移出文档的实例，之后每次 setOption 都是画在空气里 —— 图再也回不来。
		 * v21 自检前它一直这么写着，而且只在出错时触发，所以平时看不出来。
		 */
		err(msg) {
			try {
				const el = document.getElementById('chart-msg')
				if (el) el.textContent = '【视图层】' + msg
			} catch (e) {}
			this.call(null, 'onChartErr', msg)
		},
		apply(option, oldVal, ownerInstance) {
			const el = document.getElementById('chart-dom')
			if (!el || !option || !option.series) {
				this.err('容器或 option 为空，无法绘图')
				return
			}
			if (!this.chart) {
				try {
					// 同一个 DOM 上已有实例就复用：重复 init 会 warn 并泄漏一个看不见的实例
					this.chart = echarts.getInstanceByDom(el) || echarts.init(el)
				} catch (e) {
					this.err('echarts.init 失败：' + e.message)
					return
				}
				this.chart.on('click', (p) => {
					if (!p) return
					const d = p.data && typeof p.data === 'object' ? p.data : {}
					// 回传 itemId 为主、下标为辅：图没来得及重绘时，单靠下标会跳到另一条数据上
					// （接收端是 chart.js 的 pickBand，它优先认 key）
					this.call(ownerInstance, 'onChartPick', {
						i: typeof p.dataIndex === 'number' ? p.dataIndex : -1,
						key: d.itemId != null ? d.itemId : p.name || ''
					})
				})
			}
			// formatter 必须挂在这一层：它在逻辑层会被序列化丢掉。
			// 顺手反查一次传进来的 option 里有没有漏网的函数 —— App 上不报错，只静默消失。
			const fns = findFns(option)
			if (fns.length) this.err('option 含函数会被丢弃：' + fns.join(', '))
			const opt = JSON.parse(JSON.stringify(option))
			// 合并而不是整块覆盖：tooltip 的结构（trigger/axisPointer/confine）属于协议层，
			// 壳只负责把函数挂上去。以前这里硬写一整块，逻辑层的 tooltip 配置会被静默吃掉。
			opt.tooltip = Object.assign({}, option.tooltip || {}, {
				formatter: (ps) => {
					const p = Array.isArray(ps) ? ps[0] : ps
					if (!p) return ''
					// 带 text/unit 的那块数据优先从 params.data 拿 —— 它是 echarts 承诺原样回传的 data item；
					// 拿不到再退回按下标查闭包里的 opt（v21 浏览器实测发现只按下标查时，完成率那列的 tooltip 丢了 %）
					// 取 text 而不是 value+unit 拼：小数位数、千分位、null 写不写 — 都是聚合层的语义（见 chart.js fmtValue）
					const d = p.data && typeof p.data === 'object'
						? p.data
						: ((opt.series[0].data || [])[p.dataIndex] || {})
					return (
						'<b>' + p.name + '</b><br/>' + (p.seriesName || '') + ': ' + (d.text != null ? d.text : p.value) +
						(d.drillable ? '<br/><span style="color:#2e6bff">点击进入下一层</span>' : '')
					)
				}
			})
			/**
			 * 整层替换而不是 merge：下钻换了实体集合时必须把上一层的类目真替掉，
			 * 残在轴上是数据错（v21 定的）。但当年只有 notMerge / merge 两个选项，
			 * 而 merge 会残类目 —— v27 验出来 **replaceMerge 同时给得起两件事**：
			 * 组件整层重建（类目不残留），而实例还在，分裂补间照样能跑。
			 * 实测数据（H5、逐帧抓 zrender 包围盒）：merge 与 replaceMerge 两种都出补间，
			 * x 离散度序列前几帧钉在 3（新柱叠在父柱位置上）再涨到 7 —— 那就是分裂的形态；
			 * 如果只是重生，第一帧就会直接是 7。所以这里选 replaceMerge 而不是回退到 merge。
			 */
			try {
				this.chart.setOption(opt, { replaceMerge: ['series', 'xAxis', 'yAxis'] })
			} catch (e) {
				this.err('setOption 失败：' + e.message)
			}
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
/* 一上一下两个盒子：back 条占 1，图区占 2。旧写法这里是 position:relative，再让按钮往上盖 */
.chart-wrap {
	display: flex;
	flex-direction: column;
}
/*
	back 按钮现在是正常流里的一条，不再压在 canvas 上。
	拆掉的是绝对定位：那样一来它可不可见取决于 z-index 能不能盖过 echarts 插进去的
	DOM，而这只有静态证据（原生组件不吃 z-index 那条限制倒是不相关，因为这里本来就是 webview）。
	align-self 是为了收缩到内容宽度：flex column 里子项默认 stretch，不写它会占满整行，
	看着就像一条蓝横杆。
*/
.chart-back {
	align-self: flex-start;
	margin-bottom: 8rpx;
	padding: 6rpx 16rpx;
	border-radius: 8rpx;
	background: rgba(46, 107, 255, 0.9);
}
.chart-back.off {
	background: rgba(120, 126, 138, 0.7);
}
.chart-back-t {
	font-size: 22rpx;
	color: #fff;
}
/* echarts 必须有显式高度，否则容器高度为 0，init 不报错但画不出来 —— 这会被误判成“echarts 不起作用” */
.chart-dom {
	width: 100%;
	height: 420rpx;
	margin-bottom: 12rpx;
	font-size: 20rpx;
	color: #b45309;
}
/* ---------------- DOM 壳样式（v26，T4.5 的 A/B 对照）---------------- */
/*
	总高与 .chart-dom 对齐（300 + 108 ≈ 420rpx）：两个壳换着看时图区不能跳，
	否则「切壳后长得不一样」会被误读成数据不一致，而不是布局差异。
	DOM 壳的轴标签是**浮在网格线左端**的，不像 echarts 在左侧留一列轴 ——
	这是自绘换来的边距，也是对眼核对两个壳时唯一需要记住的位置差。
*/
.chart-shell {
	align-self: flex-start;
	margin-bottom: 8rpx;
	padding: 4rpx 12rpx;
	border-radius: 8rpx;
	background: rgba(120, 126, 138, 0.16);
}
.chart-shell-t {
	font-size: 18rpx;
	color: #475569;
}
.bars-wrap {
	width: 100%;
	margin-bottom: 12rpx;
}
.bars-plot {
	position: relative;
	height: 300rpx;
	border-left: 1rpx solid #e2e8f0;
}
.bars-gl {
	position: absolute;
	left: 0;
	right: 0;
	border-top: 1rpx dashed #eef2f7;
}
.bars-gt {
	position: absolute;
	left: 0;
	top: -18rpx;
	font-size: 16rpx;
	color: #94a3b8;
}
.bars-base {
	position: absolute;
	left: 0;
	right: 0;
	border-top: 1rpx solid #cbd5e1;
}
.bars-row {
	position: absolute;
	left: 0;
	right: 0;
	top: 0;
	bottom: 0;
	display: flex;
	flex-direction: row;
	align-items: stretch;
}
.bars-col {
	flex: 1;
	position: relative;
}
.bars-bar {
	position: absolute;
	left: 22%;
	width: 56%;
	background: #2e6bff;
	border-radius: 4rpx 4rpx 0 0;
}
.bars-bar.dim {
	/*
	 * 以前这里是 `opacity: .55`，而 echarts 壳的对应物是个没人读的 hl 死键 ——
	 * 同一个事实在两个壳上长得不一样（v26 的跨壳一致性）。v27 统一成描边：
	 * 分裂动画期间透明度必须留给库自己算（clone 靠 1-(1-α)^(1/N) 还原叠加色）。
	 */
	border: 1rpx dashed #b9c4d6;
}
.bars-labs {
	display: flex;
	flex-direction: row;
	align-items: flex-start;
	height: 108rpx;
}
.bars-cell {
	flex: 1;
	display: flex;
	flex-direction: column;
	align-items: center;
	overflow: hidden;
}
.bars-lb {
	font-size: 18rpx;
	color: #475569;
	white-space: nowrap;
	transform-origin: center top;
}
.bars-vb {
	margin-top: 2rpx;
	font-size: 16rpx;
	color: #2e6bff;
	white-space: nowrap;
}
.bars-nil {
	display: block;
	font-size: 20rpx;
	color: #94a3b8;
}
.chart-err {
	display: block;
	font-size: 20rpx;
	color: #b91c1c;
	background: #fee2e2;
	padding: 6rpx 10rpx;
	margin-bottom: 10rpx;
}
/* 视图层自己写的错误行，平时空着。它与 .chart-err 分色，就是为了在截图里一眼看出
   是「报错了但回传不通」还是「报错且通路好」 */
.chart-msg {
	display: block;
	font-size: 20rpx;
	color: #b91c1c;
	background: #fff1f2;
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
/* 当前层没得切时的灰态：仍能点（点了什么都不会发生），但外观先说清 */
.btn.dim {
	opacity: 0.45;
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
