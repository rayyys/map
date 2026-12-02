<template>
	<view class="drill-chart">
		<!--
			工具条（用户第 4 步要求的「组件顶部返回上一级按钮」）。
			两种形态：非根层级给一个能点的胶囊；根层级不显示按钮，只留一句提示 ——
			因为「已在顶层」的灰按钮点了没反应，比不画更容易被当成 bug（lab 页 ⑤ 段走的是灰态，
			这里按用户规范走「仅非根层级显示」）。
		-->
		<view class="dc-bar">
			<view v-if="!isRoot" class="dc-back" @click="back">
				<text class="dc-back-t">‹ 返回上一级</text>
			</view>
			<text v-else class="dc-tip">点柱子进入下一层</text>
			<!-- 面包屑：既是路径栈的可视化，也是「跳回任意一层」的入口（goTo），移动端滚回顶上再点不现实 -->
			<scroll-view class="dc-crumb" scroll-x :show-scrollbar="false">
				<view class="dc-crumb-row">
					<view
						v-for="(c, i) in breadcrumb"
						:key="i"
						class="dc-crumb-item"
						:class="{ current: i === breadcrumb.length - 1 }"
						@click="jump(i)"
					>
						<text class="dc-crumb-t">{{ c }}</text>
					</view>
				</view>
			</scroll-view>
		</view>

		<!--
			⚠ 图表容器必须有**明确宽高**（用户第 4 步的跨端兼容要求，也是最容易踩的一条）：
			ECharts 拿不到高度时不会报错，只是画一张 0 高的空白 —— H5 端父容器没高度就是这个现象，
			App 端 canvas 组件尺寸靠布局算，同理。所以这里 `height` 由 prop 显式给死（默认 400px），
			不用百分比高度（百分比要一路 parent 都有高度，页面里嵌套两层就塌成 0）。
		-->
		<view class="dc-canvas" :style="{ height: canvasHeight }">
			<!--
				`custom-style` 给组件自己那个 <view> 打满 100%：它内部是
				`<view class="uni-echarts"><canvas style="width:100%;height:100%"/></view>`，
				外层不给尺寸，canvas 的 100% 就是 0。
			-->
			<uni-echarts
				ref="chartRef"
				:option="chartOption"
				custom-style="width:100%;height:100%"
				@click="onBarClick"
				@inited="onInited"
			></uni-echarts>
		</view>

		<!--
			状态行：把「点下去发生了什么」写在图上而不是只 console.log。
			移动端没有控制台，点了没反应 + 没有解释 = 用户判定功能坏了。
		-->
		<view class="dc-foot">
			<text class="dc-msg" :class="{ warn: !!msg.warn }">{{ msg.text || `本层 ${currentData.length} 个实体 · ${matchedByText}` }}</text>
			<text v-if="hint" class="dc-hint">{{ hint }}</text>
		</view>
	</view>
</template>

<script setup>
/**
 * DrillChart.vue — 可下钻柱状图组件（试验台 lab2 第 4 步交付）
 *
 * 三件事在本组件里做完，别的都推给 composable：
 *   1. 引入 uni-echarts 并把 currentData 投影成 option（`toBarOption` 干的）；
 *   2. 绑 echarts 的 click → 命中哪根柱 → `drillDown`；
 *   3. 组件卸载时 dispose（用户规范第 2 条）。
 *
 * ⚠ 为什么这个组件能成立，而 lab 页的 ⑤ 段非要把 echarts 写进页面内联 renderjs：
 * uni-echarts 不走 renderjs，它用 `<canvas>` + `uni.createCanvasContext` 把 echarts 的绘图指令
 * 桥接出去，**echarts 实例始终待在逻辑层**。于是：
 *   - 「组件化」可行：renderjs 块放进子组件会被编译器静默忽略，这条路上没有那个限制；
 *   - option 里可以带函数（formatter / animationDelay）：没有「逻辑层 → 视图层」序列化那一刀；
 *   - 卸载钩子可用：renderjs 明确不支持 beforeUnmount/unmounted，而这里就是普通的 Vue 组件生命周期。
 * 代价也照实说：绘图能力受 uni 老版 canvas API 的天花板限制，且 `echarts.setPlatformAPI` 是**全局副作用**
 * （它把 createCanvas 换成了 UniCanvas，同一逻辑层里别用 DOM 版 echarts）。详见 docs/learn-drill2.md。
 *
 * ⚠ uni-echarts 用 `inject` 拿 echarts 库，不 provide 就得到一个「不报错的空白图」——
 * 所以本文件里 `provideEcharts(echarts)` 这一行是必需的，不是可选优化。
 * （官方还有个 vite 插件能自动注入，但那是 AST 改写，依赖它等于把这一行藏进构建配置里；
 * 显式写出来更好：读代码的人一眼知道这个组件跟 echarts 的关系。）
 */
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
// 按需引入：只装柱状图用得着的那几件，别 import 'echarts'（那是全量 ~1MB）
import * as echarts from 'echarts/core'
import { BarChart } from 'echarts/charts'
import { GridComponent, TooltipComponent } from 'echarts/components'
// UniversalTransition 是「配置写了但画面不动」的经典来源：option 里的 universalTransition
// 只有注册了这个 feature 才生效（v27 踩过：漏注册 = 静默无效），所以哪怕默认不开 morph 也要 import
import { UniversalTransition } from 'echarts/features'
import { CanvasRenderer } from 'echarts/renderers'
import { provideEcharts } from 'uni-echarts/shared'
import UniEcharts from 'uni-echarts'
import { pickBand, toBarOption, useDrillDown } from '@/composables/useDrillDown.js'

echarts.use([BarChart, GridComponent, TooltipComponent, UniversalTransition, CanvasRenderer])
// 关键一行：把 echarts 交给子组件的 inject（见文件头说明）
provideEcharts(echarts)

const props = defineProps({
	/** 扁平行数组：useMarkdownParser().rows，形如 [{ name, value, parent }] */
	rows: { type: Array, default: () => [] },
	/** 根节点名：不传就由 buildTree 从数据里判（「当过爹且不是任何人的儿子」） */
	rootName: { type: String, default: '' },
	/** 图表区高度：写成 prop 是为了让页面能按端调（H5 400px / App 360px 之类） */
	height: { type: String, default: '400px' },
	/** 动画时长 ms。0 = 关掉动画（低端机掉帧时用） */
	duration: { type: Number, default: 420 },
	/** 跨层 morph（一根柱裂成 N 根）。默认关，理由见 useDrillDown.toBarOption */
	morph: { type: Boolean, default: false }
})

const emit = defineEmits(['change', 'drill', 'dispose'])

/** uni-echarts 的实例句柄（组件代理对象，不是 echarts 实例） */
const chartRef = shallowRef(null)

// rootName 用 getter 而不是直接把值传进去：直接传等于在 setup 里抓一次快照，
// 页面后来改了根名，组件里的树不会跟着变（不报错，只是静默用旧根）。
const drill = useDrillDown(() => props.rows, { get rootName() { return props.rootName } })
const { breadcrumb, currentNode, currentData, depth, isRoot, pathStack } = drill

const canvasHeight = computed(() => props.height)

/**
 * 当前层的投影结果。warnings 一并带出来：
 * 「本层 N 个实体取不到数值」这种话必须由数据层说，不能等用户自己数柱子发现少了一根。
 */
const chart = computed(() => toBarOption(currentData.value, { duration: props.duration, morph: props.morph }))
const chartOption = computed(() => chart.value.option)
/**
 * 当前层 + 图上显示的文本（`shown`）合并的一份视图数据。
 * 页面明细表读它而不是自己再 `toFixed` 一遍 —— 图和表印出两个数字时，用户不知道该信谁。
 */
const viewRows = computed(() => currentData.value.map((r, i) => ({ ...r, shown: chart.value.shown[i] })))

/** 底部提示语。刻意只放一句，多行会把图挤下去（容器高度是写死的） */
const msg = ref({ text: '', warn: false })

/** 「这一层是怎么匹配上的」—— exact 与 normalized 必须区分显示，猜上的要说破（learn-drill.md 的旧结论） */
const matchedByText = computed(() => {
	if (currentNode.value.matchedBy === 'root') return '根层级'
	return currentNode.value.matchedBy === 'normalized' ? '名称推断匹配' : '精确匹配'
})

/** 投影层的警告（列数不齐、混杂百分号等）只在真的有时才占一行 */
const hint = computed(() => (chart.value.warnings || []).join(' '))

/**
 * 撤销命中高亮（只在「点了却没进层」时叫）。
 *
 * 为什么需要它：移动端 tap 只有 mouseover、没有 mouseout，被点中的柱子会一直停在
 * emphasis 态。下钻失败时若不主动 downplay，用户看到的就是「一根柱变深了却没进下一层」——
 * 图上任何「已经选中」的暗示都在谎称可下钻（命中色本身已按 drillable 分支，见 toBarOption）。
 * ⚠ dispatchAction 在实例未就绪/已销毁时是**抛** "ECharts is not initialized yet." 的
 * （uni-echarts 的 publicApi 包装，shared-core.js:694），所以必须包 try/catch，
 * 与 onUnmounted 里 dispose 兜底同一条教训。
 */
function clearEmphasis() {
	try {
		chartRef.value.dispatchAction({ type: 'downplay', seriesIndex: 0 })
	} catch (e) {
		// 实例都不在，就没有高亮可撤，这不是错误
	}
}

/**
 * 点击柱子 → 下钻。
 *
 * ⚠ 命中判定不能直接信 `dataIndex`：从数据变了到 canvas 重绘完之间有个窗口，
 * 期间用户点的还是旧图，回传的下标却会被拿去查新数据 —— 于是「点杭州进宁波」，
 * 不报错、不崩，只是数据在说谎。`pickBand` 优先认 itemId（数据身份），
 * 当前层里找不到就返回 null 让 UI 明确拒接，绝不退回按下标猜。
 */
function onBarClick(params) {
	const p = params && typeof params === 'object' ? params : {}
	const item = p.data && typeof p.data === 'object' ? p.data : {}
	// itemId 是 toBarOption 写进 data item 的身份字段；name 是类目轴的标签，两者同值但留两条兜底
	const hit = pickBand(currentData.value, { key: item.itemId != null ? item.itemId : p.name, i: p.dataIndex })
	if (!hit) {
		msg.value = { text: '这次点击没落在我认识的数据上，已拒接（图可能还没重绘完）', warn: true }
		clearEmphasis()
		emit('drill', { ok: false, reason: 'stale', name: p.name })
		return
	}
	enter(hit.name)
}

/**
 * 进一层。表格行点击（页面通过 ref 调进来）与柱子点击共用这一个入口 ——
 * 两个入口一套逻辑，否则早晚会分叉（lab 页 ④⑤ 段同 drill 实例是同一个道理）。
 */
function enter(name) {
	const res = drill.drillDown(name)
	if (res.ok) {
		msg.value = { text: `进入「${res.name}」`, warn: false }
	} else if (res.reason === 'no_child') {
		msg.value = { text: `「${res.name}」在文档里没有下一级表`, warn: true }
	} else if (res.reason === 'loop') {
		msg.value = { text: `「${res.name}」已在路径里，不再往下钻（防回环）`, warn: true }
	} else if (res.reason === 'empty_label') {
		msg.value = { text: '点到的这一格没有名字', warn: true }
	}
	// 没进层就不该留下「已选中」的视觉承诺（原因见 clearEmphasis）
	if (!res.ok) clearEmphasis()
	emit('drill', res)
	return res
}

/** 返回上一级 */
function back() {
	const res = drill.goBack()
	msg.value = res.ok ? { text: `退回「${res.name}」`, warn: false } : { text: '已经在顶层了', warn: true }
	return res
}

/** 点面包屑直接回某层 */
function jump(i) {
	if (i === pathStack.value.length - 1) return
	drill.goTo(i)
	msg.value = { text: `跳到「${breadcrumb.value[breadcrumb.value.length - 1]}」`, warn: false }
}

/** 回顶层（页面重置数据源时用） */
function toRoot() {
	drill.reset()
	msg.value = { text: '已回顶层', warn: false }
}

function onInited() {
	msg.value = { text: '', warn: false }
}

// 数据源换了（换文档 / 换指标列）就退回根：停在「上一份文档的第 3 层」这种状态没有意义，
// 而且新文档里那个名字很可能根本不存在，会让图变成一片空白却不报错。
watch(
	() => props.rows,
	() => {
		if (!isRoot.value) drill.reset()
		msg.value = { text: '数据源已换，回到顶层', warn: false }
	}
)

/** 层级与数据都抛给页面（页面的明细表、统计格都读这一份），避重靠 Vue 的 watch 合帧 */
function publish() {
	emit('change', { data: viewRows.value, path: breadcrumb.value.slice(), depth: depth.value, isRoot: isRoot.value })
}
// 首帧必须主动报一次：watch 是“变了才跑”，而页面在 mount 时就需要当前层数据。
// 不在 setup 里直接 emit —— 那等于在父组件渲染途中改父状态，会撞 “Maximum recursive updates”。
onMounted(publish)
// ⚠ 这里的两个依赖都必须是**纯派生**，不能有一个回头写另一个：
// currentData 初版内部调过 syncRoot() 回写 pathStack，等于「watch 的东西被 watch 的自己改」，
// 加上 publish → 父页面改 layer.value → 重渲染，就直接递归爆栈（实测：数据全对但点了不动）。
// 现在 pathStack 只由 drillDown/goBack/goTo/reset 四个动作改，链路是单向的。
watch([currentData, pathStack], publish)

/**
 * ★ 卸载即销毁（用户规范第 2 条）。
 * uni-echarts 自己在 onBeforeUnmount 里已经 dispose 了，所以这里大概率是空跑 ——
 * 但「依赖第三方组件的清理」和「自己写清楚清理」是两回事：换库、升版本、
 * 或者哪天有人把 dispose 改了，泄漏只会表现为「路由来回切几次后 App 越来越卡」，
 * 极难定位。所以这里做幂等兜底，并且**必须包 try/catch**：
 * 实例已被销毁时它的公共 API 会抛 "ECharts is not initialized yet."，那是正常路径不是错误。
 */
onUnmounted(() => {
	const inst = chartRef.value
	if (!inst) return
	try {
		if (!inst.isDisposed()) inst.dispose()
		emit('dispose', { ok: true })
	} catch (e) {
		emit('dispose', { ok: false, error: e.message })
	}
})

// 页面要能驱动这个组件（明细表点一行 = 点一根柱），但不把整个 drill 状态裸露出去：
// 只给「动作」+ 一个只读快照函数，状态仍由组件自己维护，页面靠 @change 同步显示。
// （用函数而不是 getter：`defineExpose` 的对象在不同 Vue 小版本里对响应式解包的处理不一致，
// 3.5 起不再走 proxyRefs，取属性拿到的东西会从值变成 ref —— 函数调用没有这个变量。）
defineExpose({
	drillDown: enter,
	goBack: back,
	goTo: jump,
	reset: toRoot,
	getState: () => ({ path: breadcrumb.value, depth: depth.value, isRoot: isRoot.value, data: viewRows.value })
})
</script>

<style scoped>
.drill-chart {
	background: #fff;
	border-radius: 16rpx;
	padding: 16rpx;
	box-sizing: border-box;
}
.dc-bar {
	display: flex;
	align-items: center;
	margin-bottom: 12rpx;
}
.dc-back {
	padding: 8rpx 20rpx;
	background: #eaf0ff;
	border: 1rpx solid #cfdcff;
	border-radius: 30rpx;
	flex-shrink: 0;
}
.dc-back:active {
	background: #d9e4ff;
}
.dc-back-t {
	font-size: 24rpx;
	color: #2e6bff;
	font-weight: 600;
}
.dc-tip {
	font-size: 22rpx;
	color: #98a2b3;
	flex-shrink: 0;
}
.dc-crumb {
	flex: 1;
	white-space: nowrap;
	margin-left: 12rpx;
}
.dc-crumb-row {
	display: flex;
	flex-direction: row;
	align-items: center;
}
.dc-crumb-item {
	padding: 4rpx 14rpx;
	border-radius: 20rpx;
	background: #f2f4f7;
	margin-right: 8rpx;
}
.dc-crumb-item.current {
	background: #2e6bff;
}
.dc-crumb-item.current .dc-crumb-t {
	color: #fff;
}
.dc-crumb-t {
	font-size: 22rpx;
	color: #667085;
}
.dc-canvas {
	width: 100%;
	position: relative;
}
.dc-foot {
	display: flex;
	flex-direction: column;
	margin-top: 8rpx;
}
.dc-msg {
	font-size: 22rpx;
	color: #475569;
}
.dc-msg.warn {
	color: #d14343;
}
.dc-hint {
	font-size: 20rpx;
	color: #98a2b3;
	margin-top: 4rpx;
}
</style>
