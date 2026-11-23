/**
 * 云对象：chat —— 部署到 uniCloud 阿里云服务空间（no-smoke）
 *
 * 与 server/index.js（本地薄后端）同逻辑：
 *   DeepSeek(Function Calling 判定意图) -> 百度地点检索(BD09) -> 回灌模型生成回复 -> 拼静态图 URL
 * 两种工具：
 *   search_poi   单目的地（"怎么去故宫"）
 *   search_route 起终点（"从济南到青岛"），服务端做两次检索，卡片标两点、跳转带 origin
 * 客户端通过 uniCloud.importObject('chat').chat(question, history) 调用，
 * App 端走 uniCloud 内部通道，不需要域名/HTTPS/防火墙。
 *
 * 密钥优先读云函数环境变量（uniCloud 控制台-函数详情-环境变量），
 * 未配置时回落到下方常量；若代码入库/开源，必须先改用环境变量并清空常量。
 */
'use strict'
const https = require('node:https')

const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || 'sk-68c1dac338ea4a35a42acbc3173166aa'
const DEEPSEEK_BASE = process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com'
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-chat'
const BAIDU_AK = process.env.BAIDU_AK || 'gyYL25R8dHi8TwlgfviAWULuzBtMGe6S'
const DEFAULT_REGION = process.env.DEFAULT_REGION || '全国'
const URI_SRC = process.env.URI_SRC || 'demo.mapchat.app'

// 云函数运行时可能是 Node 16（无全局 fetch），统一用内置 https，兼容 14+，不挑运行时
function requestJson(url, { method = 'GET', headers = {}, body = null, timeout = 25000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const req = https.request({
      hostname: u.hostname,
      path: u.pathname + u.search,
      method,
      headers: body ? { 'Content-Type': 'application/json', ...headers } : headers
    }, res => {
      let raw = ''
      res.on('data', c => { raw += c })
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          try { resolve(JSON.parse(raw)) } catch { resolve(raw) }
        } else {
          reject(new Error(`HTTP_${res.statusCode}|${raw.slice(0, 200)}`))
        }
      })
    })
    req.setTimeout(timeout, () => req.destroy(new Error('上游接口请求超时')))
    req.on('error', reject)
    if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body))
    req.end()
  })
}

const SYSTEM_PROMPT = `你是一个移动端出行助手。系统会自动把检索到的地图卡片（含地点名、地址）渲染给用户，你的文字只是补充，必须极简。规则：
1. 用户想去的单个地点（如"怎么去故宫"）调用 search_poi；关键词用简洁地点名（去掉"怎么去""导航到"等动词），用户没提城市时 city 填"${DEFAULT_REGION}"。
2. 用户同时给出出发地和目的地（如"从济南到青岛"）调用 search_route；两个关键词都提炼成简洁地名，城市没提就填"${DEFAULT_REGION}"。
3. 一次提问最多调用一次工具；闲聊、知识问答等与地点无关的话不要调用工具。
4. 文字回复不超过35个字，一两句话，直接给结论，如"已找到故宫博物院，建议开车前往 📍"或"济南→青岛，建议自驾 📍"。禁止复述地址/经纬度/营业时间等卡片已有信息，禁止解释推理过程，禁止列点。
5. 公交/地铁用 transit，步行用 walking，骑行用 ride，其余用 driving。`

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'search_poi',
      description: '当用户想去某个地方、问路线/导航/地址时调用，检索该地点的精确坐标。',
      parameters: {
        type: 'object',
        properties: {
          keyword: { type: 'string', description: '地点检索关键词，如"故宫""三里屯太古里"，不要带动词' },
          city: { type: 'string', description: `城市名，如"北京""上海"；用户未提及或不确定时填"${DEFAULT_REGION}"` }
        },
        required: ['keyword']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'search_route',
      description: '当用户同时说明了出发地和目的地（如"从济南到青岛"）时调用，检索两地的精确坐标。',
      parameters: {
        type: 'object',
        properties: {
          origin_keyword: { type: 'string', description: '出发地检索关键词，如"济南""趵突泉"' },
          origin_city: { type: 'string', description: `出发地所在城市，如"山东"或具体城市；不确定填"${DEFAULT_REGION}"` },
          dest_keyword: { type: 'string', description: '目的地检索关键词，如"青岛"' },
          dest_city: { type: 'string', description: `目的地所在城市，不确定填"${DEFAULT_REGION}"` }
        },
        required: ['origin_keyword', 'dest_keyword']
      }
    }
  }
]

function detectMode(q) {
  q = q || ''
  return /公交|地铁/.test(q) ? 'transit'
    : /步行|走路/.test(q) ? 'walking'
    : /骑行|骑车/.test(q) ? 'ride' : 'driving'
}

// 两点间大圆距离（km），用于静态图选 zoom
function haversineKm(a, b) {
  const R = 6371, rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLng = (b.lng - a.lng) * rad
  const s = Math.sin(dLat / 2) * Math.sin(dLat / 2)
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2)
  return 2 * R * Math.asin(Math.sqrt(s))
}

async function chatOnce(messages) {
  let json
  try {
    json = await requestJson(`${DEEPSEEK_BASE}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${DEEPSEEK_API_KEY}` },
      body: JSON.stringify({
        model: DEEPSEEK_MODEL,
        messages,
        tools: TOOLS,
        tool_choice: 'auto',
        temperature: 0.7,
        max_tokens: 150
      })
    })
  } catch (e) {
    const m = String(e.message || '')
    const st = m.match(/^HTTP_(\d+)/)
    const status = st && st[1]
    const hint = {
      401: 'API Key 无效，检查云函数环境变量 DEEPSEEK_API_KEY',
      402: 'DeepSeek 账户余额不足，去 platform.deepseek.com 充值',
      429: '触发限流，稍后再试'
    }[status] || ''
    throw new Error(`DeepSeek${status ? ' ' + status : ''} ${hint || m.split('|')[1] || '请求失败'}`)
  }
  return (json.choices && json.choices[0] && json.choices[0].message) || {}
}

async function searchBaiduPoi(keyword, city) {
  if (!BAIDU_AK) return { found: false, region: city || DEFAULT_REGION, keyword, reason: '未配置百度AK' }
  if (!keyword || !String(keyword).trim()) return { found: false, region: city || DEFAULT_REGION, keyword, reason: '检索词为空' }
  const region = city && city.trim() ? city.trim() : DEFAULT_REGION
  const q = new URLSearchParams({
    query: String(keyword).trim(),
    region,
    output: 'json',
    ak: BAIDU_AK,
    scope: 2,
    page_size: 5
  })
  let data
  try {
    data = await requestJson(`https://api.map.baidu.com/place/v2/search?${q}`, { timeout: 10000 })
  } catch (e) {
    return { found: false, region, keyword, reason: '百度检索请求失败' }
  }
  if (data.status !== 0) {
    const hint = {
      20: '服务未开通或 AK 被禁用',
      210: 'IP 白名单校验失败（云函数出口 IP 已变，需调整 AK 白名单）',
      240: 'SN 校验失败',
      401: '超出日配额'
    }[data.status] || data.message || ''
    return { found: false, region, keyword, reason: `百度错误${data.status} ${hint}` }
  }
  const results = data.results || []
  if (!results.length) return { found: false, region, keyword }
  const top = results[0]
  return {
    found: true,
    region,
    keyword,
    count: results.length,
    poi: {
      name: top.name,
      address: top.address || '',
      city: top.city || region,
      area: top.area || '',
      // 百度返回即 BD09ll，静态图与跳转 coord_type=bd09ll 共用此坐标系
      lng: top.location.lng,
      lat: top.location.lat
    }
  }
}

// scale=2 高清档物理像素 = width×2，上限 1024，故宽高不得超过 512
function buildStaticMapUrl(origin, dest) {
  if (!BAIDU_AK || !dest) return ''
  const head = `https://api.map.baidu.com/staticimage/v2?ak=${BAIDU_AK}`
  if (!origin) {
    return `${head}&center=${dest.lng},${dest.lat}&markers=${dest.lng},${dest.lat}&markerStyles=l,A,0xE60A0A&zoom=15&width=480&height=210&scale=2`
  }
  // 起终点两张标：起点蓝、终点红，中心取中点，zoom 按实际距离分档
  const centerLng = ((origin.lng + dest.lng) / 2).toFixed(5)
  const centerLat = ((origin.lat + dest.lat) / 2).toFixed(5)
  const d = haversineKm(origin, dest)
  const zoom = d > 150 ? 7 : d > 50 ? 9 : d > 15 ? 11 : d > 5 ? 12 : 14
  const markers = `${origin.lng},${origin.lat}|${dest.lng},${dest.lat}`
  const styles = 'l,A,0x2E6BFF|l,A,0xE60A0A'
  return `${head}&center=${centerLng},${centerLat}&markers=${encodeURIComponent(markers)}&markerStyles=${encodeURIComponent(styles)}&zoom=${zoom}&width=480&height=210&scale=2`
}

module.exports = {
  async chat(question, history) {
    try {
      question = String(question || '').trim()
      if (!question) return { text: '想问什么呀？', poi: null, origin: null, mode: 'driving', staticMapUrl: '' }
      if (!DEEPSEEK_API_KEY) throw new Error('云函数未配置 DEEPSEEK_API_KEY（控制台环境变量或代码常量）')

      const messages = [{ role: 'system', content: SYSTEM_PROMPT }]
      for (const h of (history || []).slice(-6)) {
        if (h && typeof h.content === 'string' && h.content.trim() && h.role !== 'system') {
          messages.push({ role: h.role === 'ai' ? 'assistant' : h.role, content: h.content })
        }
      }
      messages.push({ role: 'user', content: question })

      let msg = await chatOnce(messages)
      const calls = msg.tool_calls || []
      let poi = null
      let origin = null
      let note = ''
      const mode = detectMode(question)

      if (calls.length) {
        messages.push(msg)
        // 最多消化两次工具调用（search_route 内部会做两次百度检索）
        for (const call of calls.slice(0, 2)) {
          const fname = call.function.name
          let args = {}
          try { args = JSON.parse(call.function.arguments || '{}') } catch { args = {} }

          if (fname === 'search_route') {
            const o = await searchBaiduPoi(args.origin_keyword, args.origin_city)
            const d = await searchBaiduPoi(args.dest_keyword || question, args.dest_city)
            if (d.found) poi = d.poi
            if (o.found) origin = o.poi
            if (!d.found && !o.found) note = o.reason || d.reason || '起终点都未检索到'
            else if (!d.found) note = d.reason || `目的地「${d.keyword}」未检索到`
            else if (!o.found) note = o.reason || `出发地「${o.keyword}」未检索到`
            messages.push({
              role: 'tool',
              tool_call_id: call.id,
              content: JSON.stringify({
                出发地: o.found ? { 名称: o.poi.name, 城市: o.poi.city, 地址: o.poi.address, 坐标_bd09: `${o.poi.lng},${o.poi.lat}` } : { 未找到: true, 检索词: o.keyword, 原因: o.reason || '无结果' },
                目的地: d.found ? { 名称: d.poi.name, 城市: d.poi.city, 地址: d.poi.address, 坐标_bd09: `${d.poi.lng},${d.poi.lat}` } : { 未找到: true, 检索词: d.keyword, 原因: d.reason || '无结果' }
              })
            })
          } else {
            // search_poi（默认走这里）
            const hit = await searchBaiduPoi(args.keyword || question, args.city)
            if (hit.found) poi = hit.poi
            else note = hit.reason || `在「${hit.region}」没检索到「${hit.keyword}」`
            messages.push({
              role: 'tool',
              tool_call_id: call.id,
              content: hit.found
                ? JSON.stringify({ 命中数量: hit.count, 检索城市: hit.region, 地点: poi.name, 地址: poi.address, 经纬度_bd09: `${poi.lng},${poi.lat}` })
                : JSON.stringify({ found: false, 检索城市: hit.region, 检索词: hit.keyword, 原因: note })
            })
          }
        }
        const second = await chatOnce(messages)
        msg = { ...msg, ...second, tool_calls: undefined }
      }

      let text = (msg.content || '').trim()
      if (!text) {
        if (poi && origin) text = `已规划${origin.name}→${poi.name}，建议${{ transit: '乘公交', walking: '步行', ride: '骑行', driving: '自驾' }[mode]} 📍`
        else if (poi) text = `已找到「${poi.name}」📍`
        else text = note || '我在这儿，想去哪儿随时问我～'
      }
      return {
        text,
        poi,
        origin,
        mode,
        staticMapUrl: buildStaticMapUrl(origin, poi),
        uriSrc: URI_SRC,
        note
      }
    } catch (e) {
      return { text: '', poi: null, origin: null, mode: 'driving', staticMapUrl: '', error: String(e.message || e) }
    }
  }
}
