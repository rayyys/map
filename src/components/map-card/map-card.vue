<template>
	<view class="map-card" @click="onJump">
		<!-- 百度静态图（由后端用服务端 AK 拼好 URL 下发；加载失败时显示占位背景） -->
		<view class="card-map">
			<image
				v-if="mapUrl"
				class="card-map-img"
				:src="mapUrl"
				mode="aspectFill"
				@error="imgError = true"
			/>
			<view v-if="!mapUrl || imgError" class="card-map-ph">
				<text class="card-map-ph-icon">📍</text>
				<text class="card-map-ph-tip">{{ mapUrl ? '静态图加载失败（检查网络/AK权限）' : '后端未配置百度AK，显示占位图' }}</text>
			</view>
			<view class="card-map-badge">
				<text>点击选择地图 ›</text>
			</view>
		</view>

		<view class="card-body">
			<view class="card-info">
				<text v-if="origin" class="card-route">🚩 {{ origin.name }} 出发</text>
				<text class="card-title">{{ poi.name }}</text>
				<text class="card-addr">{{ poi.address }}</text>
			</view>
			<view class="card-actions" @click.stop>
				<view
					v-for="m in modes"
					:key="m.key"
					class="card-mode"
					:class="{ active: m.key === mode }"
					@click="onMode(m.key)"
				>
					<text>{{ m.label }}</text>
				</view>
			</view>
		</view>
	</view>
</template>

<script setup>
import { ref, computed } from 'vue'
// 跳转收编进 provider 注册表（T2.6）：卡片不再直跳百度单家，而是弹层选三家。
// mapJump.js 故意不动也不引用：它是已真机验证过的单家旧链路，
// 三家方案在真机上出问题时，把下面一行换回 openBaiduMap 即可整体回退。
import { openMapPicker } from '@/utils/providers.js'

const props = defineProps({
	poi: { type: Object, required: true },
	defaultMode: { type: String, default: 'driving' },
	// 后端 /api/chat 返回的百度静态图 URL（AK 不出服务端）
	staticMapUrl: { type: String, default: '' },
	// 出发地 { name, lng, lat }（BD09ll），"从A到B"场景由后端下发；为空则百度默认当前位置出发
	origin: { type: Object, default: null }
})

const imgError = ref(false)
const mode = ref(props.defaultMode)

const mapUrl = computed(() => props.staticMapUrl)

const modes = [
	{ key: 'driving', label: '🚗 自驾' },
	{ key: 'transit', label: '🚌 公交' },
	{ key: 'walking', label: '🚶 步行' }
]

// 选定方式后再弹层（T2.6：mode 与 provider 是两个独立维度，点方式不再直接跳）
function onMode(key) {
	mode.value = key
	onJump()
}

function onJump() {
	openMapPicker({ poi: props.poi, mode: mode.value, origin: props.origin })
}
</script>

<style scoped>
.map-card {
	background: #fff;
	border-radius: 14px;
	overflow: hidden;
	box-shadow: 0 2px 12px rgba(0, 0, 0, 0.08);
	margin-top: 16rpx;
	width: 100%;
}
.card-map {
	position: relative;
	height: 280rpx;
	background: #e8f1fb;
}
.card-map-img {
	width: 100%;
	height: 100%;
	display: block;
}
.card-map-ph {
	height: 100%;
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	background: linear-gradient(135deg, #d3e4fb 0%, #b8d4f0 100%);
}
.card-map-ph-icon {
	font-size: 64rpx;
	margin-bottom: 10rpx;
}
.card-map-ph-tip {
	font-size: 22rpx;
	color: #5b7ea6;
	padding: 0 30rpx;
	text-align: center;
}
.card-map-badge {
	position: absolute;
	right: 16rpx;
	bottom: 16rpx;
	/* 不再是百度专属，角标颜色从品牌红改为中性蓝 */
	background: rgba(46, 107, 255, 0.9);
	border-radius: 24rpx;
	padding: 8rpx 22rpx;
}
.card-map-badge text {
	color: #fff;
	font-size: 22rpx;
}
.card-body {
	padding: 20rpx 24rpx 24rpx;
}
.card-info {
	display: flex;
	flex-direction: column;
	margin-bottom: 16rpx;
}
.card-route {
	font-size: 24rpx;
	color: #2e6bff;
	background: #e8f1ff;
	padding: 6rpx 14rpx;
	border-radius: 8rpx;
	margin-bottom: 10rpx;
	align-self: flex-start;
}
.card-title {
	font-size: 30rpx;
	font-weight: 600;
	color: #1a1a1a;
}
.card-addr {
	font-size: 24rpx;
	color: #8a8a8a;
	margin-top: 6rpx;
}
.card-actions {
	display: flex;
	gap: 14rpx;
}
.card-mode {
	flex: 1;
	text-align: center;
	padding: 12rpx 0;
	border-radius: 10rpx;
	background: #f2f4f7;
}
.card-mode text {
	font-size: 24rpx;
	color: #555;
}
.card-mode.active {
	background: #e8f1ff;
}
.card-mode.active text {
	color: #2e6bff;
	font-weight: 600;
}
</style>
