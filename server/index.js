/**
 * 薄后端：DeepSeek（意图判定 / Function Calling） + 百度开放平台（POI 检索、静态图）
 *
 * 链路:
 *   App -> POST /api/chat { question, history }
 *        -> DeepSeek(tools: search_poi)  模型自行判断这句话要不要查地点
 *        -> 命中则调百度地点检索 API 换 BD09 精确坐标
 *        -> 坐标回灌给模型生成自然语言回复
 *        -> 用同一份坐标拼百度静态图 URL
 *        <- 返回 { text, poi, mode, staticMapUrl }
 *
 * 密钥（DEEPSEEK_API_KEY / BAIDU_AK）只存在于 server/.env，绝不下发客户端。
 * 零依赖实现，Node 18+ 直接 `node server/index.js`，不需要 npm install。
 */
const http = require('node:http')
const os = require('node:os')
const fs = require('node:fs')
const path = require('node:path')

// ---------- .env 读取（零依赖，够用即可） ----------
function loadEnv() {
  const file = path.join(__dirname, '.env')
  if (!fs.existsSync(file)) return
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
    }
  }
}
loadEnv()

const PORT = Number(process.env.PORT || 8787)
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || ''
const DEEPSEEK_BASE = process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com'
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-chat'
const BAIDU_AK = process.env.BAIDU_AK || ''
const DEFAULT_REGION = process.env.DEFAULT_REGION || '全国'
const URI_SRC = process.env.URI_SRC || 'demo.mapchat.app'

const SYSTEM_PROMPT = `你是一个移动端出行助手。系统会自动把检索到的地图卡片（含地点名、地址）渲染给用户，你的文字只是补充，必须极简。规则：
1. 用户表达想去某地/导航/路线/查地点意图时，调用 search_poi 工具；关键词用简洁地点名（去掉"怎么去""导航到"等动词），用户没提城市时填"${DEFAULT_REGION}"。
2. 一次提问最多调用一次工具；闲聊、知识问答等与地点无关的话不要调用工具。
3. 文字回复不超过35个字，一两句话，直接给结论，如"已找到故宫博物院，建议开车前往 📍"。禁止复述地址/经纬度/营业时间等卡片已有信息，禁止问出发地，禁止解释推理过程，禁止列点。
4. 公交/地铁用 transit，步行用 walking，骑行用 ride，其余用 driving。`

const TOOLS = [{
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
}]

// ---------- DeepSeek ----------
async function chatOnce(messages, toolChoice) {
  const res = await fetch(`${DEEPSEEK_BASE}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${DEEPSEEK_API_KEY}`
    },
    body: JSON.stringify({
      model: DEEPSEEK_MODEL,
      messages,
      tools: TOOLS,
      tool_choice: toolChoice || 'auto',
      temperature: 0.7,
      max_tokens: 150
    }),
    signal: AbortSignal.timeout(30000)
  })

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    const hint = {
      401: 'API Key 无效，检查 server/.env 的 DEEPSEEK_API_KEY',
      402: 'DeepSeek 账户余额不足，去 platform.deepseek.com 充值',
      429: '触发限流，稍后再试',
      500: 'DeepSeek 服务端异常',
      503: 'DeepSeek 繁忙，稍后再试'
    }[res.status] || ''
    throw new Error(`DeepSeek ${res.status} ${hint}${body ? ' | ' + body.slice(0, 200) : ''}`)
  }
  const json = await res.json()
  return json.choices?.[0]?.message || {}
}

// ---------- 百度地点检索（拿 BD09 坐标） ----------
async function searchBaiduPoi(keyword, city) {
  if (!BAIDU_AK) return { found: false, region: city || DEFAULT_REGION, keyword, reason: '服务端未配置百度AK，无法检索地点' }
  const region = city && city.trim() ? city.trim() : DEFAULT_REGION
  const q = new URLSearchParams({
    query: keyword,
    region,
    output: 'json',
    ak: BAIDU_AK,
    scope: 2,
    page_size: 5
  })
  const res = await fetch(`https://api.map.baidu.com/place/v2/search?${q}`, {
    signal: AbortSignal.timeout(10000)
  })
  const data = await res.json()
  if (data.status !== 0) {
    const hint = {
      10: 'AK 参数无效',
      20: '服务被禁用或未开通「地点检索」权限',
      210: 'IP 白名单校验失败（把 server 出口 IP 加白名单，或该 AK 关闭白名单）',
      240: 'SN 校验失败（该 AK 开了签名校验，需关或用 SK 签名）',
      302: '该 AK 没有开通地点检索 API 权限',
      401: '超出日配额'
    }[data.status] || data.message || ''
    throw new Error(`百度地点检索失败 status=${data.status} ${hint}`)
  }
  const results = data.results || []
  if (!results.length) return { found: false, region, keyword }
  const top = results[0]
  return {
    found: true,
    region,
    keyword,
    count: results.length,
    candidates: results.slice(0, 3).map(r => `${r.name}（${r.address || r.location?.lng + ',' + r.location?.lat}）`),
    poi: {
      name: top.name,
      address: top.address || '',
      city: top.city || region,
      area: top.area || '',
      // 百度返回即 BD09ll，卡片标注与跳转 coord_type=bd09ll 必须同一坐标系
      lng: top.location.lng,
      lat: top.location.lat
    }
  }
}

// ---------- 百度静态图（同样用服务端 AK 拼 URL，客户端不需要持有 AK） ----------
// scale=2 高清档物理像素 = width×2，上限 1024，故 width/height 不得超过 512
function buildStaticMapUrl(poi) {
  if (!BAIDU_AK || !poi) return ''
  return `https://api.map.baidu.com/staticimage/v2?ak=${BAIDU_AK}`
    + `&center=${poi.lng},${poi.lat}&markers=${poi.lng},${poi.lat}&markerStyles=l,A,0xE60A0A`
    + `&zoom=15&width=480&height=210&scale=2`
}

// ---------- 主流程 ----------
async function runChat(question, history) {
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
  let mode = 'driving'
  let note = ''

  if (calls.length) {
    const args = JSON.parse(calls[0].function.arguments || '{}')
    const m = (question || '').match(/公交|地铁/) ? 'transit'
      : /步行|走路/.test(question || '') ? 'walking'
      : /骑行|骑车/.test(question || '') ? 'ride' : 'driving'
    mode = m

    const hit = await searchBaiduPoi(args.keyword || question, args.city)
    if (hit.found) {
      poi = hit.poi
      messages.push(msg)
      messages.push({
        role: 'tool',
        tool_call_id: calls[0].id,
        content: JSON.stringify({
          命中数量: hit.count,
          检索城市: hit.region,
          地点: poi.name,
          地址: poi.address,
          经纬度_bd09: `${poi.lng},${poi.lat}`
        })
      })
      const second = await chatOnce(messages)
      msg = { ...msg, ...second, tool_calls: undefined }
    } else {
      // 检索失败（AK 未配/权限/0 结果）也回灌给模型，让它给用户一句得体的解释
      note = hit.reason || (!BAIDU_AK ? '服务端未配置百度AK，暂时无法检索地点' : `在「${hit.region}」没检索到「${hit.keyword}」`)
      messages.push(msg)
      messages.push({
        role: 'tool',
        tool_call_id: calls[0].id,
        content: JSON.stringify({ found: false, 检索城市: hit.region, 检索词: hit.keyword, 原因: note })
      })
      const second = await chatOnce(messages)
      msg = { ...msg, ...second, tool_calls: undefined }
    }
  }

  const text = (msg.content || '').trim() || (poi ? `已为你找到「${poi.name}」📍` : '我在这儿，想去哪儿随时问我～')
  return {
    text: poi && !msg.content ? `${text}\n${poi.address}` : text,
    poi,
    mode,
    staticMapUrl: buildStaticMapUrl(poi),
    note
  }
}

// ---------- HTTP ----------
function send(res, code, obj) {
  const body = JSON.stringify(obj)
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS'
  })
  res.end(body)
}

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, {})
  if (req.url === '/healthz') {
    return send(res, 200, {
      ok: true,
      deepseek: !!DEEPSEEK_API_KEY,
      baidu: !!BAIDU_AK,
      model: DEEPSEEK_MODEL
    })
  }
  if (req.url !== '/api/chat') return send(res, 404, { error: '接口不存在' })

  let raw = ''
  req.on('data', c => { raw += c })
  req.on('end', async () => {
    let payload
    try {
      payload = JSON.parse(raw || '{}')
    } catch {
      return send(res, 400, { error: '请求体不是合法 JSON' })
    }
    const question = String(payload.question || '').trim()
    if (!question) return send(res, 400, { error: 'question 不能为空' })
    if (!DEEPSEEK_API_KEY) return send(res, 500, { error: '未配置 DEEPSEEK_API_KEY' })

    const t0 = Date.now()
    try {
      const data = await runChat(question, payload.history)
      send(res, 200, { ...data, uriSrc: URI_SRC, elapsedMs: Date.now() - t0 })
      console.log(`[chat] ${question} -> poi=${data.poi ? data.poi.name : 'null'} ${Date.now() - t0}ms`)
    } catch (e) {
      const msg = e.name === 'TimeoutError' ? '上游接口超时' : (e.message || '服务异常')
      send(res, 502, { error: msg })
      console.error(`[chat] ${question} -> ${msg}`)
    }
  })
})

server.listen(PORT, '0.0.0.0', () => {
  const ips = []
  for (const list of Object.values(os.networkInterfaces())) {
    for (const n of list || []) {
      if (n.family === 'IPv4' && !n.internal) ips.push(n.address)
    }
  }
  console.log(`薄后端已启动  http://localhost:${PORT}`)
  console.log('手机真机（同一 WiFi）请把 API_BASE 改成下面之一：')
  ips.forEach(ip => console.log(`    http://${ip}:${PORT}`))
  console.log(`DeepSeek Key: ${DEEPSEEK_API_KEY ? '已配置' : '未配置'}   百度 AK: ${BAIDU_AK ? '已配置' : '未配置'}`)
})
