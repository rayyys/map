import { API_BASE } from '@/config.js'

/**
 * AI 对话接入层
 *
 * App 端（#ifndef H5）：uniCloud 云对象 chat（部署在阿里云服务空间），
 *   走 uniCloud 内部通道，不需要自建域名/HTTPS/防火墙，真机开箱即用。
 * H5 端（#ifdef H5）：仍请求本地薄后端 server/index.js（npm run server），
 *   用于浏览器开发预览；CLI 项目的 H5 端接 uniCloud 需额外跨域配置，暂不切。
 *
 * 地图卡片是否出现的唯一开关 = 云端模型是否调用 search_poi / search_route 工具（"适时嵌入"由模型判断）。
 * search_route 场景额外返回 origin（出发地 BD09 坐标），卡片会标起点并随跳转下发。
 */

// #ifndef H5
let chatObj = null
function getChatObj() {
	// customUI: true 关闭 uniCloud 客户端 SDK 自带的统一 UI（App 端默认弹大 loading/错误弹框），
	// 等待态由页面自身的“思考中”气泡呈现，错误由 ai.js 捕获后写入聊天气泡
	if (!chatObj) chatObj = uniCloud.importObject('chat', { customUI: true })
	return chatObj
}
// #endif

/**
 * 请求一次回复
 * @param {String} question 用户输入
 * @param {Array<{role:'user'|'ai', content:String}>} history 最近几轮对话（用于多轮上下文）
 * @returns {Promise<{ text:String, poi:Object|null, origin:Object|null, mode:String, staticMapUrl:String, error?:String }>}
 */
export async function askAI(question, history = []) {
	// #ifdef H5
	try {
		const res = await uni.request({
			url: `${API_BASE}/api/chat`,
			method: 'POST',
			data: { question, history },
			header: { 'Content-Type': 'application/json' },
			timeout: 35000
		})
		const body = res.data || {}
		if (res.statusCode !== 200) {
			return { text: '', poi: null, origin: null, mode: 'driving', staticMapUrl: '', error: body.error || `后端返回 ${res.statusCode}` }
		}
		return {
			text: body.text || '',
			poi: body.poi || null,
			origin: body.origin || null,
			mode: body.mode || 'driving',
			staticMapUrl: body.staticMapUrl || ''
		}
	} catch (e) {
		return {
			text: '',
			poi: null,
			origin: null,
			mode: 'driving',
			staticMapUrl: '',
			error: '连不上本地后端，请确认已运行 npm run server'
		}
	}
	// #endif

	// #ifndef H5
	try {
		const res = await getChatObj().chat(question, history)
		if (res && res.error) {
			return { text: '', poi: null, origin: null, mode: 'driving', staticMapUrl: '', error: res.error }
		}
		return {
			text: res.text || '',
			poi: res.poi || null,
			origin: res.origin || null,
			mode: res.mode || 'driving',
			staticMapUrl: res.staticMapUrl || ''
		}
	} catch (e) {
		return {
			text: '',
			poi: null,
			origin: null,
			mode: 'driving',
			staticMapUrl: '',
			error: '云函数调用失败：' + (e.message || e.errMsg || '请检查 uniCloud 服务空间是否关联、chat 云对象是否已上传')
		}
	}
	// #endif
}

/** 把完整回复切成小片段，供前端打字机逐段输出 */
export function chunkify(fullText) {
	const chars = (fullText || '').split('')
	const parts = []
	let i = 0
	while (i < chars.length) {
		const size = 2 + Math.floor(Math.random() * 3)
		parts.push(chars.slice(i, i + size).join(''))
		i += size
	}
	return parts
}
