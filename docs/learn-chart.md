# 下钻柱状图是怎么跑通的

配套代码：`src/utils/chart.js`（505 行）、`src/utils/mdparse.js`、`src/utils/drill.js`、
`src/utils/__tests__/chart.spec.js`（607 行 / 111 条）、`scripts/mutate-chart.mjs`（31 个变异）、
`src/pages/lab/lab.vue` 第 ⑤ 段（含 677–853 行的页面级 renderjs 壳与 206–228 行的选项式桥）。
跑法：`npm run check:chart`；或开 H5 进实验台 ⑤ 段，直接点柱子、点「换 Y 列」、点「换壳」。

> ### ⚠ 技术选型：v25 标「待定」，v26 已定案（只做柱状图 → DOM 壳已落地）
>
> 下面讲的 echarts + renderjs 是 **A 方案**，它不是已定稿的唯一答案。v25 曾把三个备选全列在桌上：
> **A. echarts + renderjs** / **B. DOM 自绘壳** / **C. canvas 自绘**（另有 D：uCharts / lime-echart 等适配层）。
> 分界线只有一条，取决于业务而不是技术：**只做柱状 → B 最省；要做折线 → B 出局（`<view>` 画不了折线）。**
> **v26 用户已答：折线和曲线不做，只做柱状图。**所以 B 从纸面选项变成了代码 ——
> `chart.js` 的 `toDomBars()` 与 `lab.vue` ⑤ 段的壳开关。**两个壳现在同时存在、读同一份 spec**，
> 对照与账目见第十四节 14.0，待办与定案过程见 `todo-v3.md` T4.5。
>
> 本文其余部分讲的**因果与约束**（分层纯度、JSON-safe、命中回查、率值量纲）**与选型无关** ——
> 这正是当初隔一层 spec 的唯一目的，也是它第一次拿到实证：补上第二个壳，**spec 一行没改**，
> 111 条断言只增不减。

> **先说清楚这份文档的证据边界**：
> ① 数据是我自拍的 mock（`scripts/gen-mock-doc.mjs` 生成），只证明「后端若给成这种形态，前端能画对并钻得动」，
> 不证明任何真实业务的量级；② **纯函数那一半有 111 条断言，跨层那一半（echarts 起得来、点击回得来）至今零真机证据**，
> 两轮 H5 截图的 `pickText` 都停在「dataIndex 未触发」。所以本文凡是写「已跑通」的地方都指逻辑层，
> 指到图上一律写「未验」。这两句话汇报时必须一起说。
>
> **与 `learn-drill.md` 的分工**：那份讲上半圈 —— 「拿着被点行的标签，怎么找到下一层」。
> 这份讲下半圈 —— 「同一张表怎么变成图，图上的点怎么把语义送回上半圈」，
> 以及那份没答的那个问题：**中间为什么要隔一层 spec**（这是 T3.6 欠的账，本文就是还它）。
>
> **读法**：一、二节建立形状感，三节是本文的命题，四～八节按「spec 里 / 投影出去 / 点回来」的顺序讲三段边界，
> 九节之后是数据、数字、bug 史和自查题。每节末尾标 ★ 的那句是可以抄进别的项目的结论。

## 一、三分钟版本

```
WEEKLY_REPORT_MD（3538 行 / 190KB 本地 mock，零请求）
  → parse()                    src/utils/mdparse.js    → blocks / sections / warnings
  → createDrill()              src/utils/drill.js      → 一个可 enter/back/popTo 的层级栈
  → buildBar(table, opts)      src/utils/chart.js      → spec（我们自己的中间表示）
  → toEChartsOption(spec)      src/utils/chart.js      → option（纯数据，JSON-safe）
  → :prop + :change:prop       lab.vue 模板 132 行      → 跨层送进视图层（会做序列化）
  → rc.apply()                 lab.vue 608–784 行      → echarts.init / setOption(opt, true)
  → chart.on('click')          同上                     → { i: dataIndex, key: itemId }
  → $ownerInstance.callMethod  lab.vue 174–196 行桥     → onBar(payload)
  → pickBand(bands, payload)   src/utils/chart.js      → 具体那一根柱（认 key 不认下标）
  → drill.enter(label, ctx)    src/utils/drill.js      → 栈加一层，curTable 变，图自动重算
```

| 环节 | 住在哪 | 行数 | 有没有断言 |
|---|---|---|---|
| md → `{columns, rows, agg}` | `src/utils/mdparse.js` | 237 | ✅（`drill` + `bigdoc` 两套都依赖它） |
| table → spec | `src/utils/chart.js` 的 `buildBar` | 430（整个文件） | ✅ `chart.spec.js` 97 条 |
| spec → option | `src/utils/chart.js` 的 `toEChartsOption` | 同上 | ✅ 含 JSON 往返断言 |
| option → canvas | `lab.vue` 页面级 renderjs 块（608–784 行） | — | ❌ 只能靠浏览器/真机看 |
| 点击 → 逻辑层 | renderjs 的 `chart.on('click')` + `chartHooks` 桥 | — | ❌ 只有 `pickText` 探针 |
| 载荷 → band | `chart.js` 的 `pickBand` | 430 | ✅ 第十二组 6 条 |
| band → 下一层 | `drill.js` 的 `enter` | 213 | ✅ `drill` 33 条 + `bigdoc` 54 条 |

三条一句话结论：

1. **图与表是同一个 `drill` 实例的两个壳。** 点柱子和点表格行走的是同一个 `enterLayer()`，
   所以「图上画了 11 根柱、表里点不动」这种分裂状态在结构上就不会出现。
2. **所有会被静默弄错的判断都在纯函数层。** 折叠、聚合口径、能不能下钻、点击落在哪根柱、轴包不包含 0 ——
   全在 `chart.js`，全可被 Node 断言；壳里只剩 DOM / echarts / 事件。
3. **逻辑层 → 视图层那条边界会做 JSON 序列化，函数会被静默丢掉。**
   这一条决定了投影层的全部写法：`toEChartsOption` 不 import echarts、不输出函数、`formatter` 只能挂在壳里。

★ 一句：判断「这层要不要 spec」的标准不是洁癖，而是**「这里有没有一个不报错的错」**。有，就必须把它放进能被断言的纯函数里。

## 二、一张表是怎么变成一根柱子的（走一遍真实数据）

下面的数字是跑出来的，不是估的（复现命令见第十节）：

```
全国表  104 行 × 7 列  → buildBar →  8 根柱（= 8 个大区 × 13 周折叠而来）
        首柱 华东 18,283,153 / 末柱 港澳台 1,069,477   最大最小差 17.1 倍
        y=订单数:sum mode=sum scale=1 unit=""  ticks=5,000,000 / 20,000,000  axisMin=0
        animation.stagger=15（8 ≤ MAX_ANIM_BANDS 40）  warnings=1（周期维度会丢失）
        可下钻柱数 8 / 8

点第 1 根 → 载荷 { i: 0, key: '华东' } → pickBand → enter('华东') → drill.path 加一层

华东表    143 行 → 11 根柱  首柱 上海 3,865,355 / 末柱 济南市 430,858（9.0 倍）  可钻 6
点「杭州市」→ enter 命中，matchedBy='normalized'（表里写「杭州市」，标题是「杭州」）

杭州表    130 行 → 10 根柱  首柱 高新仓 518,702 / 末柱 南山仓 93,018  可钻 0（站点层是叶子）
```

同层点「换 Y 列」得到的 `morphState` **不是恒定的**，下表是当场量出来的（默认列 = 订单数）：

| 换成的列 | 全国层 | 华东层 |
|---|---|---|
| 完成数 | `same` | `reorder` |
| 完成率 | `reorder` | `reorder` |
| 客单价 | `same` | `reorder` |

两个值都出现过，而且同一个列在不同层还能给不同答案（而 `全国 → 华东` 那种真的下钻给的是 **`different`**）——
这就是为什么这里必须是三态而不是一个布尔（第六节）。
顺带说一句量纲：换成 `完成率` 时柱高口径从 `sum` 变成 `avg` 并带 `%`（因为格子里真有 %），
而换成 `客单价` 时只变 `avg`、**不放大也不加 %**（格子里没有 %）—— 这一条 v24 之前是错的，见第十一节第 14 条。

两个必须在这里说清的换算：

- **为什么要折叠**：真实体量下每层上百行，但那是「实体 × 13 周」的展开，不是 143 个分支。
  直接画会得到 143 根柱子，而 UI 上「有 143 个可点的东西」是彻头彻尾的误导。
  `buildBar` 按首列 `entityKey` 分组，所以 `bands.length` 恒等于实体数 —— 这条有断言直接跟
  `drill.distinctEntities()` 交叉比对（两个独立实现必须说同一件事）。
- **为什么柱子永远从大到小**：`buildBar` 里有一句 `bands.sort(...)`，取不到值的排末尾但不丢掉。
  所以「图是阶梯」是渲染层决定的，**跟 mock 数据长什么样无关**（这个因果搞反过一次，第九节记的就是它）。

★ 一句：图表的卡点是**柱数**而不是行数。「> 30 行就不画图」这种规则在这类数据上是错的 ——
143 行折叠成 11 根柱完全能画，45 行不折叠（没有周期列）画 45 根才是要担心的。

## 三、为什么中间要隔一层 spec

这是 T3.6 的原始命题：「为什么不能从 `table` 直接拼 `option`」。三个理由，每个都可验证。

### 3.1 因为断言要能在 Node 里跑

`toEChartsOption` 里没有 `import 'echarts'`。整个 `chart.js` 只 import 同目录的两个纯函数模块
（`mdparse.js` 的 `toNumber`、`drill.js` 的 `normLabel`）。后果是 `chart.spec.js` 那 97 条断言
`node scripts/check.mjs chart` 就能跑完，不需要浏览器、不需要 DOM、不需要 echarts 实例。

如果只有 `option`，「率值列不能被求和」这条断言就得改成「起一个 headless 浏览器，画出来，读像素」。
那种断言的成本会高到**没人会去跑**，而它守的偏偏是最容易静默错的那类事。

### 3.2 因为选型要真的可逆

v16 那次改判（从「自己画」改成「用 ECharts」）能只改壳不动语义，靠的就是这层。
`spec → option` 是一个函数，投影换掉就行；退回 DOM/SVG 也只需重写 `lab.vue` 那个 renderjs 块。
**但这句话只有在「spec 里存的是语义而不是 echarts 的参数名」时才成立**，所以 `data[].drillable`
这种一眼看上去像 echarts 的字段是刻意留在 data item 上的（它是「这根柱能不能点」的语义，
DOM 壳一样能用），而 `universalTransition`、`grid.containLabel` 这些纯 echarts 概念只能出现在投影函数里。

⚠ v27 抓到一个这句话的反例：以前 data item 上还挂着一个 `hl: { opacity }`，注释写得漂亮
（「这根柱该不该压暗」的语义，DOM 壳也能用），而**全仓没有任何一行代码读它**——
DOM 壳的压暗其实来自 `lab.vue` 的 CSS `.bars-bar.dim`，echarts 壳里根本没生效。
「语义字段留在 spec」和「凭想象造一个语义字段」的差别只能靠**逐个 grep 读取点**来验，
已改成投影直接输出 echarts 真读的 `itemStyle`（描边，不用透明度，原因见 5.6）。

⚠ **这句话在 v25 之前只是设计意图**：`spec → option` 这条路真跑过，而「退回 DOM 画」那个备用壳**一行也没写过**。
**v26 已把它补成代码**：`toDomBars(spec)`（`chart.js`）+ `lab.vue` ⑤ 段的壳开关。现在这句话从「我保证能退」
变成了「退路已经铺好、两个壳并排跑着」—— 跨壳一致性由 `chart.spec.js` 第十六组 14 条断言盯着，
7 个 DOM 壳变异全部反向验证过。补壳过程中 **spec 的字段字典一行没改**，这就是 3.1 那层隔离的验收。
代价与收益的量化对比、以及定案过程见第十四节 14.0，待办记账在 `todo-v3.md` T4.5。

### 3.3 因为「下钻语义」必须在纯函数里定死

四件事必须在能被断言的地方给出答案，放进模板或壳里就测不到了：

| 语义 | 由谁给 | 破了会怎样（都不报错） |
|---|---|---|
| 这根柱能不能点下去 | `bands[].drillable`（由注入的 `childOf` 算） | 用户点了没反应，或以为叶子层还能钻 |
| 点的是哪一根 | `bands[].key` + `pickBand` | 点杭州进了宁波 |
| 换层能不能补间 | `morphState(prev, next)` | 动画把「华东」长成「宁波」，动画在说谎 |
| 这一列能不能求和 | `y.mode` / `warnings` | 完成率相加能到 11036.6%；反过来把不行 `%` 的列也放大就变成「6,270%」 |

★ 一句：spec 层不是「为了优雅」。它是把**不报错的错**挪到能被断言的地方 —— 判据是这张表，不是审美。

### 3.4 也要说清它的代价

多一个数据结构要维护，于是多了一类新 bug：**早退分支字段不全**。
v21 那次整页白屏就是这么来的（第十一节第 7 条）。写这层的人必须把「空态长什么样」也当成协议的一部分，
所以 `EMPTY_SPEC` 住在 `chart.js` 而不是页面里 —— 「这层无数据时该有什么字段」是 spec 的定义，不是某个壳的局部决定。

## 四、spec 字段字典（每个字段都是一次踩坑的化石）

`buildBar` 的返回值：

| 字段 | 为什么存在 | 破了会怎样 | 钉它的断言（`chart.spec.js` 组号） |
|---|---|---|---|
| `bands[].key` | 数据身份。`entityKey()` **只做 trim** | 用下标 → 排序一变全错；用 `normLabel` → 「杭州」和「杭州市」撞同一个 key，两根柱合成一根 | 一、二 |
| `bands[].label` | 给人看的文本，也是 `enter()` 的入参 | 与 key 混用会把归一化后的键当行标签传给 drill | 二 |
| `bands[].value` | 投影给柱高的数（率值已 `×100`，`toFixed(4)`） | 忘记放大 → 柱高 0.85 配标签「85.5」，静默错 100 倍 | 三 |
| `bands[].rawValue` | 放大前的原值，留给反查 | 只有 value 时无法判断是不是我把量纲改错了 | —（只在三的 detail 里打印，无值断言） |
| `bands[].n` / `periods` | 这根柱聚合了几行 / 跨几个周期 | `enter(label, ctx)` 就没法提示「13 个周次聚合，周期未生效」 | —（无专条断言，见第十二节） |
| `bands[].drillable` / `matchedBy` | 能不能钻、是靠精确还是归一化对上的 | UI 无法压暗不可点的柱，也无法诚实说明「这次是猜的」 | `drillable` 无专条断言；`matchedBy` 由 `drill.spec` 钉 |
| `x.kind` | `'time'` / `'entity'`，只用于 warnings 与将来换壳的形态判断 | 无（当前不参与渲染） | —（只被第五组「全字段可序列化」间接覆盖） |
| `y.mode` / `scale` / `unit` | `mode`：ratio 列 → `avg`；`scale` / `unit`：**只由格子形态定**，全带 % 才 `100` / `'%'` | `sum` 出来的完成率能到 11036.6%（`bigdoc` 里有真实体量版）；只凭列名放大就把「客单价 62.7 元」画成 6,270% | 三、九、十五 |
| `baseline` = 0 | 基线恒从 0 读 | 截断轴把 5% 的差画成两倍高 | 四 |
| `axisMin` | 「必须含 0」**不等于**「下限必须是 0」 | 恒给 0 会把负柱整条裁掉，看上去像没数据 | 九 |
| `ticks.step` / `top` | 1/2/2.5/5/10 × 10ⁿ 的 nice 刻度 | 顶格小于最大柱高 → 柱子顶出画布 | 四 |
| `animation.stagger` | 柱数 > 40 归零 | 移动端上百根柱逐帧 stagger 会掉帧 | 五 |
| `meta.rowCount/bandCount/collapsed` | UI 那格「143 行 → 11 柱」 | 不给就解释不了为什么 143 行只有 11 根柱 | 一 |
| `warnings[]` | 把「这一层的数字是怎么来的」说破 | 全空/部分空/周期丢失都变成用户自己猜 | 三、十、十五 |

★ 这一列里出现四个「—」是故意的：字段存了但不等于有断言。「存了但没断言」正是下一轮改动最容易悄悄退化的地方，
把它们标出来比写一句「都有断言」有用。补齐它们的成本很低，但这张表得先说真话。

### 4.1 字典里唯一一条本轮新加的判据：`scale` / `unit` 不能从 `mode` 推

```js
// 旧写法（v16–v23）：一个枚举值承担了两件语义
const scale = yAgg.agg === 'ratio' ? 100 : 1
const unit = yAgg.agg === 'ratio' ? '%' : ''

// 新写法（v24）：`mode` 看列名 + 值形态，`scale` / `unit` 只看值形态
if (numCells > 0 && pctCells === numCells) { scale = 100; unit = '%' }
else { warnings.push('只因列名被判为不可求和……不 ×100、轴不加 %') }
```

`agg: 'ratio'` 在 `inferAgg` 里有**两个入口**：一是值全带 %，二是列名关键词（率 / 占比 / 人均 / 单价 / 客单 / 密度 / 时长）。
前者能保证「这是百分数」，后者只能保证「这列不能相加」。把它们接在同一条 `if` 上，
`客单价` 就从 62.7 元变成了 6,270%。拆开之后的不变量是：

- `mode` 回答「怎么聚合」（能不能相加）；`scale` / `unit` 回答「这个数是什么量」（是不是百分数）。
- 两者都能从 `toNumber` 记在**每格**上的 `ratio` 位交叉验证，不需要靠列名赌。
- 混杂形态（有的格 `90%`、有的格 `0.8`）**不猜**，按不带 % 画并报警 —— 宁可难看，不可错得好看。

改这条判据时 `mdparse.js` 的 `inferAgg` 注释也要一起改（已补一段 ⚠），否则下一个读代码的人仍会以为 `ratio` 就是百分数。
完整成因与实测数字在第十一节第 14 条；守它的是第十五组 9 条 + 4 个变异。

★ 一句：`entityKey` 不复用 `normLabel` 是这层里最容易被"顺手优化"掉的一条 ——
两个函数长得太像了，而它们的成立域正好相反：`normLabel` 为了**匹配标题**必须削后缀，
`entityKey` 为了**区分柱子**绝不能削。合并它们的 commit 一定带着「消除重复」这个正当理由。

## 五、投影层：`spec → option` 的四条硬约束

### 5.1 输出必须 JSON-safe（无函数、无 `undefined`）

App 端这条链是：逻辑层的 `chartOption`（computed）→ `:prop` 序列化 → 视图层 `rc.apply`。
序列化会把函数**静默丢掉**，表现是「tooltip 一片空白」这种查半天的哑 bug。

三个具体写法都是为它存在的：

```js
animationDelay: null,                                  // 占位：逐柱延迟由壳用函数补
axisLabel: Object.assign({ fontSize: 10 }, unit ? { formatter: '{value}' + unit } : {})
```

第二行值得多说一句：直觉写法是 `formatter: unit ? '{value}%' : undefined`，功能上没错，
但 `undefined` 在 `JSON.stringify` 时**整个键会消失**，而「往返不丢字段」是这条链上的强不变量
（断言里用一个递归 `diffKeys` 比键个数，比 `JSON.stringify(a) === JSON.stringify(b)` 更狠 ——
后者对「两边都丢了同一个键」是瞎的）。所以这里用条件展开而不是赋 `undefined`。

壳里还留了一台探照灯：`apply()` 会调 `findFns(option)` 把传进来的 option 里所有函数路径找出来报错。
**这不是死代码** —— 它是唯一能在真机上证明「我这条 JSON-safe 纪律守住了没有」的东西，
因为逻辑层的断言只覆盖 `toEChartsOption` 的输出，覆盖不了壳后来补的东西。

### 5.2 数据身份挂在 data item 上

```js
data: bands.map((b) => ({ value: b.value, itemId: b.key, drillable: b.drillable, unit, text: fmtValue(b.value, unit), groupId, childGroupId, itemStyle }))
```

刻意不开一个自定义顶层字段（`_unit` 之类），而是把东西塞进 data item。
理由不是省地方：echarts 承诺 **`params.data` 原样回传**，这是官方支持的带法；
自定义顶层字段会不会被 `setOption` 合并掉，是库行为而不是我的语义。

### 5.3 `universalTransition` 开在 **series** 上，而且要先注册 feature（v27 整节重写）

v16~v26 这里写的是 `universalTransition: { enabled: false }`，理由那句「下钻会把华东长成宁波、
动画在说谎」**在当时的前提下是对的**，但前提本身错了：会说谎不是因为开了 morph，
而是因为**数据里没有组身份**，库只能靠图形相似度去猜。补上身份之后，分裂是有依据的，不说谎。

官网那种「一根裂成 N 根」的补间需要四个条件同时成立，少一个都看不到动画（而且不报错）：

1. **feature 必须显式注册**：`echarts.use([UniversalTransition, ...])`。它不在 BarChart/Grid 的依赖里，
   漏了就是「配置全对但画面不动」。
2. **开关在 `series[0].universalTransition` 上**。⚠ 根 option 上那个同名键在 6.1.0 里**没有任何读取点**
   （全仓唯一读它的是 `model/Series.js:447`，取的是 series 级），而 v21~v26 的断言钉的正是根级那个——
   **死键断言给的是虚假安全感，比没有断言更糟**。
3. **数据要带组身份**：父层那根带 `childGroupId`（我裂开是哪一组），子层每根带 `groupId`（我来自哪一组）。
   取值链是 `encode 通道 → rawDataItem.groupId/childGroupId → series.dataGroupId || data.getId(i)`，
   我们走第二级，所以不用改成官网那种四列 `dimensions`/`encode` 形态。
4. **不能整层重建**（见 5.4）。

### 5.4 `setOption(opt, { replaceMerge: [...] })`：补间与「类目不残留」这对矛盾的解

```js
this.chart.setOption(opt, { replaceMerge: ['series', 'xAxis', 'yAxis'] })
```

以前是 `setOption(opt, true)`（notMerge），因为纯 merge 会把上一层的类目残在 X 轴上——那是数据错。
但 notMerge 同时把组件实例也销毁了，transition 就没有可补间的对象。
`replaceMerge` 正好给得起两边：列出的组件**整层真替换**（所以类目不残留），而实例还在（所以有补间）。

### 5.5 顺手记两条 echarts 6 的实测差异

- **`grid.containLabel` 是 legacy 开关。** v21 之前这里写着 `containLabel: true`，浏览器控制台报
  `[ECharts] Specified grid.containLabel but no use(LegacyGridContainLabel); use grid.outerBounds instead.`
  查 `node_modules/echarts/lib/coord/cartesian/Grid.js` 的 `resize`：写了它反而走降级支（只算轴标签、不算轴名）。
  不写时默认 `outerBoundsMode:'auto'` + `outerBoundsContain:'all'`，本来就不会裁大数值轴标签。
  **降到 echarts 5.x 的仓库要改回 `containLabel: true`**（v5 没有 outerBounds）。
- **`getInstanceByDom` 靠 `setAttribute` 记账**，所以想用「读自定义属性」的方式探测实例存在与否是不通的。
  这两条都属于「只有真跑一次才知道」的知识，写在代码注释里存不住，所以在这儿留一份。

★ 一句：跨层序列化这条边界上的正确姿势是 —— **把「必须是纯数据」写成断言，再在壳里放一个反查函数兜底**。
只写纪律不写反查，纪律会在某次「加个 formatter 方便一下」的提交里无声消失。

### 5.6 补间观感的账：官网丝滑而它割裂，差在哪（v27 浏览器实测）

动画接通后用户反馈：「现在有动画了，但多合一的时候有一种割裂的感觉」。
查下来**不是某个开关接错了**，而是我们把一个为「3 根宽柱 + 500ms + 全层可下钻」设计的动画，
搬进了「8→11 根窄柱 + 260ms」的场景。源码上的两个关键事实：

- `morphTransitionHelper.js:92-101`：`divideShape: 'clone'` 就是把父柱 `clonePath` **N 份、全部叠在同一位置**，
  靠 `approxOpacity = 1-(1-α)^(1/N)` 还原叠加色。N 从 3 涨到 11，重叠阶段就从「注意不到」变成「一根柱在抖」。
  **同理，父柱自己不能带 α<1**，否则 N 份复制品越叠越透 —— 这就是 3.2 那条把压暗改成描边的原因。
- `universalTransition.js:222-223 / 235`：**两个方向都支持**——下钻用 `old.childGroupId ↔ new.groupId`，
  退层用 `old.groupId ↔ new.childGroupId`。我们的数据两边都带，所以退层也在补间。
  但 `morphState()` 只写了单向判据，于是退层它判 `different`，页面文案写「实体集无关」，
  而库里正在跑 488ms 的合并——**文案在说谎，第五态 `merge` 待补**（记在 todo-v3）。

**取证方法（这套方法比结论值钱）**：

1. 前两轮取证全失败，两个原因：子代理用 `dispatchEvent` **合成事件**（zrender 不认），以及页面没滚动
   （`rect.top` 是 5594，点到视口外）。破法：**不要碰 canvas**——页面本来就有两个带真 DOM 监听的下钻入口：
   `.tr.drillable`（表格行走 `onRow`）与 `.chart-back`（退层）。退层方向正好是本次要验的那个。
2. 在 `setOption` 之前先装 rAF 采样器，对 canvas `getImageData` 统计墨量：

| 方向 | 静止 ink | 起点 | 峰值 | 终值 | 时长 |
|---|---|---|---|---|---|
| 下钻 1→N | 1529 | **585**（骤降 38%）| 2579（170%）| 1541 | 502ms |
| 退层 N→1 | 1541 | 1491（几乎不降）| **2544（165%）** | 1529 | 488ms |

   退层曲线那个 165% 的超射就是割裂的实体：**合并中途画面上同时有两批图形在叠加**
   （正在消散的子柱 + 正在成形的父柱复制品），而不是「N 根汇成 1 根」。

⚠ **一条用坏了的判据要收回**：spike 阶段用过的「x 坐标离散度（12 个分桶里几桶有墨）」
在这个页面是**惰性的**——柱子本来就铺满全宽，实测 `cols` 全程恒为 12，帧帧全中。
它当时能区分「3 个父位置→7 个子位置」，到 8→11 根这里既不能证明也不能否证分裂。
**判据不随场景迁移，每个场景得重新量它的分辨力。**

## 六、点击回查：为什么不能只信 `dataIndex`

这条链上有一个纯靠想就能想到、但只有踩过才会写进代码的时序：

```
逻辑层改了 spec  ──►  :prop 序列化  ──►  视图层 setOption  ──►  echarts 重绘完成
   ↑                                                              ↑
   └──────────── 这中间有一个窗口，用户点的是**旧图** ────────────────┘
```

窗口里回传的 `dataIndex` 是旧图的下标。拿它去查新 `bands`，得到的是**另一个实体** ——
「点杭州、进了宁波」。不报错、不崩溃、数字看着也合理。

所以视图层回传的载荷是 `{ i, key }` 而不是裸下标，接收端是 `pickBand`：

```js
if (p.key != null && p.key !== '') {
	return bands.find((b) => b && b.key === p.key) || null   // 身份优先
}
return typeof p.i === 'number' ? bands[p.i] || null : null   // 只有下标时才按下标
```

关键在第二行的**位置**：它是「拿不到身份时的降级」，不是「身份找不到就按位置猜」。
后者正是那个静默错。所以 key 找不到就返回 `null`，让调用方明确拒接，UI 上写成：

```
载荷对不上当前 11 根柱（i=2），已忽略 —— 图还在重绘
```

`pickBand` 里还有一处细节值得学：判空用的是 `payload == null` 而不是 `typeof payload === 'object'` 开头。
因为 **`typeof null === 'object'`** —— 先走 typeof 会把 `null` 当对象交给下面的 `p.key`，直接抛 TypeError。
这一条不是我写对的，是断言集（第十二组「空载荷返回 null」）抓出来的。

★ 一句：**任何「渲染产物 → 数据」的反查都必须带身份而不是带位置。**
这条在本项目里出现过三次同构形态：图表点击（本节）、地图多选弹层（v15 的「文案显示高德、点下去跳腾讯」）、
以及 `xAxis.data` 与 `series.data` 必须同序（第五组有断言）。同一个错，换个壳再犯一遍。

## 七、跨层壳：三条只能实测的结论

这三条都不是从文档读来的，是 v17–v19 三轮真机/浏览器跑出来的。文档原话只有一句
「renderjs 目前仅支持内联使用」，而「组件算不算内联」它没说 —— 实测答案：**不算**。

1. **组件内的 renderjs 块不执行，页面内联的才执行。**
   v18 做了对照实验：同一个壳分别放组件 `bar-chart.vue` 和页面里，组件里探针一直「未执行」，
   页面里 `document=object`。所以 `bar-chart.vue` 已删，壳住在 `lab.vue` 的 608–784 行。
   ⚠ 一个重要更正：v16 之前有几张截图显示「echarts 起不来」，那**不是**兼容性结论 ——
   那个 import 从没被执行过。拿它当「echarts 不兼容」的证据是错的。
2. **`$ownerInstance.callMethod()` 只能命中逻辑层的「选项式」methods。**
   本页主体是 `<script setup>`，那里根本没有选项式 methods，所以点柱子的回传会**静默落空**。
   解法是同文件加第二个 `<script>` 块（编译进同一个组件），模块级变量 `chartHooks` 两边都可见，
   setup 侧把三个钩子（`pick` / `env` / `err`）赋给它。
   ⚠ `chartHooks` 是**模块级单例**：同一个页面开两个实例，后初始化的会覆盖前者。
   demo 页不会这样用，但要复用这个写法就得改成按实例 id 存 Map。
3. **首次绘图要走两条路。** 页面级 renderjs 相当于 mixin，`mounted` 里可能直接读得到 `this.chartOption`；
   读不到就等 `:change:prop`。两条路失败时长得一模一样（图空白），所以多一条不花钱的保险：

```js
try { if (this.chartOption) this.apply(this.chartOption, null, this.$ownerInstance) } catch (e) {}
```

壳自己还负责三件与图无关但会致命的事：

- **不能 `dispose`**：官方明写 renderjs 不支持 `beforeDestroy` / `destroyed` / `beforeUnmount` / `unmounted`，
  写了就是静默失效。图表随 webview 一起回收。`check-port.mjs` 有静态闸扫这四个钩子名。
- **错误文本绝不能写进 `#chart-dom`**：那是 echarts 的挂载容器，一次 `textContent` 赋值会把它内部的
  canvas 节点整体摘掉，而 `this.chart` 还指向那个已脱离文档的实例 —— 之后每次 `setOption` 都画在空气里，
  **图再也回不来**。所以错误分两处显示：`#chart-msg`（视图层直写 DOM）与 `chartErr`（走 callMethod 回逻辑层）。
- **尺寸重绘有两条路，盖的不是同一种场景**（v21 浏览器实测分出来的）：
  `window resize` 只管视口变化（转屏/分屏/键盘弹出）；只改外层布局（父级 `max-width`、字体缩放、兄弟节点增减）
  时视口没变、`resize` 不触发 —— 实测那时 canvas 保持旧尺寸，**图区直接发黑**。
  所以优先 `ResizeObserver` 盯容器本身，`window resize` 当兜底（旧 webview 可能没这个类），
  并用 `requestAnimationFrame` 合帧，否则容易碰出 `ResizeObserver loop completed with undelivered notifications` 这条噪声。

★ 一句：跨层边界上的调试要先问「这三件事哪一件失败了」——**图能不能画（apply/init）**、
**探针跑没跑（renderjs 有没有执行）**、**点能不能回传（callMethod 通不通）**。
三者失败长得像但成因完全不同，v17 就归因错过一次（把「未回传」读成「renderjs 没执行」）。

## 八、UI 侧：把隐藏状态说出来

图只有 420rpx 高，但它背后有一堆「用户看不见就会误判成 bug」的状态，所以 ⑤ 段给了五格指标行：

| 格子 | 文案例子 | 回答的问题 |
|---|---|---|
| 层数 | `第 3 层` | 现在在哪一级，面包屑对得上吗 |
| `yText` | `Y：完成率（3/4）` | **图在画哪一列**（不然只能把鼠标移到柱子上看 tooltip） |
| `foldText` | `143 行 → 11 柱` | 为什么 143 行只有 11 根柱（不是 143 个分支） |
| `morphText` | `同批仅换序 → 实体没变` | 刚才是换列还是换层，动画该不该期待补间 |
| `pickText` | `点中「华东」dataIndex=0` | 点击通路活没活 |

两个「能力有、入口无」的坑都是被用户一眼看出来的：

- **v20**：表格行能钻、图不能返回 —— 于是加 back 入口。**v22** 把它从绝对定位改成与图区**并列的盒子**
  （`.chart-wrap` 是 `flex-direction: column`）。原来那句注释「当前 option 无标题，左上角是空白，不遮挡数据」
  只对顶层成立（8 根矮柱），往下一层柱变高变密就挡了。改成正常流还**顺手消掉一个待验项**：
  旧写法依赖「z-index 能不能盖住 echarts 插进 DOM 的 canvas」，而现在这件事不需要成立。
  但按钮仍必须是 `#chart-dom` 的**兄弟**而不是子节点 —— `echarts.init` 会接管容器内容。
- **v21**：「换 Y 列」在只有一列可画时是个哑按钮（`cycleY` 里的守卫直接 return）。
  不加视觉区分就分不清「按了没生效」和「没得切」，所以按钮 `:class="{ dim: yCandidates.length < 2 }"`，
  并把可画列数写进 `yText`。

另外两件与壳无关但与下钻同源的事：`drill` 实例**故意不进 `reactive`**（内含 Map 与循环引用，
交给 Proxy 会丢 `this` 绑定），只把 `crumbs` / `curTable` 拷进 ref；表格侧分页 `PAGE = 30`，
因为单层最多上千个 `text` 节点在 App webview 会掉帧、小程序 `setData` 会撑爆。

★ 一句：`chart.js` 里的 `meta` / `warnings` / `morphState` 存在的意义就是**能被 UI 直接念出来**。
「算得出但说不出」的状态在移动端等于没有。

## 九、图观感的账有一半在数据头上（v23）

本节只讲与图直接相关的那一半，完整记录在 `docs/learn-drill.md` 10.7 与 `docs/porting-checklist.md` 第 19 条。

- `buildBar` 里的 `bands.sort(...)` 按值排序 ⇒ **图永远是从大到小的阶梯**。
  所以「8 根柱齐刷刷等高」这件事**不可能**靠给数据加抖动来修。
  我当时把阶梯归因给数据顺序，白改了一轮。
- 旧 mock 每张表所有实体共用一个基数再乘均匀噪声，**期望值完全相同** —— 数学上柱高差异根本不成立。
  现在差异由结构给（排名权重 × 季节因子 × 与体量相关的率值），噪声只负责「不像公式拉出来的」。
  实测：顶层最大/最小 17.1 倍，二层 9.0 倍，单实体跨 13 周 2.1 倍。
- 与图直接相关的一条后果：率值列从窄带（90–99%）拉开到 62–99% 之后，
  「完成率 naiveSum」这类断言的余量会跟着变，所以 `bigdoc.spec.js` 第九组的判据从
  「相加 > 100」改成「相加 > 加权真值 × 20」（实测 139 倍）—— **断结构不断量级**，换种子不会假红。

★ 一句：数据侧和渲染侧的账要分开算。凡是「用眼睛才发现数据假」的地方，都要把它量成断言，
否则下一轮改动就会悄悄退化回去。

## 十、实测数字与复现命令

| 项 | 值 | 怎么复现 |
|---|---|---|
| `chart.js` 行数 | 430 | `Get-Content src/utils/chart.js -Encoding UTF8).Count` |
| `chart.spec.js` 行数 / 断言 | 512 行 / **97 条** | `npm run check:chart` |
| 变异 `chart.js` | **24 个，全被抓到** | `npm run mutate:chart`（跑完逐字节复原） |
| 变异 mock | 5 个，全被抓到 | `npm run mutate:data` |
| 全量断言网 | 通过 **242** / 失败 0 / 待补 1 | `npm run check` |
| 各套分布 | transform 15（含 1 待补）、providers 44、drill 33、bigdoc 54、chart 97 | `check:transform` 等 |
| 搬运不变量自检 | **44 条** | `npm run check:port` |
| mock 体量 | 3538 行 / 190KB / 26 表（25 主表 + 附录） | `npm run gen:mockdoc` 自报 |
| 全量解析耗时 | **5–12ms**（断言阈值 300ms） | `npm run check:bigdoc` 那一行，或 `node scripts/probe-bigdoc.mjs` |
| 单层折叠 | 143 行 → 11 柱、104 行 → 8 柱、130 行 → 10 柱 | 第二节那些数是临时脚本跑的（脚本已删），`node -e` 直接调 `buildBar` 即可复现 |
| `#chart-dom` 高度 | 420rpx（必须显式，否则 init 不报错但画不出来） | `lab.vue` 845–851 行 |
| 阈值 | `MAX_ANIM_BANDS` 40、`duration` 500ms、`stagger` 15ms（**壳未消费**）、`barWidth` `'56%'` | `chart.js` |

⚠ 行数口径：按 `Get-Content -Encoding UTF8` 的 `.Count`（等价于 LF 数）。
**PowerShell 5.1 不带 `-Encoding UTF8` 时会按 ANSI/cp936 读，静默合并行**（同一份 md 少 36 行且不报错），
别拿它当「文件多少行」的真相源 —— 这个坑本轮踩过，记在 `porting-checklist.md` 第 6 节。

## 十一、我踩的 bug 时间线（每条：现象 / 根因 / 修法 / 现在靠什么钉住）

只列这条链上的，且**根因一栏不写"我粗心"** —— 写成下次能照着查的机制。

1. **v16｜率值柱高修了一半**。`toNumber('90%')` 给 0.9，柱高放大 100 倍之后轴上仍显示「85.5」，
   表里写「85.5%」。根因：量纲是**一处定义三处用**（柱高、轴、tooltip），只改了第一处。
   钉住：断言「率值列的 Y 轴带 %」+ 变异 `unit_missing_on_axis`。
2. **v16｜`key` 用过下标，也差点复用 `normLabel`**。前者在换列后第 i 根柱指向别的实体；
   后者会让「杭州」与「杭州市」撞 key、两根柱合成一根。
   钉住：第二组「`entityKey` 不得削后缀」+ 变异 `key_no_discriminator`（把 key 换成 `label.length`）。
3. **v17｜真机图空白、探针「未回传」，被归因成「renderjs 没执行」**。两个成因表现相同。
   修法：把不依赖 callMethod 的探针（视图层直写 DOM）与依赖 callMethod 的回传**分成两行显示**。
   这条纪律后来在 v19 直接给出答案：视图层活、callMethod 不通。
4. **v18→v19｜组件级 renderjs 静默不执行**。文档那句话的歧义。
   钉住：`check-port.mjs` 会检查 `lab.vue` 里有没有 `lang="renderjs"`，没有就提示「壳没搬过来」。
5. **v19｜`callMethod` 到了但没人接**。`script setup` 页面没有选项式 methods。
   钉住：`pickText` / `envRows` 探针 —— 「视图层→逻辑层 callMethod = 通」这一行只有真收到才算。
6. **v20→v22｜back 按钮遮挡**。绝对定位叠在 canvas 上，当时用「左上角是空白」这个**当下成立**的观察说服了自己。
   根因：把「这一层碰巧不挡」当成了「不挡」。改成正常流之后连待验项都少了一个。
7. **v21｜空表让整页白屏**。`buildBar` 早退分支只返回 5 个字段，而 `toEChartsOption` 在**另一个 computed**
   里裸调，读到 `spec.animation.enabled` 抛 TypeError —— 渲染期异常等于白屏。当时 45 条断言全绿，
   因为它只投影过有数据的 spec。修法：`EMPTY_SPEC` 进协议层做单一真相源 + `chartOption` 自己包 try/catch
   （兜底结构必须是 `apply()` 认得的形状，给空对象只会换来一句「option 为空」）。
   钉住：第八组 5 条 + 变异 `empty_spec_incomplete`。
8. **v21｜`axisMin` 恒 0 把负柱整条裁掉**。文件头那条「轴必须含 0」被我读成了「下限必须是 0」。
   钉住：第九组 4 条（含一张真含负值的 `MD_NEG` 夹具）+ 变异 `axis_min_always_zero`。
9. **v21｜`containLabel: true` 是在主动降级**。浏览器控制台那句警告是唯一线索。
   钉住：变异 `grid_reintroduce_contain_label`（把它写回去就变红）。
10. **v21｜错误提示写进 `#chart-dom`**。只在出错时触发，所以平时完全看不出来。
    钉住：`check-port.mjs` 静态闸（正则查 `getElementById('chart-dom').textContent =`）。
11. **v21｜tooltip 印出 `96.1667%`**。`value` 带 `toFixed(4)` 是给柱高用的，不能直接给人看。
    「留几位」属于数据语义，写进壳就等于每个壳一套 ⇒ `fmtValue` 放协议层、`text` 塞进 data item。
    钉住：第十四组 + 5 个 `text_*` 变异。
12. **v21｜断言自己的两个 bug**（比实现 bug 更值得记）。
    ① 判据写成 `/取不到数值/`，而全空与部分空两条文案都含这四个字 ⇒ 变异 `null_all_no_warning` 短路了整个
    全空分支，断言照样绿。② 取柱值写 `spec.bands.find(...).value`，一旦 key 失去区分度就抛异常，
    变成「靠崩溃抓到变异」—— 断言一条也没跑成，汇报时说不清守住了什么。
    修法：判据必须能**区分两个分支**；取柱一律走 `bandOf()` 这种返回 `{value:null}` 的助手。
13. **v23｜把阶梯观感归因给数据**（第九节）。以及给数据加 ±30% 抖动时把父子量级比顶到 1.48，
    反而顶红了「父子量级接得上」那条 —— 记成一条通用取舍：**非退化阀门贴 1 放，量级阀门留余量**。
14. **v24｜把「不可求和」当成了「是百分数」**（本条就是写这份文档时抖出来的）。
    `inferAgg` 用列名正则（率 / 占比 / 人均 / 单价 / 客单 / 密度 / 时长）判 `agg=ratio` 是对的，
    但 `buildBar` 把 ratio 直接等价成 `scale=100` + `unit='%'` —— 于是「客单价 62.7 元」被画成 **6,270%**，
    而完成率列看上去完全正常。不报错、不崩、不会引起任何警告。
    根因不是正则写错，是**两个不同的语义共用了一个枚举值**。
    修法：`scale` / `unit` 改为看 `toNumber` 记在每格上的 `ratio` 位（全带 % 才放大），
    混杂则按不带 % 画并报警。
    钉住：第十五组 9 条（含「反向不误伤」那一条）+ 4 个变异 `scale_from_name_only` / `pct_cells_not_counted` /
    `pct_branch_disabled` / `mixed_form_silent`。
    ★ 这条的真正价值不在 bug 本身：**文档里一个随手写的例子（「换成完成率就是 reorder」）去实测一下，
    就能把一条静默错抖出来** —— 写文档时不要只抄注释，要拿例子回去跑。

★ 一句：这 14 条里有 9 条的现象是「看着正常」。所以这条链上的验收标准不是「图出来了」，
而是**「不报错的错有没有一条没被钉住」**。

## 十二、边界与已知简化（诚实清单）

还没结的账，按欠得严重程度排：

1. **App 真机三件零证据**：`echarts.init` 起不起来、`:change:prop` 首绘走哪条路、`callMethod` 通路。
   H5 走的是浏览器 DOM，不能替代这一条。
2. **canvas 里的柱子被真实点击仍未验**：v27 浏览器取证走的是 DOM 入口（`.tr.drillable` → `onRow`），
   它验证了「下钻能触发、补间会跑」，但**没有验证 canvas 命中那一段**（`pickBand` → `callMethod`）。
   合成事件在 zrender 上无效，所以这一条只能真机手指点一次才能结。
3. **同批换列到底是补间还是重生：仍未单独量过**。v27 量的是下钻/退层两个方向（都真补间，~490ms）。
   `morphText` 那句「有逐柱过渡资格」依旧不能读成「正在逐柱补间」。
4. **只做了柱状**。原计划的 `inferChartSpec`（由表推图类型）只交付了一半，
   图类型由方案 A（` ```chart ` 围栏声明）交给后端/Agent 决定。多系列（数值列 ≥ 2）故意没做 ——
   它会把 `dataIndex → bands` 的回查复杂化，而回查正是最容易出静默错的地方。
5. **正交维度会丢失**：点「杭州市 W44」下钻拿到的是杭州全部 13 周 × 10 站点。
   `ctx` 只能把它记下来显示，因为 md 标题里没有周期位可存。这条不是实现偷懒，是「靠标题表达归属」这个约定的必然结果。
6. **`agg` 是启发式**：列名正则 + 值形态，文本列名黑名单是第一道闸。真实业务里会出现既不含这些词、
   又不是可加数值的列。v24 已结一半：「不可求和」与「是百分数」已拆成两条判据（第十五组），
   但「这列到底该不该求和」仍只能靠列名猜 —— 要彻底结掉得后端在列名或 `agg` 里明说。
7. **640rpx 真机宽度下的轴标签**未验（H5 上 11 柱层斜排不重叠）。
8. **流式未接**：整条链跑在本地 mock 上，逐 chunk 重解析 + 60–100ms 节流归阶段 6。
9. **spec 里有四个字段存了但无专条断言**（第四节表里标了「—」的那四个：`rawValue` / `n` / `periods` /
   `drillable`，加上只被间接覆盖的 `x.kind`）。它们不会马上惹事，但下一轮改动动到它们时没有任何东西会响。
10. **技术选型：v25 未定稿、v26 已定案并落地**（本条由 v25 记、v26 结）。v25 的问题是：3.2 写的是“选型可逆”，
   但那个 DOM 壳**一行也没写过** —— 可逆性当时是设计意图而不是证据，拿着本文当“已定案用 echarts”去搬代码，
   会搬走一个可能明年就换掉的 502 KB 壳。**v26 的结账：用户定了只做柱状图，`toDomBars` 已写、两个壳已可切换对照**，
   所以这一条不再是开放风险，而是「得选一个定稿壳并删掉另一个」（见 14.0 与 `todo-v3.md` T4.5）。
   仍开着的一半：两个壳的**视觉对比**至今只有代码没有眼睛，得开 H5 实切一次才知道能不能接受 DOM 壳的轴与间距。

已知的「不是 bug 但会被当成 bug」：

- 图是阶梯（第一节说过），不可下钻的柱会压暗到 `opacity 0.55`，`emphasis.focus:'none'` 让点击时其他柱不淡出。
- `#chart-dom` 与 back 条是两个盒子，中间有 8rpx 间隙，滚动时长图区看着像分成了两块。

## 十三、自查题

不看上文答得出这些，就说明这层真的理解了。

1. 为什么 `toEChartsOption` 里不许 `import` echarts？如果导入了会失去什么？
2. `entityKey` 和 `normLabel` 都能把字符串变短，为什么不能让 `entityKey` 直接调用 `normLabel`？
3. 逻辑层 → 视图层传 option，`formatter: undefined` 和「不写 formatter 这个键」为什么不是一回事？
4. 下钻时 `setOption(opt, true)` 的 `true` 带来什么好处、什么代价？
5. 点一根柱子，`pickBand` 拿到的载荷是 `{ i: 0, key: '华东' }`，但当前 `bands[0].key` 是「华南」。
   应该按 `i` 取还是返回 `null`？为什么？
6. `morphState` 为什么要给三态而不是 `canMorph` 一个布尔？举一个「布尔会说谎」的具体操作。
7. 「143 行只画 11 根柱」——如果表格改成没有周次列的 143 行，`buildBar` 会画几根？这说明了什么规则？
8. `#chart-msg` 为什么必须是独立节点，不能直接写进图表容器？
9. back 按钮为什么必须是 `#chart-dom` 的兄弟而不是子节点？为什么它留在逻辑层而不是由视图层 `createElement`？
10. 页面级 renderjs 里能不能写 `unmounted() { this.chart.dispose() }`？不能的话怎么回收？
11. 一列被 `inferAgg` 判成 `ratio`，能推出「柱高要 ×100」吗？能推出「轴要带 %」吗？两个问题分开答。
12. **两个壳各自单测全绿，能说明它们同口径吗？**举一个只有**跨壳比对**能抓到的分歧。
13. DOM 壳里除数学以外最大的一块工作是什么？它能用断言验多少？

### 参考答案要点

1. 失去「断言能在 Node 跑」和「投影可换」这两件事。111 条断言里绝大多数不需要 echarts 存在，这是选型可逆的**物质基础**。
2. `normLabel` 为匹配标题必须削后缀（「杭州市」→「杭州」），但作为柱身份削后缀会让两个真实不同实体撞同一个 key，
   柱子互相覆盖 —— 两者的成立域正好相反。
3. `undefined` 在序列化时整个键消失。断言比的是**键个数**（`diffKeys` 递归），
   「两边都丢了同一个键」这种情况字符串比较看不出来，但下游读到就没有默认值可言。
4. 好处：换实体集合时不会把上一层类目残在 X 轴上（那是数据错）。代价：同批换列时柱子重生而不是补间，
   所以 UI 只能说「有过渡资格」。
5. 返回 `null`。key 找不到说明图还停在上一个 spec，按 `i` 取会进另一个实体，属于不报错的数据错；
   拒接并告诉用户「图还在重绘」是对的。
6. 因为「换 Y 列」时**实体集没变、只是排序变了**，布尔 `canMorph=false` 会被叙述成「实体集变了」，
   那是错的叙述（本文第二节实测：全国→华东 = `different`，同层换列 = `reorder`）。
7. 143 根。所以规则不是「行数大就不画图」，而是**折叠后柱数**才是卡点（`MAX_ANIM_BANDS = 40` 只管动画开关，
   超了关 stagger 不关图）。
8. 给挂载容器赋 `textContent` 会把 echarts 插进去的 canvas 整体摘掉，而实例还在，之后每次 `setOption` 都画在脱离文档的节点上，图再也回不来。
9. `echarts.init` 会接管容器内容。留在逻辑层是为了**不依赖 `callMethod`** —— 那条通路当时仍待真机验证，不该再压功能上去。
10. 不能，官方明写 renderjs 不支持卸载钩子（写了静默失效）。随 webview 销毁一起回收；
    若将来页面改成不销毁的复用容器，这里会变成泄漏点，要另找办法（比如把实例存在视图层模块级 Map 里按容器 id 回收）。
11. 第一个能（`ratio` 的定义就是「取均值」）；第二个不能 —— 能不能 ×100 / 标 % **只由格子形态定**。
    把它们绑在一起就是 v24 那个「客单价 62.7 元 → 6,270%」的静默错（第十一节第 14 条）。
12. **不能。**单壳自洽只证明「它自己不说谎」，不证明「两个壳说的是同一件事」。现成的例子就是变异
    `dom_rotate_threshold_split`：把 DOM 壳的斜排阈值从 `>6` 改成 `>12`，它自己完全自洽（仍然是「柱多就斜排」），
    但 11 根柱那一层两个壳分岔：echarts 里斜排不重叠，DOM 壳里平排糊成一片 —— 而用户只会说「换个壳反而看不清了」。
13. **CSS**。本轮实测：纯函数 57 行，页面侧 ≈ 173 行（模板 33 + 样式 100 + setup 40），
    v25 估的「约 150 行」估低的部分几乎全在样式上。断言能验柱高、验坐标、验 JSON-safe，
    **验不了「排得好看」** —— 这是为什么补完壳仍要说一句「零视觉证据」。
    另附一条 DOM 壳专属的静默位：`span = 0` 时算出 `NaN` 写进 `style`，浏览器直接无视那条声明，
    **柱子全部塌成 0 高且不报错**（echarts 拿到 NaN 至少会在控制台叫一声），所以 `toDomBars` 里那道
    `usable = bands.length > 0 && span > 0` 不是防御式花架子，有专条断言与专条变异盯它。

## 十四、要动它的时候先看这几条

### 14.0 三条路的账（v25 提出、v26 定案并已落地 B）

先回答一个会被问到的问题：**为什么要三个 `<script>` 块？壳为什么这么多。**

壳的数量不是设计选择，是**「你借谁的渲染能力」的必然结果**：

```
借 echarts 的渲染 → 它要 document → 而 uni-app 把 DOM 关在另一个运行时 → 必须跨层 → 3 块
借 canvas 的渲染 → 不需要跨层，但坐标/尺寸/dpr 全自己算 → 2 块
借浏览器布局（DOM 自绘）→ Vue 的 vdom 就是渲染器，@click 本来就在逻辑层 → 1 块
```

所以那三个块不是分层欲望，是「echarts 要 DOM」+「uni-app 双线程」这两件事**叠加**逼出来的。
拆掉任何一环，壳就少一层。

| | **A. echarts + renderjs**（现状） | **B. DOM 自绘** | **C. canvas 自绘** |
|---|---|---|---|
| script 块 | 3（含选项式桥） | 1 | 2 |
| 视图层产物 | **+502 KB**（实测 `dist/build/app/app-renderjs.js`） | +0 | +0 |
| 命中测试 | echarts 给 `dataIndex` | **不需要**（事件自带 `i`） | 自己算包围盒（+dpr 换算） |
| 尺寸自适应 | 要 `ResizeObserver` + rAF 合帧 + window 兜底（`lab.vue` 716–740） | 百分比自动 | 自己 measure，**异步** |
| tooltip | `formatter` 是函数，会被序列化吞 → 只能挂壳里 | 一个 `v-if` 的 view | 自己画或自己叠 view |
| 能断言到多深 | 到 `option` 为止，**命中在库内，测不到** | 柱高/坐标全是纯函数，**全可断言** | 几何可断言，绘制不可 |
| 真机风险 | ★ 当前全部未验项都堆在这一列 | 基本归零 | 低（无跨层） |
| 能做折线吗 | ✅ | ❌ **`<view>` 画不了折线** | ✅（自己 `lineTo`） |
| 图元上限 | 高 | 低（节点数在线性掉帧，本方案靠 `max=11` 成立） | 高 |

★ **分界线只有一条，而且它不在技术层**：只做柱状 → B 最省；要做曲线 → B 直接出局，问题变成 A vs C。
需求里写的就是「图表（条形/**曲线**）」，所以 v25 的结论是：**在确认曲线是不是真需求之前，不该动手换壳**。

**v26 已得到答复：折线和曲线不做，只做柱状图。**于是 B 从纸面选项变成代码。
三个后果，都是本轮现场量出来的：

1. **退路真的存在**：补一个壳没动 `spec` 字段字典、没动 `buildBar`、没动 `drill.js`。111 条断言全绿，
   其中 14 条新专用于跨壳一致性。**3.2 那句「选型可逆」从设计意图升级成了证据。**
2. **DOM 壳实测成本比 v25 的估算高**：估的是「约 150 行」，实际是 `toDomBars` 本体 57 行（`chart.js` 395–451）
   + 页面模板 33 行 + **样式 100 行** + setup 40 行 ≈ 230 行。估低的部分几乎全是 CSS ——
   自绘的活有一半不在数学而在把柱子排得好看，这件事纯函数断言测不到。
3. **节点数也要修正**：v25 写的「最坏 ≈ 33 个节点」是按每柱 3 个节点估的，真实壳是每柱 5 个
   （绘图列 + 柱体 + 标签列 + 标签文本 + 数值文本），11 根柱实测 **64 个**。仍远低于 800–1000 的表区，
   但 33 这个数是错的 —— 别拿它当「DOM 壳便宜」的量化依据。

当初选 A 的三个理由，现在只剩一个：

| 理由 | v25 重评 |
|---|---|
| `dataIndex` 白送，不用自己写命中测试 | ❌ 已失效 —— DOM 方案下这件事根本不需要实现 |
| 专业图表类型（曲线/饼/雷达）与现成交互 | ✅ **仍成立**，但是只在“曲线真是需求”时 |
| 自己画不划算 | ❌ 在实测 max=11 根柱上已证伪 |

⚠ 本节的量化部分**只到证据边界为止**：502 KB 与 max=11 是 v25 现场量得（前者 `Get-ChildItem`，
后者临时脚本跑 26 张表后已删）；「C 要 500+ 行做折线」仍是**估算，未实现过**。
uni-app 两套 canvas API（`canvas-id` + `createCanvasContext` 旧 / `type="2d"` + `getContext` 新）
各端支持差异，**仍未查，不能当成已知**。v26 之后这条路不再必要（只做柱状），但若要回头做曲线，
得先跑 spike 再谈换壳。

### 14.1 具体要改什么

- **换成别的图表库 / 退回 DOM 画**：只改 `toEChartsOption` 和壳。**DOM 这一支 v26 已经写好了**（`toDomBars`），
  定案只要把 `lab.vue` 的 `chartShell` 默认值改成 `'dom'` 并删掉 renderjs 块。`spec` 的字段字典（第四节）与 111 条断言不动。
  注意 `data item` 上的 `drillable` / `text` 是**语义**而不是 echarts 参数，两个壳共用它们。
  ⚠ 但可点性提示的具体实现两个壳不同（DOM 走 CSS 描边、echarts 走 `itemStyle`），
  而且以前这里写的 `hl` 是个全仓零读取点的死键（见 3.2），现在靠第十六组的跨壳一致断言钉着。
- **加折线（时间维度）**：先决定它走不走「实体 = 一根柱」这个折叠语义。`x.kind === 'time'` 已经预留了分类，
  但 `bands` 的形状是按实体设计的；按时间画需要 `bands` 换成有序点位，那会破坏 `pickBand` 的「身份回查」，
  必须一起想清楚点击落在哪。
- **加多系列**：`dataIndex → bands` 的回查要加系列维（现在是单层数组）。这是故意没做的那一半，别顺手加。
- **接真实流式**：解析侧不用担心（190KB 全量重解析实测 5–12ms，断言阈值 300ms），
  要做的是**别每 chunk 重建 `drill`** —— `createDrill` 会建倒排索引，而 `spec` 是 computed 跟着 `curTable` 走的。
- **接后端分层取数**：把 `drill.enter` 换成异步即可，`chart.js` 一行不用改 —— 这正是把
  `drillable` / `matchedBy` 放进 spec 的回报。
- **动 mock 数值公式**：`bigdoc.spec.js` 第十二组（6 条夹具质量断言）会红，`npm run mutate:data` 会告诉你哪些守卫是装饰。
  改完记得 `npm run gen:mockdoc` 重出产物，再跑 `npm run check:bigdoc`。

---

最后统一一句本文与 `porting-checklist.md` 的关系：清单第 5 节的**第 11–19 条**就是这条链上的静默位索引
（key 身份 / JSON-safe / 量纲与基线 / 投影兜底 / 点击带身份 / 错误别写进容器 / 尺寸两条路 / 别叠按钮 / 差异靠结构），
本文是它们的原因和现场。要往新仓库搬，先抄清单；要改这些结论，先读本文。
