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
			<view class="btn" @click="showSheet"><text>uni.showActionSheet</text></view>
			<text v-for="(it, i) in sheetItems" :key="'s' + i" class="url">{{ i + 1 }}. {{ it }}</text>
		</view>
	</view>
</template>

<script setup>
/**
 * 实验专用页，不属于交付物。
 * 目的：把「只有前端能验证的事实」跑成可截图的证据（docs/todo-v3.md 阶段 1、2）。
 * 现有 chat 链路与 mapJump.js 不受本页影响。
 */
import { ref } from 'vue'
import { run as runSpecFn } from '@/utils/__tests__/transform.spec.js'
import { PROVIDERS, buildSheetItems } from '@/utils/providers.js'

/** 测试 POI：BD09 坐标，正式链路由后端下发，这里手填一个杭州样本即可 */
const TEST_POI = { name: '杭州西湖', lng: 120.155, lat: 30.246 }
const TEST_ORIGIN = { name: '杭州东站', lng: 120.212, lat: 30.290 }
const TEST_MODE = 'driving'

const providers = ref(PROVIDERS)
const specResults = ref([])
const specSummary = ref('')
const urls = ref({})
const sheetItems = ref(buildSheetItems('baidu'))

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
</style>
