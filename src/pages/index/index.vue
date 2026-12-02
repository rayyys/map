<template>
	<view class="chat-page">
		<!--
			实验台入口：置顶常驻。
			原先放在开场白里，只有 22rpx 一行蓝字，消息一多就被顶上去 —— 真机上找不到。
			放在 scroll-view **外面**才能不随消息滚动，开关 SHOW_LAB_ENTRY 在 config.js，发正式包一行关掉。
		-->
		<navigator v-if="SHOW_LAB_ENTRY" class="lab-bar" url="/pages/lab/lab" open-type="navigate">
			<text class="lab-bar-t">实验台 · 内部验证页</text>
			<text class="lab-bar-s">⑤ 下钻柱状图 / 三家唤起 / 断言集</text>
			<text class="lab-bar-a">›</text>
		</navigator>
		<!--
			试验台 lab2：基于 Markdown 解析的柱状图下钻（uni-echarts 路线）。
			与上面那条同构不同色 —— 两条入口并存是因为它们是同一个约定的两套壳，
			需要有人对照着看；开关同样在 config.js（发正式包一行关掉）。
		-->
		<navigator v-if="SHOW_LAB2_ENTRY" class="lab-bar lab-bar-alt" url="/pages/lab2/lab2" open-type="navigate">
			<text class="lab-bar-t">试验台 lab2 · MD 下钻图</text>
			<text class="lab-bar-s">Markdown → 扁平 rows → 三级柱状图下钻</text>
			<text class="lab-bar-a">›</text>
		</navigator>
		<!-- 消息列表 -->
		<scroll-view
			class="msg-list"
			scroll-y
			:scroll-into-view="'msg-' + (messages.length - 1)"
			:scroll-with-animation="true"
		>
			<view class="msg-list-inner">
				<!-- 开场白 -->
				<view class="welcome">
					<!-- <text class="welcome-title">AI 出行助手</text> -->
					<text class="welcome-sub">问问去哪儿，回复里会嵌入地图，点击直达百度地图 App</text>
				</view>

				<view
					v-for="(m, idx) in messages"
					:key="m.id"
					:id="'msg-' + idx"
					class="msg-row"
					:class="m.role"
				>
					<view v-if="m.role === 'ai'" class="avatar">
						<image class="avatar-img" src="/static/deepseek.svg" mode="aspectFill" />
					</view>
					<view class="bubble" :class="m.role">
						<text class="bubble-text">{{ m.content }}</text>
						<!-- 打字中光标 -->
						<text v-if="m.typing" class="cursor">▍</text>
						<!-- 地图卡片：流式文本输出结束后出现 -->
						<map-card
							v-if="m.poi && !m.typing"
							:poi="m.poi"
							:default-mode="m.mode || 'driving'"
							:static-map-url="m.staticMapUrl || ''"
							:origin="m.origin || null"
						/>
					</view>
				</view>

				<!-- AI 思考中 -->
				<view v-if="thinking" :id="'msg-' + messages.length" class="msg-row ai">
					<view class="avatar">
						<image class="avatar-img" src="/static/deepseek.svg" mode="aspectFill" />
					</view>
					<view class="bubble ai thinking-bubble">
						<view class="dots"><view class="dot"></view><view class="dot"></view><view class="dot"></view></view>
					</view>
				</view>
			</view>
		</scroll-view>

		<!-- 快捷提问 -->
		<scroll-view class="chips-bar" scroll-x v-if="!thinking">
			<view class="chip" v-for="c in chips" :key="c" @click="send(c)">
				<text>{{ c }}</text>
			</view>
		</scroll-view>

		<!-- 输入栏 -->
		<view class="input-bar">
			<input
				class="input"
				v-model="draft"
				:disabled="thinking"
				:adjust-position="true"
				placeholder="想去哪儿？例如：怎么去故宫"
				confirm-type="send"
				@confirm="send(draft)"
			/>
			<view class="send-btn" :class="{ disabled: !draft.trim() || thinking }" @click="send(draft)">
				<text>发送</text>
			</view>
		</view>
	</view>
</template>

<script setup>
import { ref, nextTick } from 'vue'
import { askAI, chunkify } from '@/utils/ai.js'
import { SHOW_LAB_ENTRY, SHOW_LAB2_ENTRY } from '@/config.js'

const messages = ref([])
const draft = ref('')
const thinking = ref(false)
const chips = ['怎么去故宫', '从济南到青岛', '我想坐公交去颐和园', '导航到三里屯太古里']

let uid = 0

function send(text) {
	const content = (text || '').trim()
	if (!content || thinking.value) return
	draft.value = ''
	messages.value.push({ id: uid++, role: 'user', type: 'text', content })
	reply(content)
}

function reply(question) {
	thinking.value = true
	// 多轮上下文：最近 6 条（去掉刚入列的当前提问）
	const history = messages.value
		.filter(m => (m.role === 'user' || m.role === 'ai') && m.content)
		.slice(0, -1)
		.slice(-6)
		.map(m => ({ role: m.role, content: m.content }))

	askAI(question, history).then(({ text, poi, origin, mode, staticMapUrl, error }) => {
		thinking.value = false
		messages.value.push({
			id: uid++,
			role: 'ai',
			type: 'text',
			content: '',
			typing: true,
			poi,
			origin,
			mode,
			staticMapUrl
		})
		const msg = messages.value[messages.value.length - 1]
		const full = error || text

		// 打字机流式输出
		const chunks = chunkify(full)
		let i = 0
		const timer = setInterval(() => {
			if (i >= chunks.length) {
				clearInterval(timer)
				msg.typing = false
				nextTick(() => scrollToBottom())
				return
			}
			msg.content += chunks[i++]
		}, 40)
	})
}

function scrollToBottom() {
	// scroll-into-view 已自动锚定到最后一条，H5 端兜底再滚一次
	// #ifdef H5
	nextTick(() => {
		const el = document.querySelector('.msg-list')
		if (el) el.scrollTop = el.scrollHeight
	})
	// #endif
}

// 开场白
messages.value.push({
	id: uid++,
	role: 'ai',
	type: 'text',
	content: '你好！我是 AI 出行助手 👋\n试试输入「怎么去故宫」',
	typing: false,
	poi: null
})
</script>

<style scoped>
.chat-page {
	display: flex;
	flex-direction: column;
	height: 100vh;
	background: #f5f6f8;
}
/* 顶部实验台入口条：不参与滚动，所以必须住在 .chat-page 这一层而不是 scroll-view 里 */
.lab-bar {
	display: flex;
	align-items: center;
	padding: 14rpx 24rpx;
	background: #eaf0ff;
	border-bottom: 1rpx solid #cfdcff;
}
.lab-bar-t {
	font-size: 26rpx;
	font-weight: 700;
	color: #2e6bff;
}
.lab-bar-s {
	flex: 1;
	margin-left: 14rpx;
	font-size: 20rpx;
	color: #7d8ba8;
}
.lab-bar-a {
	font-size: 30rpx;
	color: #2e6bff;
}
/* lab2 入口：只改配色与文案，布局复用 .lab-bar —— 两条入口长得不一样容易被当成同一件事 */
.lab-bar-alt {
	background: #eafaf0;
	border-bottom-color: #c9e8d5;
}
.lab-bar-alt .lab-bar-t,
.lab-bar-alt .lab-bar-a {
	color: #0f9d58;
}
.lab-bar-alt .lab-bar-s {
	color: #7ba08b;
}
.msg-list {
	flex: 1;
	overflow: hidden;
}
.msg-list-inner {
	padding: 24rpx 24rpx 40rpx;
}
.welcome {
	display: flex;
	flex-direction: column;
	align-items: center;
	padding: 30rpx 0 40rpx;
}
.welcome-title {
	font-size: 40rpx;
	font-weight: 700;
	color: #222;
}
.welcome-sub {
	font-size: 24rpx;
	color: #999;
	margin-top: 10rpx;
}
.msg-row {
	display: flex;
	margin-bottom: 28rpx;
	align-items: flex-start;
}
.msg-row.user {
	justify-content: flex-end;
}
.avatar {
	width: 64rpx;
	height: 64rpx;
	border-radius: 50%;
	background: #fff;
	display: flex;
	align-items: center;
	justify-content: center;
	margin-right: 16rpx;
	flex-shrink: 0;
	box-shadow: 0 2rpx 8rpx rgba(0, 0, 0, 0.06);
	overflow: hidden;
}
.avatar-img {
	width: 100%;
	height: 100%;
	display: block;
}
.bubble {
	max-width: 78%;
	padding: 20rpx 24rpx;
	border-radius: 18rpx;
	word-break: break-all;
}
.bubble.user {
	background: #2e6bff;
	border-top-right-radius: 4rpx;
}
.bubble.user .bubble-text {
	color: #fff;
}
.bubble.ai {
	background: #fff;
	border-top-left-radius: 4rpx;
	box-shadow: 0 2rpx 8rpx rgba(0, 0, 0, 0.04);
}
.bubble-text {
	font-size: 28rpx;
	color: #222;
	line-height: 1.6;
	white-space: pre-wrap;
}
.cursor {
	color: #2e6bff;
	font-size: 28rpx;
	animation: blink 0.8s infinite;
}
@keyframes blink {
	0%, 100% { opacity: 1; }
	50% { opacity: 0; }
}
.thinking-bubble {
	padding: 26rpx 30rpx;
}
.dots {
	display: flex;
	gap: 10rpx;
}
.dot {
	width: 14rpx;
	height: 14rpx;
	border-radius: 50%;
	background: #c4cdd8;
	animation: bounce 1.2s infinite;
}
.dot:nth-child(2) { animation-delay: 0.2s; }
.dot:nth-child(3) { animation-delay: 0.4s; }
@keyframes bounce {
	0%, 60%, 100% { transform: translateY(0); opacity: 0.5; }
	30% { transform: translateY(-10rpx); opacity: 1; }
}
.chips-bar {
	white-space: nowrap;
	padding: 12rpx 24rpx;
	background: transparent;
}
.chip {
	display: inline-flex;
	align-items: center;
	background: #fff;
	border: 1rpx solid #e3e8ef;
	border-radius: 30rpx;
	padding: 10rpx 26rpx;
	margin-right: 16rpx;
}
.chip text {
	font-size: 24rpx;
	color: #2e6bff;
}
.input-bar {
	display: flex;
	align-items: center;
	padding: 16rpx 24rpx;
	padding-bottom: calc(16rpx + env(safe-area-inset-bottom));
	background: #fff;
	border-top: 1rpx solid #ececec;
	gap: 16rpx;
}
.input {
	flex: 1;
	background: #f2f4f7;
	border-radius: 36rpx;
	padding: 16rpx 30rpx;
	font-size: 28rpx;
	height: 72rpx;
}
.send-btn {
	background: #2e6bff;
	border-radius: 36rpx;
	padding: 0 36rpx;
	height: 72rpx;
	display: flex;
	align-items: center;
}
.send-btn text {
	color: #fff;
	font-size: 28rpx;
}
.send-btn.disabled {
	background: #b9cdf5;
}
</style>
