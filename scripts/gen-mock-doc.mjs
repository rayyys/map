/**
 * 生成「真实体量」的下钻 mock 文档 → src/mock/weekly-report.md
 *
 *   node scripts/gen-mock-doc.mjs
 *
 * 为什么要脚本而不是手写 md：每层上百条、共 3000+ 行，手写不可维护也不可复现。
 * 用**固定种子**的伪随机，保证同一个脚本跑两次产物字节一致 —— 否则断言里
 * 写死的行数、警告数都会飘。
 *
 * 关键设计决定：**每层表都是「实体 × 周次」的二维展开**。
 * 原因：下钻是范围收窄，纯实体维度做大不了 —— 大区只有 8 个，硬凑 100 条就是假数据。
 * 真实运营周报正是靠"每层都带近 N 周趋势"把行数撑起来的，所以这里 8 大区 × 13 周 = 104 行。
 * 副作用是暴露了一个纯实体设计里不存在的新坑：**同一实体的 13 行都会命中同一个子层，
 * 点击时所在的周次会丢失**。见 src/utils/__tests__/bigdoc.spec.js 第五组断言。
 */

import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const HERE = dirname(fileURLToPath(import.meta.url))
const OUT_MD = join(HERE, '../src/mock/weekly-report.md')
const OUT_JS = join(HERE, '../src/mock/weekly-report.js')

/** mulberry32：32 位确定性伪随机，够用来造脏数据，且跨 Node 版本稳定 */
function rng(seed) {
	let a = seed >>> 0
	return () => {
		a = (a + 0x6d2b79f5) >>> 0
		let t = Math.imul(a ^ (a >>> 15), 1 | a)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}
const rand = rng(20261130)

const WEEKS = Array.from({ length: 13 }, (_, i) => `W${38 + i}`) // 2026 年第 38–50 周

/*
 * 季节因子：W38–W50 正好盖住双 11（W45 预热、W46 爆发）与年末冲刺（W50）。
 * 峰谷比 1.90 / 0.82 ≈ 2.3 倍 —— 这是「周与周之间」的差异来源。
 */
const SEASON = {
	W38: 0.82, W39: 0.86, W40: 0.92, W41: 0.95, W42: 1.00, W43: 1.08, W44: 1.15,
	W45: 1.55, W46: 1.90, W47: 1.35, W48: 1.05, W49: 1.12, W50: 1.28
}

/*
 * ★ 实体之间的体量差必须是**结构**，不能靠噪声。
 * 上一版每张表所有实体共用一个 baseScale，再乘 0.7–1.3 的均匀随机数 ——
 * 期望值完全相同，图上 8 根柱必然一样高，“差异”在数学上就不存在。
 * 这一版给每层一套排名权重：头部与尾部差一个数量级，且**权重和≈ 1**，
 * 于是父层总量 ≈ 子层之和，下钻前后量级接得上（这是“看着不像假数据”的关键）。
 */
const REGION_MAG = [1000000, 780000, 620000, 450000, 380000, 260000, 210000, 90000]
/** 区内城市权重（头部城市吃掉大区 24%，尾部只到 2.5%） */
const CITY_W = [0.24, 0.17, 0.13, 0.1, 0.08, 0.07, 0.06, 0.05, 0.045, 0.035, 0.025]
/** 站点权重，同理 */
const STATION_W = [0.22, 0.16, 0.13, 0.11, 0.09, 0.08, 0.06, 0.06, 0.05, 0.04]

/* ------------------------------------------------------------------ *
 * 层级数据：大区 → 城市 → 站点（三层，砍掉省级，贴近"大区直管城市"的实务形态）
 * 名称都取真实地名，只有配对关系是编的。
 * ------------------------------------------------------------------ */
const REGIONS = {
	华东: ['上海', '杭州', '宁波', '苏州', '南京', '合肥', '福州', '厦门', '南昌', '济南', '青岛'],
	华南: ['广州', '深圳', '南宁', '海口', '三亚', '佛山', '东莞', '珠海', '汕头', '湛江', '中山'],
	华北: ['北京', '天津', '石家庄', '太原', '呼和浩特', '唐山', '保定', '秦皇岛', '廊坊', '大同', '运城'],
	华中: ['武汉', '长沙', '郑州', '洛阳', '襄阳', '宜昌', '株洲', '衡阳', '南阳', '常德', '荆州'],
	西南: ['成都', '重庆', '贵阳', '昆明', '西安', '绵阳', '遵义', '大理', '丽江', '德阳', '曲靖'],
	西北: ['兰州', '西宁', '银川', '乌鲁木齐', '咸阳', '宝鸡', '天水', '敦煌', '喀什', '石嘴山', '酒泉'],
	东北: ['沈阳', '大连', '长春', '哈尔滨', '鞍山', '吉林', '齐齐哈尔', '大庆', '营口', '延吉', '牡丹江'],
	港澳台: ['香港', '澳门', '台北', '高雄', '台中', '屯门', '九龙湾', '沙田', '观塘', '楠梓', '新竹']
}

const ZONES = [
	'文一西路', '滨江', '西湖', '钱江新城', '未来科技城', '拱宸桥', '城西', '下沙', '萧山', '临平',
	'之江', '良渚', '九堡', '城站', '凤起路', '陆家嘴', '张江', '五角场', '虹桥', '泗泾',
	'工业园区', '高新', '江宁', '浦口', '栖霞', '蜀山', '滨湖', '仓山', '台江', '集美',
	'番禺', '天河', '白云', '越秀', '南山', '福田', '罗湖', '宝安', '龙华', '布吉',
	'海淀', '朝阳', '望京', '回龙观', '通州', '亦庄', '西二旗', '五道口', '劲松', '石景山'
]
const SUFFIX = ['店', '站', '仓', '服务点', '自营店']

/** 排名 → 权重：超出权重表长度就按 0.8 倍几何衰减兜底，不能让 base 变成 undefined */
const weightAt = (W, i) => (i < W.length ? W[i] : W[W.length - 1] * Math.pow(0.8, i - W.length + 1))

/*
 * 量级必须**按 REGIONS 的键序从大到小对齐**，不能写成名字→量的对象。
 * 教训：上一版写成对象，我以为 东北>西北，而键序里西北在前 —— 于是顶层行序
 * 自带一处跨越，“拿掉抖动柱序仍单调”这个变异当场漏网（变异测试替我把这个错位抓出来了）。
 */
const REGION_BASE = Object.fromEntries(Object.keys(REGIONS).map((k, i) => [k, REGION_MAG[i] || 130000]))

/** FNV-1a：把名字散成一个稳定的整数，用于实体级抖动（不占 rand 序列，固定行号注入因此不受影响） */
const hstr = (s) => {
	let x = 2166136261
	for (let i = 0; i < s.length; i++) {
		x ^= s.charCodeAt(i)
		x = Math.imul(x, 16777619)
	}
	return x >>> 0
}
/*
 * 实体级抖动 ±25%。
 * ★ 先说清它**不是**为了“让柱子高低交错”：chart.js 的 buildBar 会按值排序（bands.sort），
 *   所以不管数据怎么排，图上永远是从大到小的阶梯 —— 这是渲染层的决定，不是数据的。
 * 它要修的是另一件事：没有抖动时“行下标”与“体量排名”完全同向，于是整篇文档里
 * 实体出现的顺序就是它们从大到小的顺序，表格视图与小节顺序都带着“公式生成”的味道。
 * 有了抖动，值排名与行顺序不再同向（实测顶层西南排到了华中前面）。
 * ★ 振幅不敢再大：试过 ±30%，港澳台那行的抖动把父子量级比顶到 1.48，
 *   直接把 bigdoc 第十二组“父子接得上”那条顶红了。两个守卫在互相约束，这是实测出来的边界。
 */
const jitter = (key) => 0.75 + (hstr('J|' + key) % 1000) / 1000 * 0.5

/** 城市 → { region, rank }，供站点层反查父级量级（L3 的 base 必须接得上 L2） */
const CITY_INDEX = {}
for (const [region, cities] of Object.entries(REGIONS)) {
	cities.forEach((c, i) => {
		if (!CITY_INDEX[c]) CITY_INDEX[c] = { region, rank: i }
	})
}
const cityBase = (city) => {
	const hit = CITY_INDEX[city]
	// 反查不到就退回一个中间量级而不是抛错：生成器挂掉会让产物停在旧版本上，
	// 那比数据不好看难查得多（断言只跑产物，不会发现背地里没重生成）。
	if (!hit) return 20000
	return REGION_BASE[hit.region] * weightAt(CITY_W, hit.rank)
}

/** 取 n 个不重复的站点名。同名片区靠后缀错开，避免造出假 collisions 干扰断言。 */
function stationNames(city, n) {
	// 偏移量必须按城市名散列。只用 city.length 会让杭州/宁波这类同长度城市
	// 拿到一模一样的片区序列，16 个城市的站点表全部重复，一眼就是假数据。
	const h = [...city].reduce((a, ch) => a + ch.charCodeAt(0), 0)
	const out = []
	const used = new Set()
	for (let i = 0; i < ZONES.length * SUFFIX.length && out.length < n; i++) {
		const zone = ZONES[(i * 7 + h * 3) % ZONES.length]
		const suf = SUFFIX[(i * 5 + h) % SUFFIX.length]
		const name = `${zone}${suf}`
		if (used.has(name)) continue
		used.add(name)
		out.push(name)
	}
	return out
}

const lines = []
const stats = { tables: 0, rows: 0, sections: 0 }

function push(s = '') {
	lines.push(s)
}

/**
 * 造一张「实体 × 周次」表。
 * @param {string} dimName 首列列名（大区/城市/站点）
 * @param {string[]} entities 实体列表（**顺序就是体量排名**，前头大后头小）
 * @param {(e:string, i:number, n:number)=>number} baseScale 该实体的量级基数
 * @param {object} dirty 脏数据开关
 */
function emitTable(dimName, entities, baseScale, dirty, showName) {
	push(`| ${dimName} | 周次 | 订单数 | 完成数 | 完成率 | 客单价 | 备注 |`)
	push('|:--------|:----|-------:|-------:|-------:|-------:|:-----|')
	let n = 0
	/*
	 * 先把整表基数算完，为了拿到一个**与行顺序无关**的体量比 sizeRatio：
	 * 1 = 本表最大实体，0 = 最小。上一版用行下标当排名，于是“最大”恰好总是第一行，
	 * 图上的柱子就成了一条单调递减的阶梯。
	 */
	const bases = entities.map((e, i) => baseScale(e, i, entities.length))
	const lo = Math.min(...bases)
	const hi = Math.max(...bases)
	for (let ei = 0; ei < entities.length; ei++) {
		const e = entities[ei]
		const shown = showName ? showName(e) : e
		const base = bases[ei]
		const sizeRatio = hi > lo ? (base - lo) / (hi - lo) : 0.5
		for (const w of WEEKS) {
			n++
			stats.rows++
			const season = SEASON[w] || 1
			// 噪声只留 ±10%：差异靠结构给，噪声只负责“别像公式拉出来的”
			const orders = Math.round(base * season * (0.9 + rand() * 0.2))
			// 完成率与体量**负相关**、旺季受压：大实体量大容易爆仓，双 11 那周普遍掉几个点。
			const rateNum = Math.min(99.4, Math.max(58, 96 - 22 * sizeRatio - (season - 1) * 12 + (rand() * 3 - 1.5)))
			const rate = rateNum.toFixed(1) + '%'
			// done 由**已取整的 rateTxt** 反推，保证三列自己算得住（weightedRatio 才能落在合理区间）
			const done = Math.round((orders * Number(rate.slice(0, -1))) / 100)
			// 客单价与体量**正相关**（头部实体能级高、卖得贵）、旺季略降（促销拉低均价）
			const price = Math.max(8.5, 15 + 45 * sizeRatio - (season - 1) * 8 + (rand() * 6 - 3)).toFixed(1)

			let ordersTxt = String(orders)
			let priceTxt = price
			let doneTxt = done
			let rateTxt = rate
			let note = ''

			if (dirty.thousandSep && rand() < 0.05 && orders >= 1000) {
				ordersTxt = orders.toLocaleString('en-US') // 千分位逗号
			}
			if (dirty.dash && rand() < 0.015) doneTxt = '-' // 缺数写法一
			if (dirty.dash && rand() < 0.012) rateTxt = '—' // 缺数写法二（全角破折号）
			if (dirty.yuan && rand() < 0.06) priceTxt = `¥${price}` // 货币前缀
			if (dirty.emptyCell && rand() < 0.01) priceTxt = ''
			if (dirty.escapedPipe && rand() < 0.02) note = '调拨中 \\| 已报备 \\| 周一恢复'
			else if (rand() < 0.04) note = '正常'

			/*
			 * 下面四个是**规则化强制注入**，不看概率。
			 * 教训：上一版只用 1.5% 概率造缺数，结果断言查「杭州表·完成数列」时命中 0 个，
			 * 测试直接飘。凡是要被断言依赖的边界形态，都必须用固定行号保证每表必现；
			 * 概率注入只用来负责“真实感”，不能负责“覆盖率”。
			 */
			if (n === 20) doneTxt = '-' // 半角横线
			if (n === 21) rateTxt = '—' // 全角破折号
			if (n === 22) priceTxt = '' // 空串
			if (n === 23) doneTxt = 'N/A' // 第四种缺数写法

			push(`| ${shown} | ${w} | ${ordersTxt} | ${doneTxt} | ${rateTxt} | ${priceTxt} | ${note} |`)

			// 故意漏掉行尾竖线 → 该行只有 6 格，与表头 7 列不符，应进 warnings
			if (dirty.ragged && n === 37) {
				lines[lines.length - 1] = `| ${shown} | ${w} | ${ordersTxt} | ${doneTxt} | ${rateTxt} | ${priceTxt}`
			}
			// 故意让首列为空 → 测 enter('') 的 empty_label 分支
			if (dirty.blankLabel && n === 61) {
				lines[lines.length - 1] = `|  | ${w} | ${ordersTxt} | ${doneTxt} | ${rateTxt} | ${priceTxt} |  |`
			}
		}
	}
	push('')
	stats.tables++
}

/* ============================ 文档正文 ============================ */

push('# 站点运营周报（2026 年第 38–50 周）')
push('')
push('> 本文档由 `scripts/gen-mock-doc.mjs` 生成，**数据是编的，地名是真的**。')
push('> 生成目的：把下钻链路放到真实体量上（每张表 100+ 行）验证解析、渲染与语义三件事。')
push('> 它只能证明「前端能吃下这种形态的 md」，**不能证明后端真会下发这种 md**。')
push('')
push('口径说明：订单数、完成数、完成率、客单价均为**该周该实体**的独立值，')
push('各周次之间不构成累计关系。完成率由后端算好下发，前端不得对子级求和或求平均。')
push('')
push('数据分布：实体体量按排名拉开约一个数量级（头部与尾部差 6 倍以上），并带 ±25% 抖动，')
push('所以值排名与行顺序不同向（图表按值排序、表格按行序）；')
push('周次含双 11（W45–W46）与年末（W50）旺季，峰谷比约 2.1 倍；')
push('子层权重和≈ 1，所以父层总量与子层之和量级接得上。完成率与体量负相关，客单价与体量正相关。')
push('')
push('下钻约定：**每个层级的表单独成节，小标题就是上一层表里某一行的首列值**。')
push('例如「华东」节的表，对应「全国」节里 `| 华东 |` 那些行的下一层明细。')
push('')

/* --- L1 全国 --- */
push('## 全国')
push('')
push('按大区汇总，每区近 13 周。')
push('')
emitTable(
	'大区',
	Object.keys(REGIONS),
	(e) => (REGION_BASE[e] || 260000) * jitter('L1|' + e),
	{ thousandSep: true, dash: true, yuan: false, escapedPipe: true, ragged: true, blankLabel: false, emptyCell: true }
)

/* --- L2 八个大区，每区列出下属城市 --- */
// 城市名按概率补「市」：让行标签与下一级小标题不一致，测归一化匹配。
// showCity 对同一城市只会决定一次（缓存在 Map 里），保证它在所有周次里写法一致 ——
// 否则同一个市在前 5 周叫「杭州」、后 8 周叫「杭州市」，就不是归一化坑而是数据错了。
// Map 提到循环外：不同大区可能出现同名城市，写法也必须一致。
const citySuffixed = new Map()
const showCity = (c) => {
	if (!citySuffixed.has(c)) citySuffixed.set(c, /^[\u4e00-\u9fa5]{2}$/.test(c) && rand() < 0.6)
	return citySuffixed.get(c) ? `${c}市` : c
}
for (const [region, cities] of Object.entries(REGIONS)) {
	push(`## ${region}`)
	push('')
	push(`${region}大区下属城市，共 ${cities.length} 个，逐周明细。`)
	push('')
	emitTable('城市', cities, (e, i) => REGION_BASE[region] * weightAt(CITY_W, i) * jitter(region + '|' + e), {
		thousandSep: true,
		dash: true,
		yuan: true,
		escapedPipe: true,
		ragged: false,
		blankLabel: false,
		emptyCell: true
	}, showCity)
}

/* --- L3 挑 16 个城市给站点层 --- */
const DRILL_CITIES = [
	'杭州', '宁波', '苏州', '南京', '广州', '深圳',
	'北京', '天津', '武汉', '长沙', '成都', '西安',
	'沈阳', '大连', '厦门', '合肥'
]
for (const city of DRILL_CITIES) {
	const stations = stationNames(city, 10)
	push(`## ${city}`)
	push('')
	push(`${city} 各站点明细，共 ${stations.length} 个站点。`)
	push('')
	emitTable('站点', stations, (e, i) => cityBase(city) * weightAt(STATION_W, i) * jitter(city + '|' + e), {
		thousandSep: false,
		dash: true,
		yuan: true,
		escapedPipe: true,
		ragged: true,
		blankLabel: true,
		emptyCell: true
	})
}

/* --- 尾部：一张刻意畸形的表，验证脏数据不会带崩整篇 --- */
push('## 附录A 口径变更说明')
push('')
push('本节**没有表格**，只有说明文字。用来验证「有标题但无表」的 section 不会成为下钻目标。')
push('')
push('甲方 | 乙方 | 备注 这一行含竖线但不是表格，因为没有分隔行。')
push('')
push('```chart')
push('{ "type": "line", "series": [1, 2, 3] }')
push('```')
push('')
push('## 附录B 数据缺失示例')
push('')
push('| 站点 | 周次 | 订单数 | 完成数 | 完成率 | 客单价 | 备注 |')
push('|:-----|:-----|-------:|-------:|-------:|-------:|:-----|')
push('| 文一西路店 | W38 |  | - | — |  | 全列缺失 |')
push('| 滨江店 | W39 | 1,204 | 1180 | 98.0% | ¥28.6 | 含 \\| 竖线 \\| 的备注 |')
push('| 西湖店 | W40 | 900 | 870 | 96.7% | 25.4 |  |')
push('')

const md = lines.join('\n')
writeFileSync(OUT_MD, md, 'utf8')

/*
 * 同时产出一个 .js 导出，让业务代码 `import { WEEKLY_REPORT_MD }` 就能拿到。
 *
 * 为什么不用 `import x from './a.md?raw'`：`?raw` 是 vite 特性，H5 肯定能用，
 * 但 App 端（uni-app 自己的 vite 插件链）能不能解析未验证，而且 Node 直跑断言
 * 完全不吃 `?raw`。与其为三个运行环境各写一套加载分支，不如生成一份普通 ES 模块：
 * Node / H5 / App / 小程序四处都是普通 import，**零构建配置风险**。
 *
 * 用 JSON.stringify 而不是模板字符串：md 里有字面反斜杠（转义竖线 `\|`），
 * 放进模板字符串会被 JS 当无效转义吞掉反斜杠，恰恰破坏要测的那个 case。
 * JSON.stringify 会正确转义 `\\` 与换行。
 */
const jsBody =
	'/**\n' +
	' * ⚠ 生成产物，不要手改。要改数据请改 scripts/gen-mock-doc.mjs 后重跑：\n' +
	' *   node scripts/gen-mock-doc.mjs\n' +
	' * 真实文档本体：src/mock/weekly-report.md\n' +
	' */\n' +
	'export const WEEKLY_REPORT_MD = ' + JSON.stringify(md) + '\n'
writeFileSync(OUT_JS, jsBody, 'utf8')

console.log('已生成：')
console.log('  ' + OUT_MD)
console.log('  ' + OUT_JS)
console.log(`  md 行数 ${lines.length}`)
console.log(`  数据行 ${stats.rows}`)
console.log(`  section ${lines.filter((l) => /^#{1,6}\s/.test(l)).length}`)
console.log(`  表格 ${stats.tables}`)
console.log(`  md 字节 ${Buffer.byteLength(md, 'utf8')}`)
console.log(`  js 字节 ${Buffer.byteLength(jsBody, 'utf8')}（转义后实际值）`)
