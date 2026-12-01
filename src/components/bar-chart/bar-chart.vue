<template>
	<!--
		柱状图渲染壳（阶段 3，选型 ECharts）

		结构刻意分成两块 script，这是 uni-app App 端用 DOM 库的唯一官方出路：
		1. 下面的 <script module lang="renderjs"> 跑在**视图层**（app-vue 是 webview，有真 DOM），
		   ECharts 在那里 init。逻辑层（上面的 setup / 本组件选项式）没有 document，碰不到 DOM。
		2. 组件本身用**选项式**而非 script setup —— uni-app renderjs 文档明确写了
		   「vue3 项目不支持 setup script 用法」。引用方（lab.vue）仍是 script setup，
		   两者能否共存由本文件的构建结果判定，属实测项。
		3. 逻辑层 → 视图层只能靠 :prop 序列化传值，所以 option 必须 JSON-safe
		   （含函数的字段会在这里被静默丢掉，chart.spec.js 有一条断言专门钉它）。
	-->
	<view class="bc">
		<view class="bc-dom" :prop="option" :change:prop="bc.apply"></view>
		<text v-if="err" class="bc-err">{{ err }}</text>
	</view>
</template>

<script module="bc" lang="renderjs">
/**
 * 视图层：真正持有 DOM 与 ECharts 实例的一层。
 * 官方建议大型库用动态 script 注入；这里先走 import（vite 会打进视图层 chunk），
 * 若真机上出现「视图层体积超标 / echarts 未定义」就改成注入 ./static/echarts.min.js。
 */
import * as echarts from 'echarts/core'
import { BarChart } from 'echarts/charts'
import { GridComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'

echarts.use([BarChart, GridComponent, TooltipComponent, CanvasRenderer])

/** 找出 option 里所有函数字段的路径。逻辑层写的函数到 App 视图层会变成 undefined */
function findFns(o, path = '', acc = []) {
	if (!o || typeof o !== 'object') return acc
	for (const k of Object.keys(o)) {
		const v = o[k]
		if (typeof v === 'function') acc.push(`${path}.${k}`)
		else if (v && typeof v === 'object') findFns(v, `${path}.${k}`, acc)
	}
	return acc
}

export default {
	data() {
		return { chart: null }
	},
	mounted() {
		// 把两层的真实能力回传逻辑层 —— 这就是 ECharts 可行性判据，别靠文档推断
		this.$ownerInstance.callMethod('onEnv', {
			view: {
				document: typeof document,
				window: typeof window,
				raf: typeof requestAnimationFrame,
				echarts: typeof echarts,
				canvas: (() => {
					try {
						return typeof document.createElement('canvas').getContext
					} catch (e) {
						return 'throw:' + e.message
					}
				})()
			}
		})
		if (this.option) this.apply(this.option)
	},
	beforeUnmount() {
		if (this.chart) this.chart.dispose()
	},
	methods: {
		apply(option) {
			const el = this.$el && this.$el.querySelector('.bc-dom')
			if (!el || !option || !option.series) return
			if (!this.chart) {
				try {
					this.chart = echarts.init(el)
				} catch (e) {
					this.$ownerInstance.callMethod('onErr', 'init 失败：' + e.message)
					return
				}
				this.chart.on('click', (p) => {
					// 下钻的 dataIndex 就是选 ECharts 买到的东西：不用自己写命中测试
					if (p && typeof p.dataIndex === 'number') {
						this.$ownerInstance.callMethod('pick', p.dataIndex)
					}
				})
			}
			// formatter 必须挂在这一层：它在逻辑层会被序列化丢掉。
			// 顺手反查一次传进来的 option 里有没有漏网的函数 —— App 上它不会报错，只会静默消失。
			const fns = findFns(option)
			if (fns.length) this.$ownerInstance.callMethod('onErr', 'option 含函数会被丢弃：' + fns.join(', '))
			const opt = JSON.parse(JSON.stringify(option))
			opt.tooltip = {
				trigger: 'axis',
				axisPointer: { type: 'shadow' },
				formatter: (ps) => {
					const p = Array.isArray(ps) ? ps[0] : ps
					if (!p) return ''
					const d = (opt.series[0].data && opt.series[0].data[p.dataIndex]) || {}
					return (
						`<b>${p.name}</b><br/>${p.seriesName}: ${p.value}` +
						(d.drillable ? '<br/><span style="color:#2e6bff">点击进入下一层</span>' : '')
					)
				}
			}
			// notMerge=true：下钻换了实体集合，必须整图替换。
			// 留着 merge 会让上一层的类目残留在轴上 —— 那是数据错，不是显示瑕疵。
			this.chart.setOption(opt, true)
		},
		resize() {
			if (this.chart) this.chart.resize()
		}
	}
}
</script>

<script>
export default {
	name: 'bar-chart',
	props: {
		option: { type: Object, default: null }
	},
	emits: ['pick', 'env'],
	data() {
		return { err: '' }
	},
	methods: {
		pick(i) {
			this.$emit('pick', i)
		},
		onErr(m) {
			this.err = m
		},
		onEnv(view) {
			// 逻辑层自己的这份与视图层那份要放在一起看，差值就是 renderjs 的价值。
			// typeof 对未声明的全局标识符是安全的，不需要 eval
			this.$emit('env', {
				logic: {
					document: typeof document,
					window: typeof window,
					requestAnimationFrame: typeof requestAnimationFrame
				},
				view
			})
		}
	}
}
</script>

<style scoped>
.bc {
	width: 100%;
}
.bc-dom {
	width: 100%;
	height: 420rpx;
}
.bc-err {
	display: block;
	font-size: 20rpx;
	color: #e33;
}
</style>
