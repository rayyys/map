# 样板房移植清单

> **给谁看**：在**新仓库里、零上下文**接手搭建工作的 AI（以及那时候的你）。
> **怎么用**：先跑 `npm run check:port`。它红了就按 ✗ 的 detail 补，别改断言。
>
> 本文对应的源仓库是 `d:/26dtf/map`（uni-app 地图聊天 Demo）。它的定位是**实验样板房**：
> 自始至终不是交付物，真正的项目尚未开工，新项目由 AI 仿照这里的已验证形态搭建。
> 详见 `docs/todo-v3.md` 的「已锁前提」第 6 条与更新记录 v13。

---

## 0. 三条不可协商的架构约定

搬走任何一件之前先认下这三条，它们不是风格偏好，每条都对应一次真实返工：

1. **逻辑层零 DOM、零 `uni.*`、零网络**。`mdparse.js` / `drill.js` / `transform.js` / `chart.js` 全部是纯函数，输入字符串输出普通对象。破这个口会**同时**毁掉 App 端（逻辑层是 jscore，没有 `document`）和将来的网页移植。
   ⚠ **适用边界（v16 补、v19 改位置）**：这条只约束 `src/utils/*`。`src/pages/lab/lab.vue` 里的 `<script module="rc" lang="renderjs">` 块是**唯一被允许碰 `document` 的地方**，因为它跑在视图层（App-vue 是 webview，有真 DOM）。把这条误读成“全项目不得出现 document”会得出“ECharts 用不了”的错误结论；反过来，拿 renderjs 当口子往逻辑层写 DOM 代码同样是破口。
      ❗ **v19 真机实测补充**：这个块**只能内联在页面里**。写成 `.vue` 组件（本仓库旧件 `bar-chart.vue`，已删）它会被编译器静默忽略、根本不执行 —— 不报错、不崩，就是图空白。
   ℹ **v26 补一句，因为这里容易误读出新结论**：第二个壳（DOM 自绘）**没有给逻辑层开 DOM 口子**。`toDomBars` 仍旧返回普通对象（只有百分比、字符串、布尔），不出现 `document` / `style` 对象；碰布局的是模板里的 `:style`，那是 Vue 的活，跟第 1 条无关。别因为「DOM 壳不跨层」就推导出「那它可以直接算样式了」—— 一算样式，Node 直跑的断言网就摸不到它了。
2. **可下钻的数据必须来自自己解析出的 `{columns, rows}`，不能来自渲染后的 HTML**。小程序与 App 端 `rich-text` 内部的节点**绑不了点击**（它不是组件树），`v-html` 又毁跨端。这是下钻能不能做的根前提，不是性能问题。
3. **带 `Map` 或循环引用的对象不要交给 `reactive`**。Proxy 包裹后方法会丢 `this` 绑定。lab 页的做法是：drill 实例存普通变量，只把要渲染的 `table` / `breadcrumb` 拷进 `ref`。

违反第 1、2 条的后果是**静默的**：H5 上一切正常，打包到手机才发现。

---

## 1. 可原样搬走（成品，直接复制文件）

| 文件 | 行数 | 对外 API | 搬过去必须一起带的东西 |
|---|---|---|---|
| `src/utils/transform.js` | 197 | `bd09ToGcj02` / `gcj02ToBd09` / `wgs84ToGcj02` / `gcj02ToWgs84` / `convert` / `outOfChina` + 6 个常量 | 零依赖，可单独搬 |
| `src/utils/mdparse.js` | 237 | `parse` / `splitRow` / `isDivider` / `parseAligns` / `toNumber` / `inferAgg` | 零依赖 |
| `src/utils/drill.js` | 213 | `createDrill` / `buildIndex` / `normLabel` / `childOf` / `enter` / `popTo` / `distinctEntities` / `drillableCount` / `naiveSum` / `weightedRatio` | `import { toNumber } from './mdparse.js'`（相对路径，同目录） |
| `src/utils/chart.js` | 505 | `buildBar` / `toEChartsOption` / `toDomBars` / `canMorph` / `morphState` / `pickBand` / `EMPTY_SPEC` / `fmtValue` / `overlapRatio` / `entityKey` / `pickColumns` / `niceTicks` / `periodColIndex` / `MAX_ANIM_BANDS` | `mdparse.js` + `drill.js`（相对路径）。**它不 import echarts**，所以选型可逆、断言网能在 Node 直跑；`toEChartsOption` 的输出必须 JSON-safe。`EMPTY_SPEC` / `pickBand` / `morphState` / `fmtValue` 是 v21 自检新增的导出口，缺一个就说明搬漏了（`check:port` 有专条盯它）；`toDomBars` 是 v26 新增的**第二个壳**的投影，它的存在让「选型可逆」从设计意图变成证据 —— 加它的时候 `spec` 一行未改 |
| `src/utils/providers.js` | 429 | `PROVIDERS` / `MODE_MAP` / `MODE_LABEL` / `CANONICAL_COORD` / `WEB_ITEM_LABEL` / `toProviderCoord` / `findProvider` / `resolveMode` / `buildSheetItems` / `buildSheetIds` / `openMapPicker` | `transform.js` + `constants.js`（都是相对路径）；**`direction/marker/webFallback` 可直接搬，`openMapPicker` 里的 URL 参数属文档值未经真机验证** |
| `src/utils/constants.js` | 13 | `URI_SRC` | 必须与 `providers.js` 同批搬：它的存在就是为了 `providers.js` 能避开 `@/` 别名（见第 6 节） |
| `src/utils/__tests__/providers.spec.js` | 198 | `run() → 44 条` | `providers.js` + `transform.js`；**零 uni / 零 DOM，可在 Node 直跑** |
| `scripts/mutate-providers.mjs` | 96 | `npm run mutate:providers`，5 个变异逐个验守卫 | 与 `providers.spec.js` 同批搬 —— 它才是“断言不是装饰”的证据 |
| `src/utils/__tests__/transform.spec.js` | 142 | `run() → 15 条`（14 通过 + 1 待补） | 待补那条等 T1.2 的外部真值 |
| `src/utils/__tests__/drill.spec.js` | 173 | `run() → 33 条` | `src/mock/drillDoc.js`（88 行：`DEMO_DOC` 52 行三层样例 + `EDGE_DOC` 边界样例） |
| `src/utils/__tests__/bigdoc.spec.js` | 367 | `run() → 54 条` | `src/mock/weekly-report.{md,js}`。第十二组（6 条）是 v23 补的**夹具质量闸** —— 断的不是前端行为而是 mock 本身离散度，改生成器任何数值公式都要回来重跑它 |
| `src/utils/__tests__/chart.spec.js` | 607 | `run() → 111 条` | `chart.js` + `src/mock/weekly-report.md`（夹具走 `parse()` 现算，不手填 agg）。十四节是 v21 自检补的 43 条，十五节是 v24 补的 9 条（率值 ≠ 百分数），十六节是 v26 补的 14 条（DOM 壳，重心是**跨壳交叉一致性**，见第 5 节第 20 条） |
| `scripts/mutate-chart.mjs` | 183 | `npm run mutate:chart`，31 个变异逐个验守卫 | 与 `chart.spec.js` 同批。**它改的是源文件**（ESM 导出绑定只读，运行时改属性会抛 TypeError），脚本**自己**在末尾逐字节比对原内容并在不一致时退 1 —— 别拿 `git diff` 当复原证据（未跟踪的新文件对它恒为空） |
| `scripts/mutate-data.mjs` | 145 | `npm run mutate:data`，5 个变异逐个验离散度守卫 | 与 `gen-mock-doc.mjs` + `bigdoc.spec.js` 第十二组同批。**它改的是生成器并且必须重跑生成**（断言读的是产物 `weekly-report.js`，不是生成器源码），所以 try/finally 里要复原三个文件：生成器 + md + js，末尾逐字节比对 —— 顺带它也是「生成器确定性」的证据：跑完一圈产物应当与开工前完全一致 |
| `src/pages/lab/lab.vue` 里的两个块 | 1196 | 页面内联 `<script module="rc" lang="renderjs">` + 选项式桥接 `<script>` | **echarts 壳本体（v19）**，也是本清单里唯一有 npm 依赖的一件（要 `npm i echarts`）。它不受第 0 节第 1 条约束，但**必须内联在页面里，不能做成组件**（v19 真机实测：组件内 renderjs 块不执行）。另需一个选项式 `<script>` 块接 callMethod，因为 callMethod 只认选项式 methods。**v26 补了第二个壳（DOM 自绘）：它没有新增任何 `script` 块**，只是 `script setup` 里的 `domBars` computed + 模板里一段 `v-if` + 样式，靠页面上的壳开关与 echarts 壳同位置切换。所以**若目标平台只做柱状图，可以只搬 DOM 壳，连 `npm i echarts` 都不用**（省掉实测 502 KB 视图层产物），这一条现在是有代码支撑的，不是推想 |
| ~~`src/components/bar-chart/bar-chart.vue`~~ | — | **v19 已删除** | 旧方案：把 renderjs 壳做成 `.vue` 组件。**它编译得过、不报错，但 App 真机上整个块不执行**（v18 对照实验证实）。删它是为了不让搬运者拷一个看上去很正常的错件 —— 要看正确写法请看 `lab.vue` |
| `scripts/check.mjs` | 96 | CLI 跑批，失败退码 1 | `package.json` 里的 `check*` 脚本 |
| `scripts/check-port.mjs` | 355 | **本清单的可执行部分（45 条）**，见第 5 节 | 无（夹具内联，故意不依赖任何 demo 文件） |

关于 mock 文件要说明一句，否则容易搬错：`src/mock/weekly-report.md` 是**测试夹具**而不是演示数据。
它存在的理由是「小样例测不出来的东西只有在真实体量下才暴露」（见第 5 节第 1 条）。
新项目接上真接口后，**同一批断言应该改成对着真实响应跑**，而不是把 54 条删掉。

---

## 2. 别当成品搬

- **`src/utils/providers.js` 的三家 URL 参数仍属「文档值」**（v15 更新：代码已全量实现，10 处 `throw TODO` 清零）。
  能搬的是代码，**不能搬的是“它对”这个结论** —— 参数名、经纬度顺序、mode 枚举均按各家官方文档拼，至今**零真机验证**（属 `docs/todo-v3.md` 的 T2.2）。
  两个具体欠账：① `qqmap.webFallback` 用的 `apis.map.qq.com/uri/v1` 其 `referer` 按文档要求是开发者 key，需 T0.2 实测确认；
  ② `openMapPicker` 靠 `uni.onAppHide` 推断唤起成功，各 ROM 行为不保证一致，超时值 `LAUNCH_TIMEOUT = 1200` 是拍的。
  搬过去后第一件事是跑一遍真机，然后把结论回填成每个 provider 对象里的注释。
- **`transform.spec.js` 的 1 条待补**：`与厂商公开值对照` 需要外部真值（用高德 Web 服务检索同一 POI 拿它的坐标做基准），本仓库没有。别把它改成 `pass: true` 来让总数好看。
- **阶段 6（真机渲染）整个未做**。所有性能与交互结论来自 H5 dev 与 Node 断言，App webview 与小程序端的实际表现**没有一行证据**。
- **图表壳的真机结论到 v19 为止是“分层成立、壳已搬对位置、echarts 仍零证据”**。实测链：
  ① **逻辑层无 DOM 已证实**（v17：`document`/`window`/`requestAnimationFrame` 全 `undefined`），而 `chart.js` 在真机逻辑层跑通了（页面显示 `104 行 → 8 柱` 与周期维度警告，这两个值只能由它算出）；
  ② **页面级 renderjs 已证实可用**（v18：`document=object`、探针节点被视图层自己改写）；
  ③ **组件级 renderjs 已证实不可用**（v18：同一页里组件内探针停在“未执行”）—— 所以旧版图空白的原因是壳放错了层，**不是 echarts 不行**；
  ④ 仍未验：`echarts.init` 能否成功、`:change:prop` 首次触发能否画出图、`callMethod` 能否送到选项式桥接块（点柱子看 `pickText` 变不变）。
  编译期证据（别拿它当运行时证据）：`app-service.js` 里 `zrender` **0 次**、`echarts.init`/`setOption` **0 次**；`app-renderjs.js`（513,068 字节）里 `zrender` **6 次（忽略大小写；大小写敏感为 5）**、`setOption` 14 次。
  ⚠ **更正一处旧数字**：v16 曾记为“25 次”，重测无法复现。可复现命令：`([regex]::Matches((Get-Content dist\build\app\app-renderjs.js -Raw), '(?i)zrender')).Count`。
  **这三件事失败时屏幕表现各不相同（图空白 / 红字报错 / 图正常但点不动），所以一轮真机就能定死 —— 别在只看过构建成功时说“选型成立”。**

---

## 3. 必须在新项目重新决定（不能照搬结论）

| 待定项 | 本仓库的取值 | 改判的代价 |
|---|---|---|
| **坐标系内部基准** | `CANONICAL_COORD = 'bd09'` | 若改 GCJ02，`transform.js` 的转换方向整体反转，且后端检索接口要换厂商 —— 远大于「多加两家选择」 |
| **默认主地图** | 数组首位 = 百度 | 会议笔记写的是高德，与本 Demo 全链路（检索 + 静态图 + AK）不一致，属未收敛分歧 |
| **后端 md 给几层** | 假定「每层都给一张表」 | 三选一，直接决定下钻走哪条路线（见第 5 节末） |
| **是否带周期这个正交维度** | 带（每张表是 `实体 × 13 周`） | 带则下钻必然丢周期约束（第 5 节第 4 条），要么接受要么要求后端给结构化层级字段 |
| **端范围** | App 单端 + H5 开发预览 | 微信小程序禁止拉起第三方 App，跳转方案在那一端整个不成立 |

前三项是**开口就能问清**的事，别用代码代替沟通。

---

## 4. 只属于 demo 的脚手架（别搬）

- `src/pages/lab/lab.vue`（1027 行）：实验台，样式不是交付样式。它的价值在**几段交互写法**——`v-for` 渲染表格而非 `rich-text`、30 行分页、drill 实例不进 `reactive`、多套断言共用一个渲染入口、⑤ 段的图与表**共用同一个 drill 实例**（所以图只是同一份 spec 的另一个壳，点柱子等于点行）。要看就抄这几点，别搬整页。
- `src/config.js` 的 `SHOW_LAB_ENTRY`、`pages.json` 里的 lab 注册：真机调试用的入口开关。
- `src/pages/index/index.vue` 顶部那条 `.lab-bar` 入口（v17）：**交付页里唯一的 demo 专用件**。它必须住在 `scroll-view` 外面才不会随消息滚走（旧写法放在开场白里，用户反馈“入口没找到”）。
  新项目里它应该根本不出现；若你为了真机调试留着，记得 `SHOW_LAB_ENTRY` 一行能关。
- `scripts/gen-mock-doc.mjs`（370 行）+ `scripts/probe-bigdoc.mjs`（150 行）+ `scripts/mutate-data.mjs`（145 行）：mock 生成器、探针、以及「离散度守卫不是装饰」的反向验证。新项目有真数据后，生成器的作用退化为「构造边界 case」，但**探针里那一段离散度测量要改成对着真数据跑** —— 「差异是结构给的还是噪声给的」这个问题不会因为换了真数据就消失。
- `server/.env` 里的三家 key：**验证型且已在对话/截图中明文出现过**，等同泄露。不要复制进新仓库，更不得写进任何提交物。

---

## 5. ★ 静默丢失清单（这份文档真正要保住的东西）

下面每一条都是**丢了不会报错、只会让数字悄悄错**的。`npm run check:port` 逐条做了行为断言，
本节说明「为什么它值得被守」。
⚠ 第 11–19 条属于图表路线（下钻柱状图），它们的成因、现场数字与 bug 时间线在 `docs/learn-chart.md`；
表格下钻那半圈（第 1–10 条居多）的对应文档是 `docs/learn-drill.md`。清单是索引，那两份才是解释。

1. **`toNumber` 必须锚定，且必须用整格转数**。
   写成 `body.match(/-?\d+(\.\d+)?/)` 再取 `m[0]` 的话，`'W38' → 38`、`'1号仓' → 1`、`'2小时' → 2`
   → 「周次」列被判定为可求和的数值列 → `agg: 'sum'`。**不报错、不崩、数字看着正常。**
   这条是 v12 把 mock 从 30 行撑到 3300+ 行才抓到的，**小样例永远测不出**。
   守它的有两个独立位置：`check:port` 的直接断言 + `bigdoc.spec.js` 里的 4 条。
   ⚠ 一个诚实的边界：只把正则改成非锚定、但仍用 `Number(body)` 转整格，行为**不会变**（`Number('W38')` 是 NaN，被 `isFinite` 挡住）。真正致命的是「取匹配子串转数」这个动作 —— 所以断言测的是症状（`toNumber('W38') === null`），不是实现写法。

2. **`inferAgg` 的文本列名黑名单优先级高于值形态**。
   「备注 / 编号 / 日期 / 周次 / 地址 / 联系人」这类列即使全是纯数字（`20260918`）也不能判 `sum`。
   原设计写的是「值形态 > 列名」，理由是名字猜不完而带 `%` 的值不会骗人 —— 这层道理仍成立，
   但**成立域不包括带单位的编码列**。这条推翻记录在 `mdparse.js` 的函数文档注释里，改的时候先看注释。

   ⚠ **本仓库实测过这条为什么必须单独守**：把 `isTextField` 整段短路后，
   `npm run check` 的 **94 条全绿**（因为 weekly-report 里根本没有全数字的文本列），
   只有 `check:port` 红了。即旧断言网对这个变异是**瞎的** —— 而删黑名单恰好是最容易被“简化”掉的一步。
   所以 `check:port` 的夹具里专门放了一列值全为纯数字的「日期」，它是目前**唯一**能单独抓住这个变异的测试。

3. **`splitRow` 必须处理 `\|` 转义**。
   直接 `split('|')` 会把「含竖线的备注」切成三格，整行列数错位。真实报表的备注列、地址列最容易含竖线。

4. **正交维度（周期）会丢失，但 `ctx` 必须被记录并在 UI 说破**。
   每张表是 `实体 × 13 周`，而同一个实体的 13 行全部命中同一个子层标题 —— 因为 md 的标题里没有周期位可存。
   点「杭州市 · W44」进去拿到的是杭州全部 13 周 130 行。
   `enter(label, ctx)` 把周期存进 `path` 只用于**展示**，它不参与定位。
   这不是实现偷懒，是「靠标题表达归属」这条约定的必然结果。**悄悄丢掉 = 用户以为自己在看 W44 的数据。**

5. **率值不可加**。
   占比 / 均值 / 单价下钻后不能求和，必须回明细用分子分母各自求和再相除。
   本仓库实测（杭州表 130 行）：完成率直接相加 = **11036.6%**，加权后真实值 **79.22%**；
   客单价直接相加 = **3442.2 元**。体量越大这类荒谬值越像“某个合计行”，越不容易被看出是错的。

6. **归一化命中要和精确命中区分上报**。
   表里写「杭州市」、标题是「杭州」，靠 `normLabel` 削后缀才能对上 —— 这是**猜**，不是确定。
   `matchedBy: 'exact' | 'normalized'` 必须一路传到 UI。削后缀也会误并（广东省 vs 广东店），
   同名标题会互相覆盖（已记 `drill.collisions`）。
   正式方案的正解是让后端在单元格里写 `[广东](drill://region/gd)`（仍是合法 md）。

7. **脏数据要进 `warnings`，不能抛异常也不能静默吞**。
   本仓库实测：17 条警告全部是「列数与表头不符」，行列不齐的行确实被截短（6 格 vs 表头 7 列）。
   四种缺数写法（`-` / `—` / 空串 / `N/A`）必须一律 `toNumber → null`，**不能当成 0**。

8. **瓶颈在渲染节点数，不在解析**。
   实测 190KB / 3328 数据行（生成器口径；`probe-bigdoc.mjs` 按 parser 数到 3331，差的是附录那 3 行 —— 两个数都对，不是 stale）
   的 md 全量重解析 **11.9ms**（区间 5–12ms）——
   所以「流式时必须做增量解析器」这个预判**作废**，逐 chunk 全量重解析 + 60–100ms 节流就够。
   真正会卡的是**单层最多 1008 个 `text` 节点**（143 行 × 7 列）：App webview 掉帧、小程序 `setData` 撑爆。
   **虚拟列表 / 分页是必做项，不是优化项。**

9. **`MODE_MAP[*].fallback` 必须是内部 mode 键，不能是厂商枚举值。**
   写成 `'walk'` 时 `MODE_MAP['walk']` 为 undefined → `resolveMode` 静默落到 driving →
   **用户选骑行、文案写「按步行打开」、跳过去是驾车**，不报错不崩。
   三个独立位置一起守：fallback 键合法性 + `supportedModes` × `MODE_MAP` 双源比对 12 组合 + 直接看 URL 里是 `type=walk`。
   同类风险泛化：**任何「同一种枚举在不同层用不同字面量」的映射表都会踩**，务必只允许一侧是真相源。

10. **列表的「展示文案」与「下标→数据」必须同源生成。**
    `buildSheetItems`（给用户看的字符串数组）与 `buildSheetIds`（`tapIndex` 回查厂商）若各排一次序，
    一旦加「上次使用排第一」这类重排就会错位 —— **文案显示高德、点下去跳腾讯**。
    本仓库的做法：两者都仅负责取 `sheetRows()` 的不同列，排序只经一次。
    为什么算静默错：跳转本身成功、无任何报错，除非肉眼比对否则没人发现。
    通用形式：**任何「渲染列表 + 按下标回查数据」的控件，下标必须来自同一次排序。**

11. **柱子的身份（key）必须是数据身份，既不能用渲染下标，也不能削后缀**。
    两种错法都不报错：用 `index` / `:key="'r' + ri"` 做身份，换层时动画会在**错误的两根柱之间**插值 —— 看着很顺，实际在说谎；
    用 `normLabel`（削「仓/市/店」后缀）做身份，「广东省」与「广东店」撞 key，**两根柱静默合成一根**，柱数变少而总量看着正常。
    所以 `chart.js` 的 `entityKey` 刻意只做 `trim`，并在注释里写明为什么不复用 `normLabel`。
    判据：柱数 == `distinctEntities(表).length`（跨源比对，不是自己跟自己对）。⚠ 这条有反面教材：`drill.js` 里 `normLabel` 造成的同层覆盖是**已知且已记** `collisions` 的（第 6 条），别把它当成可以照搬到图表身份的写法。

12. **跨层传的 option 必须 JSON-safe**。
    App 端逻辑层 → renderjs 视图层只能靠 `:prop` 序列化，**函数字段会静默消失**（不报错、不崩，就是 undefined）。
    典型形态：把 `tooltip.formatter` 写在逻辑层 → H5 上一切正常，真机上 tooltip 空白。
    正解：`toEChartsOption` 不输出任何函数，需要函数的东西（formatter）在 renderjs 层补上；`lab.vue` 的 `rc` 块另有 `findFns()` 反向检出漏网的函数。
    通用形式：**任何跨层传递的配置，先问一遍「JSON 往返后键路径还全等吗」。**

13. **量纲与基线：率值列聚合只能 avg，轴必须含 0**。（“要否 ×100”于 v24 被推翻了半句）
    `toNumber('90%')` 给的是 **0.9 而不是 90**；若列元信息写着 `unit: '%'` 而柱高仍是 0~1 小数，图上就会标成「0.9%」—— 静默错 100 倍。
    **这不是假想**：本轮写 `chart.js` 时就是这么错的，由量纲自洽断言当场抓出。
    但当时刻的修法是 `scale = agg === 'ratio' ? 100 : 1` —— **这一半 v24 被推翻了**：
    `ratio` 的语义只是「不可求和、要取均值」，它推不出「这列是百分数」。
    拿列名正则（率/占比/人均/单价/客单…）判出的 ratio 列里，**客单价的格子里没有 %**（`62.7` 是元），
    于是旧实现把 62.7 元画成 **6,270%** —— 同样不报错、不崩，而完成率那列看着完全正常。
    正解是把两条判据拆开：**「不可求和」由列名 + 值形态共同定，「是百分数」只由值形态定**
    （`toNumber` 已在每格记了 `ratio` 位，全带 % 才放大；混杂则按不带 % 画并报警）。
    守它的是 `chart.spec.js` 第十五组 9 条 + 4 个变异（`scale_from_name_only` 等），成因见 `learn-chart.md` 第十一节第 14 条。
    另一半是轴：`min` 交给 ECharts 自动取值会把 5% 的真实差画成两倍高 —— 这是图表路线特有的「数字对、图形骗人」。
    v21 把它说得更准：这条的真正意思是**「轴必须包含 0」而不是「下限必须是 0」**——
    恒给 0 会把负值柱子整条裁掉（亏损、环比差值这种列看上去就是「没数据」），所以有 `spec.axisMin` 向下包住负值，基线仍从 0 读。

14. **投影层（`spec → option`）不得假设 spec 字段齐全，且必须自己兜住异常**。（v21 实测白屏）
    `buildBar` 的早退分支以前只返 5 个字段，而 `toEChartsOption` 读 `spec.animation.enabled` → `TypeError`。
    页面里的 `try/catch` 只包了 `buildBar`，投影在**另一个 computed** 里裸调 —— 投影一抛就是**渲染期异常，整页白屏**。
    触发条件也很沉默：一张只有表头的表、一个首列全空的表、一个新加的空白子层都会命中，而正常数据下永远不响。
    正解两处：早退分支从单一真相源 `EMPTY_SPEC` 展开（不另写一份），投影 computed 自己 `try/catch` 兜一个空 series。
    通用形式：**只要一个纯函数的输出会喂给渲染链路，它的异常就得当白屏预防。**

15. **视图层回传点击不能只带下标**。（v21）
    从逻辑层改了 spec 到视图层重绘完成之间有一个窗口，期间用户点的还是旧图，回传的 `dataIndex` 却会被拿去查新 `bands` ——
    结果是**「点杭州、进了宁波」这种不报错的数据错**。
    正解：壳回传 `{ i, key }`（`key` 取 data item 上的 `itemId`），接收端 `pickBand` 优先认身份；
    身份在当前 bands 里找不到就返回 `null` 让页面明确拒接（「载荷对不上，已忽略」），**不得退回按下标猜**。
    通用形式：**任何「视图层回传下标 → 逻辑层按下标查数组」的通路，都要重看一遍这条。**

16. **错误提示不能写进图表挂载容器**。（v21）
    给 echarts 挂载的那个节点赋 `textContent` 会把它内部的 canvas 子树整体清掉，而 `this.chart` 仍指向已脱离文档的实例，
    之后每次 `setOption` 都画在空气里 —— **图再也回不来**。只在出错时触发，所以平时根本看不出来。
    正解：另开一个独立节点（本仓库是 `#chart-msg`）写视图层错误。
    同理：要叠在图上的东西必须是容器的**兄弟**，不能塞进容器里面（`echarts.init` 会接管容器内容）。
    但“能不能叠”是另一个问题，见第 18 条。

17. **尺寸重绘有两条路，它们盖的不是同一种场景**。（v21 浏览器实测分出来的）
    `window.addEventListener('resize')` 只管转屏 / 分屏 / 键盘这种**视口**变化；
    只改外层布局（父级 `max-width`、字体缩放、兄弟节点增减）时视口没变，**它不触发** ——
    实测那时 canvas 保持旧尺寸、图区直接发黑/被裁。
    正解：优先用 `ResizeObserver` 盯容器本身（配 rAF 合帧，否则容易碰出 loop 噪声），`window resize` 当兜底。
    代价记账：官方禁止卸载钩子（下面第 ④ 条），所以两个监听都摸不掉，只能靠 webview 回收；
    将来页面改成不销毁的复用容器，这里会变成泄漏点。

18. **往第三方渲染产物上叠按钮，先问能不能不叠**。（v22，用户实测发现的遮挡）
    绝对定位盖在 echarts 容器上需要两件事同时成立：① `z-index` 能压过库自己插进去的 DOM；
    ② 那块区域恰好是空白。② 只在顶层成立 —— v20 当时就在注释里记了一句「左上角是空白区，不遮挡数据」，
    那句话只对**只有 8 根矮柱的顶层**成立；下钻后柱子变高变密，那颗 back 按钮就挡住了数据。
    而 ① 本仓库从头到尾只有一张静态截图证据，始终没拿到真机证据。
    正解：正常流里一上一下两个盒子（`flex-direction: column` + 按钮 `align-self: flex-start`，
    不写 `align-self` 子项会 stretch 满整行，看着就成一条横杆）。**依赖从两条降到零条，遮挡风险从“看布局”变成恒为 0。**
    通用形式：叠层方案能换掉就换掉，因为它把一个小样式问题变成了“得靠真机才能结帐”的待验项。

19. **mock 里的“差异”必须是结构给的，不是噪声给的**。（v23，用户一眼看出“你这数据差异都太小了”）
    旧生成器每张表所有实体共用一个基数（L1 260000 / L2 32000 / L3 2600），只乘 `0.7 + rand()*0.6` 的均匀噪声 ——
    **期望值完全相同**，柱高差异在数学上根本不成立。噪声只能让柱子长短不一，**不能让量级不一样**，图上 8 根柱齐刷刷等高。
    正解是分三层给差异：排名权重（大区量级 1.0M→90k，城市/站点权重**之和≈1** 以保证父子量级自洽）
    × 季节因子（W38 0.82 → W46 双 11 1.90，实测峰谷 2.1 倍）× 与体量相关的率值（完成率随体量下降、客单价随体量上升）。
    噪声保留但降到 ±10%，它的职责改成“不像公式拉出来的”而不是“制造差异”。
    两个踩过的坑：
    ① **量级数组必须与实体数组的键序对齐**。写成 `名字 → 量级` 的对象时我按直觉把东北排在西北前面，
       而 `REGIONS` 的键序相反 —— 结果行序自带一处跨越，`l1_no_jitter` 变异**漏网**（又是变异测试抖出来的）。
    ② **别指望改数据能修图的观感**：`chart.js` 的 `buildBar` 里 `bands.sort` 按值排序，所以柱状图永远是从大到小的阶梯；
       数据侧加抖动修的是“行下标与体量排名完全同向”这个**夹具自身**的生成味，不是渲染结果。
       （我一开始把阶梯归因给数据，白改了一轮。）
    通用形式：**凡是“用眼睛才发现数据假”的地方，都要把它量成断言**（柱高 max/min、跨周峰谷、率值分位差、父子比），
    并用 `npm run mutate:data` 反向验证这些断言不是装饰。

20. **两个壳并存时，“各自自洽”不等于“说的是同一件事”**。（v26，DOM 壳落地时新增）
    `chart.js` 现在有两个出口：`toEChartsOption`（跨层给 echarts）与 `toDomBars`（给 DOM 自绘），它们读同一份 `chartSpec`。
    危险不在单个壳算错，而在**两个壳分岔**：用户切过去只会说「换个壳反而看不清了」，而各自的断言集全绿。
    这不是假想：变异 `dom_rotate_threshold_split`（把 DOM 壳的斜排阈值从 `>6` 改成 `>12`）它自己完全自洽（仍然是「柱多就斜排」），
    但 11 根柱那一层两个壳分岔 —— **只有跨壳比对的那条断言能抓，单壳断言一条都不会红**。
    所以判据是四条交叉项：柱序 == `xAxis.data`、`heightPct` 与柱值对同一个 span 成比例、显示文本逐柱相等、斜排阈值同判据；
    `check:port` 另用一条**独立夹具**的跨壳一致性闸守这件事（不依赖 spec 文件里的断言条数）。
    同批补一条 DOM 壳专属的静默位：`span = ticks.top - axisMin` 为 0 时算出 `NaN` 写进 `style`，
    浏览器**直接无视那条声明**，柱子全部塌成 0 高且不报错（echarts 拿到 NaN 至少会在控制台叫一声）。
    所以 `toDomBars` 里那道 `usable = bands.length > 0 && span > 0` 不是防御式花架子，有专条断言与专条变异盯它。
    通用形式：**同一个数据源有多个渲染出口时，一致性必须显式断言，不能靠“它们都读同一份 spec”这句话**。

> `check:port` 已对第 **1–7** 条做了行为判据，对第 **11–18** 条做了结构/纯度/条数与 v21 新补的四项包络（共 45 条，全部不依赖 demo 文件；v15 由 31 → 32，v16 由 32 → 37，v21 由 37 → 42：新增 chart.js 导出面、空表投影不抛、pickBand 语义、renderjs 卸载钩子与错误落点五项，v22 由 42 → 43：第 18 条的布局回归位，v23 由 43 → 44：`mutate:data` 入口存在性，v24 条数不变但把 chart 的阈值由 88 抬到 97，v26 由 44 → 45：`toDomBars` 进导出面 + 第 20 条的跨壳一致性闸，并把 chart 阈值由 97 抬到 111）；
> 第 8 条是结构性认识，测试守不住，只能靠本文传递 —— 搬的时候自己记得。
> 第 **9–10** 条由 `providers.spec.js`（44 条）守着，并用 `npm run mutate:providers` 反向验过：5 个变异全被抓到。
> 第 **11–17** 条由 `chart.spec.js`（111 条）守着，并用 `npm run mutate:chart` 反向验过：31 个变异全被抓到。
> 第 **20** 条（两个壳的一致性）由 `chart.spec.js` 第十六组 14 条 + `check:port` 一条独立夹具闸守着，
> 7 个 DOM 壳变异全被抓到 —— 其中 `dom_rotate_threshold_split` **只能被跨壳断言抓到**，它是这条认识存在的理由本身。
> 第 **18** 条由 `check:port` 一条文本断言守着（`.chart-back` 规则块里出现 `position` 就红），已用变异反向验过：
> 把 `position: absolute` 塞回去 → 42/1 退码 1，改完逐字节比对 MD5 确认已复原。
> 第 **19** 条由 `bigdoc.spec.js` 第十二组（6 条离散度断言）守着，并用 `npm run mutate:data` 反向验过：5 个变异全被抓到 → 54/0，跑完生成器与两份产物逐字节复原。
>
> ⚠ **v16 的一条过修记录，值得照搬做法而不是照搬结论**：`mutate:chart` 初跑时，key 变异是靠「spec 自身抛异常」被记成抓到的 ——
> 那是低质量覆盖：断言集一条也没跑完，汇报时说不清守住了什么。根因在断言里写了 `spec.bands.find(...).value`，
> key 一旦失去区分度整个 spec 就崩。改法是加 `bandOf()` 兼容取值（取不到返回 `{ value: null }`），
> 改完同一个变异被 **12 条具体断言**抓到。**凡「靠异常抓到变异」的覆盖都要这样重做一遍。**
>
> ⚠ **v21 又添了一条同类记录**：变异 `null_all_no_warning` 第一轮**漏网**。
> 原因不在实现而在断言：两条 warnings 分支的文案都含「取不到数值」四个字，拿它当判据等于只钉住了一个分支。
> 改法是两套文案各钉各的（「图会是空的」 vs 「1 个实体取不到数值」+「排到末尾」）并补一个部分空夹具。
> **判据用公共子串 = 伪覆盖；变异测试能把这件事抖出来，靠眼睛看不行。**

---

## 6. 环境前提（少了就跑不起来，且报错信息很误导）

- **`package.json` 不要加 `"type": "module"`** —— 会干扰 uni-app 构建。
  Node 跑断言靠命令行标志 `--experimental-default-type=module` 把 `src` 下的 `.js` 当 ESM 解析。
  本仓库 Node v20.19.0 实测**不带这个标志也能跑**（该版本默认开了模块语法探测），
  但 **Node 18 / 20.10 等版本会挂**。所以标志保留，别因为"我这能跑"就删 —— 删了就是在赌对方的 Node 版本。
- **`providers.js` 已改成相对路径引 `./constants.js` / `./transform.js`，因此可被 Node 直接 import**（v15）。
  仍走 `@/config.js` 别名的是 `ai.js` 与 `mapJump.js` —— 它们无法在 Node 里 import，所以**永远不要给它们写靠 Node 跑的断言**。
  新项目里任何想被断言网住的 utils 模块都适用同一条：**不得依赖 `@/` 别名**（根因：root `package.json` 不能加 `"type": "module"`，Node 也解析不了 vite alias）。
- **`weekly-report.js` 是生成产物**（改 md 必须跑 `npm run gen:mockdoc` 重出 js），且写入时用 `JSON.stringify` 而非模板字符串 —— 模板字符串会吞掉 `\|` 里的反斜杠，转义竖线这个坑当场消失。
  **当初否决了 vite 的 `?raw` 导入方案**：App 端未验证、Node 跑断言时也不认。
- **Windows 下动态 `import()` 必须传 `file://` URL**，传 `d:\...` 绝对路径会报 `Only URLs with a scheme in: file, data, and node`。本仓库的 `check-port.mjs` 自己就踩过（`pathToFileURL` 修）。
- **PowerShell 控制台看 UTF-8 输出会乱码**（`Get-Content` 默认 ANSI）。要读中文产物先 `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8`，或直接用文件读取工具。
  ⚠ **v23 又挖出同一根因的第二种错法：ANSI 默认编码不止花屏，它会把行合并**。
  实测同一份 UTF-8 md：`(Get-Content file).Count` = 3501，`(Get-Content file -Encoding UTF8).Count` = 3537，
  PowerShell 5.1 + cp936 下**静默少了 36 行且不报错**。拿它当“文件多少行”的真相源就会钉出一个错数字（本轮就错了一次）。
  数行数要么加 `-Encoding UTF8`，要么用 node（`split(/\r?\n/).length`）；而项目内部的口径是 `gen-mock-doc.mjs` 自报的 `lines.length`。
- **grep 产物时，中文字面量可能被转成 `\uXXXX` 而得假阴性**（v18 实测）。同一个 `uni build -p app` 产物里：
  `app-service.js`（模板编译结果）保留中文原文，而 `app-renderjs.js` 经 terser 输出为 **大写**转义（`已执行` 变成 `\u5DF2\u6267\u884C`）。
  直接数中文会得到 0 次，看起来像“代码没打进去”。稳妥做法：**验证分层时用 ASCII 标识符（`chart-dom` / `onChartPick` / `zrender` / `setOption`）**，
  非要数中文就用 `(?i)\\uXXXX` 转义形式。本仓库靠这条才确认两个 renderjs 块真的进了视图层。
- **页面样式根本不在 `app-service.js` 里**（v20 实测）。App 端 scoped 样式单独出 `dist/build/app/pages/<页>/<页>.css`，
  H5 出 `assets/<页>-<hash>.css`。只 grep js 时 class 名计数会远低于「模板 + 样式」之和，又是一个误判成“样式没打进去”的坑。
  要证样式就直接读那个 css —— 顺便还能验 rpx → rem 换算（`420rpx` → `13.125rem`）和 scoped hash 有没有注上。
- **renderjs 的五条硬约束（来自官方文档或真机实测，不是推断）**：
  ① **vue3 项目不支持 `<script setup>` 写法** —— 所以 `lab.vue` 里的 renderjs 块用选项式 `export default`，而页面主体仍是 `script setup`；
  ② 官方**不建议在 renderjs 里直接 import 大型类库**，推荐动态创建 `script` 注入 —— 本仓库先走 import（vite 打进视图层 chunk，实测 `setOption` 14 次全在 renderjs 侧），真机若报体积超标/`echarts` 未定义就改注入 `static/echarts.min.js`；
  ③ `this.$ownerInstance.callMethod()` **只能调逻辑层 vue 选项式里的 `methods`** —— 而宿主页面是 `script setup` 时那里根本没有选项式 methods，所以 `lab.vue` 额外开了一个普通 `<script>` 块放 `onChartPick/onChartEnv/onChartErr`，靠模块级变量 `chartHooks` 接回 setup。**不做这个桥，点柱子会静默落空**；
  ④ **不支持 `beforeDestroy` / `destroyed` / `beforeUnmount` / `unmounted`**（v18 补，本仓库真踩过：旧 `bar-chart.vue` 写了 `beforeUnmount` 做 `dispose`）。
     它的实际后果不是“少一个钩子”，而是**没人知道它会不会让整块 renderjs 初始化失败** —— 往视图层块里写卸载钩子是待验证风险项，不是风格问题；
  ⑤ ★**块必须内联在页面里，不能放在 `.vue` 组件里**（v18 真机对照实验、v19 定论）。官方只写了一句“目前仅支持内联使用”，未解释组件算不算 —— 现在有了答案：**不算**，且失败方式是静默的（编译通过、不报错、图就是空白）。这是本清单里代价最大的一条，因为一个“看上去很正常的组件壳”可以跟正确写法并存好几轮真机测试而不被发现。
  平台矩阵：App √（2.5.5+、仅 vue）/ H5 √ / 小程序 x。**小程序端要图得另走一套（canvas 组件或 uCharts），本样板的图表壳不适用于它。**
- **echarts 得按 6.x 写，v21 实装版本 6.1.0**（`node_modules/echarts/package.json` 量出来的，不是文档推的）。两条已踩过的差异：
  ① `grid.containLabel` 在 v6 是 **legacy 开关**：不 `use(LegacyGridContainLabel)` 就会打控制台警告，
     且走 `layOutGridByOuterBounds(..., 'axisLabel', ...)` 这条降级支（只算轴标签、不算轴名）；
     不写它则走默认 `outerBoundsMode:'auto' + outerBoundsContain:'all'`，**本来就会把标签与轴名一起收进容器**。
     本仓库靠浏览器实测发现这句（控制台只有一条警告，功能看着完全正常），现在**刻意不写 containLabel**；
     降到 echarts 5.x 的目标仓库需改回 `containLabel: true`（v5 没有 outerBounds）。
  ② `getInstanceByDom` 靠的是 `setAttribute('_echarts_instance_', id)`，所以直接读 `el._echarts_instance_` 探不出来：
     `el._echarts_instance_ !== undefined` 恒为 false —— **拿它当「echarts 没挂载」的判据会误判**，要用 `getAttribute`。
- **改带 renderjs 的多块 SFC 后，H5 dev 的 HMR 不可靠**（v21 实测）。
  控制台会报 `Single file component can contain only one <script> element` 然后某个资源 500，
  但 `npx uni build` 同样源码能过 —— **那不是语法错，是 HMR 路径处理不了三块 script（`<script>` + `<script setup>` + renderjs）**。
  后果很坑：你在浏览器里看到的是旧代码，会误判「修改没生效」并去做多余的返工（v21 白跑一轮）。
  做法：改完 lab.vue 必须**整页刷新或重启 dev server**，并先用一个只在新代码里存在的标识（本仓库是那一行 `Y：` 标签）
  判新旧，再开始看行为。

---

## 7. 搬完之后怎么算成功

在新仓库根目录跑下面几条，**期望值如下**：

```
npm run check:port        → 通过 45 / 失败 0
npm run check             → 合计：通过 256 / 失败 0 / 待补 1
npm run mutate:providers  → 全部变异都被抓到，守卫不是装饰。
npm run mutate:chart      → 全部变异都被抓到，守卫不是装饰。＋末行「chart.js 已逐字节复原。」
npm run mutate:data       → 全部变异都被抓到，离散度守卫不是装饰。＋末行「生成器与两份产物均已逐字节复原。」
```

（v16 现值：check 138 → 183，check:port 32 → 37；v21 现值：check 183 → 226（`chart.spec.js` 由 45 → 88），check:port 37 → 42，`mutate:chart` 由 6 个变异 → 20 个；v22 现值：check 不变，check:port 42 → 43；v23 现值：check 226 → 233（`bigdoc.spec.js` 由 47 → 54），check:port 43 → 44，新增 `mutate:data` 5 个变异；
v24 现值：check 233 → 242（`chart.spec.js` 由 88 → 97），check:port 条数不变 —— ⚠ **这一轮当时漏改了上面 `npm run check` 那一行，所以 233 从 v24 起就是旧数字**，v26 才把它补正（这里记一笔，是为了让下一个人知道：表里的数字会陈，不跟着改就是错的）。
v26 现值：check 242 → 256（`chart.spec.js` 由 97 → 111），check:port 44 → 45，`mutate:chart` 由 24 个变异 → 31 个。
为何 `mutate:chart` 必须看到末行那句而不是自己去跑 `git diff`：它靠改写 `chart.js` 做源码级变异，而 **`git diff` 对未跟踪文件恒为空**，拿它当复原凭据等于没验。）

- 前者守的是**不变量**（纯函数没被污染、锚定还在、归一化还在、断言网还在、环境前提还在）。
- 后者验的是**逻辑对不对**。
- 两条都绿才叫搬完。**只有后者绿说明断言网在但实现被改坏了判据；只有前者绿说明结构齐但逻辑本身错了。**

写 mock 时如果加新表，遵守本仓库三条纪律：

- **先量后钉**：新数据先跑 `scripts/probe-bigdoc.mjs` 打中间量，看到实际值再写期望值。
  否则断言红了分不清是实现 bug 还是期望写错。
- **凡被断言依赖的边界形态，必须用固定行号规则化注入**。本仓库 v12 用 1.5% 概率注入缺数，
  结果断言查「杭州表·完成数列」时命中 0 个，**测试直接飘**。概率注入只负责真实感，不负责覆盖率。
  推论：往数值公式里加东西时，**保持每行 `rand()` 消耗次数不变**（本仓库靠实体名哈希做抖动而不占随机序列），
  否则固定行号的脏数据注入会集体漂移，上一两条纪律当场作废。
- **差异靠结构不靠噪声，而且要把“到底有没有差异”量成断言**（第 5 节第 19 条）。
  改完数值公式必须跑 `npm run mutate:data` —— 它比“看一眼图觉得有差异”可靠，因为后者会连错两轮还不发现问题。

---

## 8. 这套样板证明不了什么

搬走之前把边界一起搬走，否则会把结论用过头：

- `src/mock/weekly-report.md` 的形态（每层一张表、表名 = 父层某行首列值、实体 × 近 13 周）
  **是本仓库自己按理想约定生成的，不是后端产出**。体量只能证明前端处理得住，**不能证明后端会给**。
  这句话必须在新项目里重新问一次。
  v23 补一句：里面的**数值分布**同样是我按理想业务约定拍的（大区量级阶梯、双 11 周峰、完成率随体量下降），
  它只保证“读上去像有层次的业务数据”，**不是任何真实业务的量级基准** —— 别拿它校准阈值或做容量估算。
- 下钻路线「靠标题归属」是**隐式约定**，md 语法层面不存在父子关系。它能跑 ≠ 它稳。
- 所有数字来自 H5 dev server 与 Node 断言，**没有真机证据**。跳转链上尤其如此：
  三家 scheme 的参数名与经纬度顺序全按官方文档拼，弹层弹出、唤起成功、未装兜底 三件事**一件都没在真机上看过**。
- 三种下钻路线的取舍（每层给表 > 只给明细前端 group by > 只给汇总回问 Agent）里，
  **只有路线 ① 被实现并验过**。路线 ② 未实现 —— `drill.js` 里没有 `groupBy`，
  只有 `naiveSum` / `weightedRatio` 两个用来演示“率值不可加”的函数；路线 ③ 未做。
- **图表这一层的证据：纯函数对 + 编译分层对 + H5 浏览器实跑对（v21），但 App 真机仍零证据**。
  v21 拿到的硬证据（本地 H5，真 DOM）：canvas 出图、点柱子确实下钻（三层）、back 逐层回退且顶层变灰、
  完成率列轴与 tooltip 都带 `%`、11 柱层标签斜排不重字、容器改窄 canvas 跟着重绘、console 零 error。
  v22 又补一条几何实测（同样只在 H5）：back 条与 canvas 的矩形交集面积 0、`getComputedStyle().position` 为 `static`。
  v23 补两条（也只到 H5）：两张截图证实柱高真的拉开了（顶层 18.3M→1.07M 约 17 倍、下钻 3.87M→0.43M 约 9 倍，Y 轴跟着进到千万量级）、
  console 零 error 零 `[ECharts]` 警告。但那一轮的 pick 探针两次都报「dataIndex 未触发」——
  **即本次合成点击没能走通 `pickBand` 这条路**，点柱子下钻这件事的证据仍只有 v21 那一轮，别把 v23 的“图对了”当成“点击也对了”。
  仍未看的：App 真机上 `echarts.init` 能不能跑、`:change:prop` 首绘、callMethod 能不能送到逻辑层桥
  —— **这三件在真机上仍一件没验，不能拿 H5 的结果当它们的结论。**
  （v20 之前还有第四件「绝对定位按钮会不会被原生层盖住」：v22 把按钮改成正常流并列盒子后**这条待验项直接作废** ——
  不是验过了，是不需要它成立了。见第 5 节第 18 条。）
  选型本身的代价也要记账：视图层 chunk 实测 `app-renderjs.js` 约 **500KB**（513,716 字节 v21 重量，含 echarts+zrender），
  动画节奏、默认 tooltip、主题全在库手里 —— 这些只能靠 spec 层隔离来保证可逆，不能靠断言保证正确。
