/**
 * drill-tree.js — 三级层级文档的加载入口（试验台 lab2 第 5 步：测试数据）
 *
 * 本体在 `drill-tree.md`，这里只做一件事：把 md 原文当**字符串**引进来。
 *
 * 为什么用 vite 的 `?raw` 而不是像 `src/mock/weekly-report.js` 那样把整篇 md 塞进
 * 一个 JS 字符串常量（docs/todo-v3.md v12 明确否决过 `?raw`）：
 * - 那份 mock 是**生成器产物**（3538 行，由 `scripts/gen-mock-doc.mjs` 吐），
 *   走 `JSON.stringify` 是为了保住「转义竖线前的那个反斜杠」—— 字符串字面量会吃掉它，
 *   而 `?raw` 不做任何转义处理，反而更安全；
 * - 本文档里的 `\|`、`**`、反引号一旦写进 JS 模板串就得逐处转义，
 *   改一处数据要同时改两处，**必然分叉**；
 * - `?raw` 的代价是「Node 里 import 它会炸」。所以断言集（`src/composables/__tests__/lab2.spec.js`）
 *   一律用 `fs.readFileSync` 直接读 `.md`，不经过本文件 —— 数据只有一份，读取方式各走各的。
 *
 * ⚠ 本文件依赖 vite 的 `?raw` 后缀，只能在**构建期**（H5 / App）使用，不要在 Node 脚本里 import 它。
 * 若哪天要脱离 vite（例如换成 uni-app CLI 之外的构建链），只需把这一行换成 md 原文的字符串常量，
 * 其余代码一行不用改 —— 这是个刻意留小的可逆点。
 */
import DRILL_TREE_MD_RAW from './drill-tree.md?raw'

/** 主夹具：全国 → 大区 → 城市 → 门店（4 个标题层级，3 层可钻） */
export const DRILL_TREE_MD = DRILL_TREE_MD_RAW

/**
 * 备料：一段「只有两级」的最小文档，用来对照「层级不够深时 UI 怎么说话」。
 * 写成内联字符串而不是再开一个 .md 文件 —— 它只有 8 行，且不参与数据核对。
 */
export const TWO_LEVEL_MD = `# 两级样例

## 全国

| 大区 | 销售额 |
|:-----|-------:|
| 华东 | 500 |
| 华南 | 420 |
| 华北 | 360 |

### 华东

| 城市 | 销售额 |
|:-----|-------:|
| 上海 | 260 |
| 杭州 | 150 |
| 宁波 | 90 |
`
