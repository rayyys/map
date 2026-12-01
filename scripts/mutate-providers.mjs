/**
 * providers.spec.js 的变异测试（反向验证守卫是不是「永远绿的装饰」）
 *
 *   npm run mutate:providers
 *
 * 做法：每个变异起一个子进程，先 import 被测模块、在内存里把它改坏，再跑整套断言，
 * 期望结果**必须变红**。若全绿，说明这个错抓不住，那条断言是假守卫，得补判据。
 *
 * 为什么用运行时改导出对象、而不是改源文件：不用来回改文件、不用担心没复原干净，
 * 也不污染 git 工作区。代价是只能改对象**内部**（ESM 导出绑定只读，给 m.xxx 赋值会抛
 * TypeError），所以能变异「数据」不能变异「写法」——
 * 例如「忘记调 toProviderCoord」改不出来，但把 provider.coord 声明错成 bd09
 * 效果完全等价：convert 走 from===to 分支，等值直通。
 *
 * 依据 docs/todo-v3.md v14 的教训：inferAgg 的文本列名黑名单被整段短路后 94 条断言全绿。
 */

import { spawnSync } from 'child_process'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const here = dirname(fileURLToPath(import.meta.url))
const self = join(here, 'mutate-providers.mjs')

/**
 * 变异清单：名字 → 破坏动作。动作只允许直接操作已导入的模块对象，
 * 不拼字符串、不 eval（否则这个脚本本身就成了代码注入面）。
 */
const MUTATIONS = {
	/** 把内部 mode 键写成厂商枚举值（本轮真实踩过的错） */
	fallback_vendor_enum(m) {
		m.MODE_MAP.ride.fallback = 'walk'
	},
	/** 高德坐标系声明错成 bd09 → 等价于忘记做转换 */
	coord_declared_wrong(m) {
		m.PROVIDERS.find(p => p.id === 'amap').coord = 'bd09'
	},
	/** 腾讯声明支持骑行，但 MODE_MAP 里给的是 null → 两处声明打架 */
	supported_modes_liar(m) {
		m.PROVIDERS.find(p => p.id === 'qqmap').supportedModes.push('ride')
	},
	/** 注册表加到四家：验证「候选恒为 4 项」是真判据而不是写死的常量比较 */
	add_fourth_provider(m) {
		m.PROVIDERS.push({
			id: 'osm', name: '第四家', coord: 'bd09', pkgName: 'org.osm',
			supportedModes: ['driving'],
			direction: () => 'osm://route', marker: () => 'osm://m', webFallback: () => 'https://osm.org/'
		})
	},
	/** 把高德网页版的经纬度顺序改成与 scheme 一致（最容易顺手改错的一处） */
	amap_web_coord_order(m) {
		const p = m.PROVIDERS.find(x => x.id === 'amap')
		const real = p.webFallback
		p.webFallback = o => real(o).replace(/to=([\d.-]+),([\d.-]+)/, (s, a, b) => `to=${b},${a}`)
	}
}

const arg = process.argv[2]

if (arg && arg !== 'run') {
	// ---- 子进程分支：破坏 → 跑断言 → 报失败数 ----
	const mod = await import('../src/utils/providers.js')
	MUTATIONS[arg](mod)
	const spec = await import('../src/utils/__tests__/providers.spec.js')
	const rows = spec.run()
	const fail = rows.filter(r => r.pass === false)
	console.log(JSON.stringify({ fail: fail.length, total: rows.length, names: fail.map(r => r.name).slice(0, 3) }))
	process.exit(0)
}

// ---- 父进程分支：逐个变异起子进程 ----
console.log('变异测试：把实现改坏，确认断言真的变红\n')
let allGood = true
for (const name of Object.keys(MUTATIONS)) {
	const r = spawnSync(process.execPath, ['--experimental-default-type=module', self, name], {
		encoding: 'utf8',
		cwd: join(here, '..')
	})
	let parsed = null
	try {
		parsed = JSON.parse((r.stdout || '').trim().split('\n').pop())
	} catch { /* 子进程没出结果，走下面的 ? 分支 */ }
	if (!parsed) {
		console.log(`  ?  ${name}  子进程异常：${(r.stderr || '').trim().slice(0, 160)}`)
		allGood = false
		continue
	}
	const caught = parsed.fail > 0
	if (!caught) allGood = false
	console.log(`  ${caught ? '✓' : '✗'}  ${name}  →  红 ${parsed.fail}/${parsed.total} 条  `
		+ (caught ? `抓住：${parsed.names.join('；')}` : '★ 这个错抓不住，断言网有洞'))
}
console.log(allGood
	? '\n全部变异都被抓到，守卫不是装饰。'
	: '\n有变异没被抓到 —— 对应的断言是绿的装饰，得补判据。')
process.exit(allGood ? 0 : 1)
