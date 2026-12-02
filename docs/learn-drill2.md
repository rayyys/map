# 换一条路把下钻跑通：uni-echarts + Markdown 解析（试验台 lab2）

配套代码（行数字均按 `(Get-Content -Encoding UTF8).Count` 口径，本轮现场量得）：

| 文件 | 行数 | 职责 |
|---|---|---|
| `src/composables/useMarkdownParser.js` | 429 | Markdown → 表格 → 扁平 rows（拦 table token） |
| `src/composables/useDrillDown.js` | 530 | 扁平行 → 树 → 路径栈 → ECharts option |
| `src/components/drill-chart/DrillChart.vue` | 370 | uni-echarts 组件壳：provide / 容器 / 点击 / 撤高亮 / dispose |
| `src/pages/lab2/lab2.vue` | 438 | 页面集成：换文档、换指标列、明细表、诊断区 |
| `src/mock/drill-tree.md` | 139 | 测试文档（11 张表 = 10 数据 + 1 附录，52 行，3 层可钻，5,975 字节） |
| `src/mock/drill-tree.js` | 46 | 上面那份 md 的导出壳 |
| `src/composables/__tests__/lab2.spec.js` | 288 | 104 条断言（`npm run check:lab2`） |
| `vite.config.js` | 21 | `UniEcharts()` 插件位（第六节 ① 的成因） |

跑法：`npm run dev:h5` → 首页顶部「试验台 lab2 · MD 下钻图」→ 进去点柱子；
`npm run check:lab2` 跑解析与下钻断言，`npm run check:port` 跑搬运不变量（含 lab2 一节）。

配套阅读：`docs/learn-drill.md`（同一份数据在 lab 页 ④ 段的标题匹配路线）、
`docs/learn-chart.md`（renderjs 壳与「为什么中间要隔一层 spec」）。**本文只写第二条路线**，
它和 renderjs 那条的关系在第七节。

> **先说清楚这份文档的证据边界**，四句必须一起说：
> 1. `drill-tree.md` 是**我自己编的**，只能证明「后端给成这种形态，前端能吃下并做出下钻」，
>    不能证明后端真会给成这样。
> 2. 第六节那两个故障的复现与修复**全部在 H5 端浏览器里实测**（脚本采像素、逐柱派发事件）。
>    **App 真机零证据** —— uni-echarts 在 App 端能不能画出来，本文一个字不写成"已验"。
> 3. 本文凡写"跑通"，指**逻辑层 + H5 画面**；指到 App 一律写"未验"。
> 4. 所有数字都是本轮现场跑量出来的，没有凭记忆写的。

---

## 一、三分钟版本

问题：一段含多张表格的 Markdown，要变成一张能点的柱状图，点柱子进下一层，还能退回。

链路只有四步，全程零请求、零大模型、纯内存：

```
后端 md 字符串
  → parseMarkdownTables()  marked 自定义渲染器拦 table token → tables[]（含 section / path / agg）
  → toFlatRows()           tables[] → [{ name, value, parent, metrics, src }]   （Number 清洗在这一层）
  → useDrillDown()         rows → buildTree() → pathStack / currentData / breadcrumb
  → toBarOption()          currentData → { option, nums, unit, shown, warnings }
  → <uni-echarts :option>  echarts 实例留在逻辑层，绘图指令经 uni.createCanvasContext 桥出去
```

与 lab 页 ⑤ 段（renderjs 壳）的对照 —— **这是本轮最主要的选型差别**：

| | renderjs 壳（lab 页） | **uni-echarts 壳（lab2）** |
|---|---|---|
| echarts 实例住在 | 视图层 | **逻辑层** |
| 能不能做成子组件 | **不能**（组件内的 renderjs 块不执行，v18 真机实测） | 能 |
| option 里能不能带函数 | 不能（跨层序列化会静默丢函数） | **能**（formatter / animationDelay 都在） |
| 卸载钩子 | renderjs 不支持 `beforeUnmount`/`unmounted` | 普通 Vue 生命周期，能用 |
| 点击回传通路 | `callMethod` → 逻辑层（**至今零真机证据**） | 组件 `@click`，**同层直调** |
| 视图层体积 | `app-renderjs.js` 502 KB（v25 实测） | 待量，但 zrender 进了逻辑层 |
| 全局副作用 | 无 | **有**：`echarts.setPlatformAPI` 换掉 `createCanvas` |
| 依赖 | 无新增 | `uni-echarts` + `echarts` + marked |

一句话结论：**要组件化、要在 option 里写 formatter，就得付 uni-echarts 这笔账；
只是画 11 根柱子，DOM 壳仍然最省**（这条判断来自 v25/v26，本文不推翻它）。

---

## 二、装什么包（第 1 步交付）

```bash
npm i echarts@^6.1.0 uni-echarts@^2.5.4 marked@^17.0.2
```

三条版本约束都是**查出来的不是猜的**：

1. **`marked` 钉 17**。`uni-echarts` 不管这件事，但 **DCloud 插件市场的 dh-marked 1.0.0 底座就是
   Marked.js 17.0.2**。装成 18 之后 renderer 签名变了（`table(header, body)` → `table(token)`），
   拦 token 那一步会静默拿到 `undefined` —— 本实验最不该踩的兼容坑。
2. **`echarts` 6.1.0**：与 uni-echarts 2.5.4 声明的兼容区间一致；且 6.x 的
   `grid.containLabel` 已是 legacy 降级开关，写了会打警告（`chart.js` 里有取证注释）。
3. **按需引入**，绝不 `import 'echarts'`（全量约 1 MB）：
   `echarts/core` + `BarChart` + `GridComponent` + `TooltipComponent` + `UniversalTransition` + `CanvasRenderer`。

**关于 dh-marked 怎么切**（用户点名要它，这里写清事实）：本仓库走的是 npm `marked`，
因为 dh-marked 是 **uni_modules 形态**，要 HBuilderX 拖进来或在市场页装，命令行装不到。
两者的 API 同名同签名，所以切换成本是**一行 import**：

```js
// useMarkdownParser.js 第 30 行留的口子
import { Marked } from '@/uni_modules/dh-marked'   // ← 换这个就完事，其余一个字不用动
```

这条不是推测：dh-marked 的定位就是「marked 的 uniapp 兼容版」，`Marked` 类与 `use({renderer})`
都是同一套。**但要说明边界**：本仓库没有在 dh-marked 上跑过断言，切过去之后
`npm run check:lab2` 必须重跑一遍才算数。

---

## 三、解析层：拦 token，而不是自己 lex

用户第 2 步要的是「利用自定义渲染器拦截 table 类型的 token」。有两种写法能达成同样的产出，
本仓库选了正统那种，理由记录如下：

| 写法 | 做法 | 代价 |
|---|---|---|
| A. `marked.lexer(md)` 再遍历 tokens | 拿到 token 数组，自己找 `type==='table'` | 要**自己维护"这张表在哪个标题下"** —— 得同时处理 heading token 与缩进/列表里的表 |
| **B. `marked.use({renderer:{table,heading}})`（本仓库）** | 渲染器按文档顺序被调用，标题栈顺手就有 | 依赖 renderer 的调用顺序（marked 保证深度优先正序） |

选 B 是因为它让 `path`（标题栈）与 `section`（当前归属）成为**解析的副产品**而不是第二套索引。
`toFlatRows` 的 parent 兜底链「显式上级列 > 所在小标题 > 调用方给的根名」直接就读它。

三个只有实测才能拿到的事实，都写在代码注释里，这里汇总：

1. **marked 会自动补齐短行**。三列表头遇上 `| 4 | 5 |`，交回来的仍是 3 个单元格（末格 `text` 为空串）。
   于是 `rows[i].length !== columns.length` 这个最自然的「列数不齐」判据**恒为假**。
   修法：回 `token.raw` 数源行竖线（`countCells()`），只用于诊断，不参与取值。
2. **renderer 拿到的单元格是带子 token 的对象**，取文本要走 `.text`；转义竖线 `\|` 由 marked 还原，
   但行内标记（`**华东**`）不会 —— 所以过一层 `plainText()`。
3. **`toNumber` 必须锚定**。这条是从 v12 的 `W38 → 38` 事故继承的：lab2 直接复用 `mdparse.toNumber`
   而不是另写一份，就是为了共用那条断言网（`useMarkdownParser.js` 的 `cellNum()` 只是薄包装）。

产出形状（`toFlatRows` 之后，用户第 2 步要的 `[{name, value, parent}]` 加上取证字段）：

```js
{ name: '华东', parent: '全国', value: 12480, pct: false, agg: 'sum', valueCol: '订单数',
  metrics: { '订单数': 12480, '完成数': 12005, '完成率': 0.962, '客单价': 62.7 },
  pctFlags: { '完成率': true, ... }, level: 2, path: [...], src: { section, row, columns, cells } }
```

**`Number()` 清洗发生在 `cellNum`（第 255 行附近），而不是传给 echarts 之前才做** ——
用户规范第 3 条要求的是"进 ECharts 前"，本实现把它提前到**数据出解析层的瞬间**，
这样 `value` 的类型在整条链路里只有一次真相。投影层（`toBarOption`）仍留了一道
`Number(r.value) + Number.isFinite` 兜底，因为 `currentData` 也接受页面自己拼的行。
两条都验：`★ lab2 数值清洗` 与 `lab2 投影 series 数值是 number`（见第八节）。

---

## 四、状态层：`pathStack` 与「派生只读」这条纪律

API 就是用户第 3 步点名的五个：`pathStack` / `currentData` / `drillDown(node)` / `goBack()` / `isRoot`。
其余（`breadcrumb` / `depth` / `maxDepth` / `tree` / `canDrill` / `goTo` / `reset`）是围绕它们的。

唯一值得写进文档的设计决定是这条纪律：

> **`pathStack` 只由四个动作函数改（`drillDown` / `goBack` / `goTo` / `reset`），
> 任何 computed 都不许回写它。**

初版不是这么写的，初版在 `currentData` 里调了一个 `syncRoot()`：长度 ≤ 1 时把
`[{name: rootName.value}]` 重新赋回栈里，"这样换文档后根名会自动跟上"。
它**逻辑上没错**，但 computed 里改状态等于让它依赖自己写的 ref，一次求值触发一次重算；
再叠上 `DrillChart` 的 `watch([currentData, pathStack], publish)` 与父页面的 `@change`，
就撞上 `Maximum recursive updates exceeded`。页面表现是**最坏的那种**：
明细表数字全对、图也画出来了，但点了不动、面包屑不变，控制台只在刷屏时报一句溢出。

改法是加一个**只读派生** `currentNode`：

```js
const currentNode = computed(() =>
  pathStack.value.length > 1 ? pathStack.value[pathStack.value.length - 1]
                             : { name: rootName.value, matchedBy: 'root' }
)
```

根名从 `rootName`（computed）取，不回写栈。`breadcrumb` 同理。于是换文档时根层自动跟上，
不需要任何同步动作，数据流重新变成单向。

这条纪律现在有**可执行表达**，不靠我记得（第八节的 ★ 递归更新回归位）：
反复求值 `currentData` / `breadcrumb` / `isRoot` / `maxDepth` 之后，
`pathStack.value` 的**引用必须还是同一个、长度必须还是 1**。

其余三个决定，每个都对应一类"不会报错的错"：

1. **`drillDown` 失败必须返回 `reason`**（`no_child` / `loop` / `empty_label`）。
   点了没反应会被判定成"功能坏了"，而组件把 reason 翻成文案显示在图下面。
2. **防回环**：栈里已有同名节点（`normLabel` 归一化后比）就拒绝。归一化会让「杭州」与「杭州市」
   同键，不加这道闸，A→B→A 能把栈撑到无限深而面包屑看着全是同一个名字。
3. **`maxDepth` 用 BFS 且带 `seen`**，因为归一化撞名可能造出**假环**，递归版本会直接爆栈。

一个现场拿到的例子能说明这些闸为什么要存在：`drill-tree.md` 喂进 `buildTree` 之后
**`roots` 是 2 而不是 1** —— 附录那张「口径变更说明」的 `parent` 是它自己的小标题，
而这个名字从没当过任何行的 `name`，于是它自成一簇。`buildTree` 按**子行数**排根
（`roots.sort((a,b)=>b.rows-a.rows || a.level-b.level)`），5 行的「全国」赢过 2 行的「附录」，
第一屏画的才是大区而不是「口径版本 / 生效日期」。**如果改成按 Map 插入顺序选根，这个错不会报，
只会让整页第一屏看着莫名其妙** —— 而附录那张表也确实拿不到数值列，`toFlatRows` 给它记了一条
「没有可画的数值列，只进表格不进图」的 warning（现场 1 条）。

---

## 五、组件层：跨端要做的五件事（用户第 4 步）

`DrillChart.vue` 只干四件事：投影成 option、绑点击、点击没进层就撤高亮、卸载 dispose。剩下全是坑。

### ① `provideEcharts(echarts)` 是必需行，不是可选优化

uni-echarts 的组件内部用 `useEcharts()` 拿库，而那是个 `inject`。**父级不 provide 时它不抛错，
只是画不出来** —— 拿到的是 `undefined`，然后在 `setOption` 里读 `registerPreprocessor` 才炸。
所以 `DrillChart.vue` 第 100 行那一句必须显式存在。官方 vite 插件能用 AST 自动注入，
本仓库**刻意关掉**（`UniEcharts({ echarts: { provide: false } })`）：
AST 注入等于把这行代码藏进构建配置，读组件的人看不出它跟 echarts 的关系。

### ② 容器必须有写死的像素高度

```html
<view class="dc-canvas" :style="{ height: canvasHeight }">   <!-- canvasHeight 默认 '400px' -->
  <uni-echarts custom-style="width:100%;height:100%" ... />
```

两个尺寸都要给：外层 `.dc-canvas` 给死高度（**不用百分比**，百分比要一路 parent 都有高度，
页面里嵌套两层就塌成 0，而 ECharts 拿到 0 高不会报错，只画一张空白）；
`custom-style` 给 uni-echarts 自己那个 `<view>` 打满 100%，否则它内部 `<canvas>` 的 100% 就是 0。
高度做成 prop 是为了让页面按端调（H5 400px / App 想收窄就传 360px）。

### ③ 点击不能信 `dataIndex`

```js
const hit = pickBand(currentData.value, { key: item.itemId ?? p.name, i: p.dataIndex })
```

从数据变了到 canvas 重绘完之间有个窗口，期间用户点的还是旧图，回传的下标却会被拿去查新数据 ——
于是「点杭州进宁波」，不报错、不崩，只是数据在说谎。`pickBand`（复用 `chart.js` 那一份，不重写）
优先认 `itemId`，当前层里找不到就返回 `null`，组件把这次点击**明确拒接**并在状态行显示原因。
本轮为了确认这条在真画面上成立做了逐柱核对，见第六节的实验记录。

### ④ 卸载即 dispose，而且必须包 try/catch

```js
onUnmounted(() => {
  const inst = chartRef.value
  if (!inst) return
  try {
    if (!inst.isDisposed()) inst.dispose()
    emit('dispose', { ok: true })
  } catch (e) {
    emit('dispose', { ok: false, error: e.message })
  }
})
```

uni-echarts 自己在 `onBeforeUnmount` 里已经 dispose 了，所以这一句**大概率是空跑**。
但「依赖第三方组件的清理」和「自己写清楚清理」是两回事：换库、升版本、或哪天有人改掉它，
泄漏只会表现为"路由来回切几次后 App 越来越卡"，极难定位。`isDisposed()` 先判 + try/catch 包住，
是因为实例已销毁时调公共 API 会抛 `ECharts is not initialized yet.` —— 那是正常路径不是错误。

### ⑤ 命中色必须写在 data item 级，不能写在 series 级

用户报的现象：**点一根没有下级的柱子，它也变成蓝色**。静止态本来是对的（可钻 `#2e6bff`、
不可钻 `#aeb9cc`），问题全在命中态，原来那行是：

```js
emphasis: { focus: 'none', itemStyle: { color: '#1f4fd8' } }   // ❌ series 级，对每根柱子都生效
```

判据在 echarts 自己手里：`util/states.js:177` —— **只有没声明** `emphasis.fill` 时才退化成
`liftColor(normalFill)`（灰柱会得到浅灰），声明了就无条件盖掉 normal 色。而 `BarView:732` 的
`setStatesStylesFromModel(el, itemModel)` 拿的是 **data item 的 model**，它沿 model 树继承 series 的
声明 —— 所以 series 级那一句等于给灰柱也染了蓝。

再叠上移动端的事件形状：`tap` 只有 mouseover、**没有 mouseout**，于是这层蓝会一直停在那根柱子上
直到点别处。画面在谎称「这根能进」，而同一时刻 tooltip 写着「无更细数据」。改两处：

- 命中色下放到 data item 并按 `drillable` 分支：可钻 `{ itemStyle: { color: '#1f4fd8' } }`，
  不可钻 `{}`（走默认提亮 → 浅灰反馈：有响应，但不冒充可下钻）；
- `enter()` 的失败分支与 `pickBand` 的拒接分支各调一次 `dispatchAction({ type: 'downplay', seriesIndex: 0 })`。

第二条不是冗余：撤高亮管的是「已经留在图上的态」（tooltip 的 shadow axisPointer、以及将来有人
把色改回 series 级的情形）。而 `dispatchAction` 在实例未就绪时是**抛** `ECharts is not initialized yet.`
的（`shared-core.js:694` 那层 publicApi 包装），所以照 ④ 的同一条教训包 try/catch。

> 这个 bug 的形态值得单独记：**它不是画错了，是语义泄漏**。每个颜色配置项都合法、echarts 一条警告
> 都不发，但「蓝 = 可下钻」这条只有本 UI 自己知道的约定被一个 series 级的懒声明打破了。断言只能靠
> 结构去锁（`lab2.spec.js` 里新增 4 条：series 级不得有 `emphasis.itemStyle`、不可钻 item 不得带蓝、
> 可钻 item 必须带 `#1f4fd8`、不可钻静止色仍是灰），因为它没法用眼睛看。

---

## 六、两个运行期故障的完整复盘

这一节是本文存在的理由：**功能一次写对，一次没跑过，两个故障都是"跑起来才看见"的**。
静态断言当时 94 条全绿 —— 它们管不到 inject，也管不到 computed 自激。

### ① `injection "Symbol(UniEcharts.echarts)" not found` → 一片空白

现场：canvas 采样 **0 个非透明像素**，控制台先报 inject 找不到，紧跟一条
`Cannot read properties of undefined (reading 'registerPreprocessor')`。
`provideEcharts(echarts)` 明明写了 —— 那为什么 inject 还是落空？

根因在 **vite 的依赖预打包**，与代码无关：

```
node_modules/.vite/deps/uni-echarts_shared.js:51  →  var ECHARTS_KEY = Symbol("UniEcharts.echarts")
node_modules/uni-echarts/src/shared-core.js:1     →  const ECHARTS_KEY = Symbol("UniEcharts.echarts")
```

`uni-echarts/shared` 这个入口是纯 `.js`，dev 模式下被 esbuild 预打包成上面那份；
而组件本体是 `.vue`，不预打包，走源码里的相对路径 `../../shared-core`。
两份模块各有一个 `Symbol(...)` —— **`Symbol` 每次调用都是新值，两个 key 不是同一个**，
于是组件 `inject(KEY_A)` 而页面 `provide(KEY_B)`，落空且**不报错**（Vue 只 warn 一次）。

修法：`vite.config.js` 引入官方插件并只借它两件事：

```js
UniEcharts({ echarts: { provide: false } })
```

- `optimizeDeps.exclude: ['uni-echarts']` —— 消掉双份模块；
- zrender `env.js` 的 `wx → uni` 垫片（**只对非 web 平台生效**）—— App 端要靠它把 `env.wxa` 判真。

取证两条：dev 起服务后 `node_modules/.vite/deps/_metadata.json` 里 `uni-echarts` 出现 **0 次**、
deps 目录下没有任何 `uni-*.js`；App 产物 `dist/build/app/app-service.js` 里 zrender 的环境判定被改写成

```js
"object"==typeof uni&&"function"==typeof uni.getSystemInfoSync?(mo.wxa=!0,mo.touchEventsSupported=!0)
```

而 web 产物里搜不到 `wxa` 相关分支（web 不走小程序判定，符合插件只对非 web 生效的说明）。
**注意边界**：`env.wxa` 为真才会触发 zrender 每帧末尾的 `layer.ctx.draw()`，
这是 uni-echarts 在 App 端**理论上能画出来**的机制前提；但**App 真机一次都没跑过**，
所以它只是"构建产物里那段代码存在"，不是"App 上能画"。

### ② `Maximum recursive updates exceeded` → 数据全对但点了不动

见第四节。现象、根因、改法、以及现在钉住它的那条断言都在那里。

### ③ 一次值得记录的排错方法失败

为了验「点第一根柱进的是不是华东」，我先后派了 6 轮浏览器子代理，前三轮结论互相矛盾：
一轮报"点第一根进了华北"，一轮擅自改去读源码并给出"PC 鼠标事件坐标恒 0"的错误推断。
两个坑都是我的任务书写得不好：

1. **zrender 的 click 需要 `mousedown`/`mouseup` 配对**（内部比 `_downEl === _upEl`）。
   只 `handler.dispatch('click')` 的话五根柱**全部无反应** —— 我一度把它读成"点击通路坏了"。
2. **子代理报的坐标不可信**：页面滚过之后它用了旧 `rect`，点进了柱子间隙。

最终定案的做法是：`chart.convertToPixel({seriesIndex:0},[i,1000])` 自己算柱心，
按 **mousedown → mouseup → click** 三连派发，五根柱**全部命中正确实体**
（华东→上海、华南→深圳市、华北→北京、华中→武汉、西南→成都），console 零报错。
教训写在这儿而不是写进脚本：**给浏览器子代理的任务必须是"只执行脚本、只抄回结果"的机械步骤**，
否则它会用推理替代实验。

---

## 七、可逆点与全局副作用

**全局副作用（必须先知道再决定用不用）**：uni-echarts 在初始化时调
`echarts.setPlatformAPI({ createCanvas: () => UniCanvas })`，这是**模块级全局**的。
后果：同一个逻辑层里如果还有别的代码在用 DOM 版 echarts（lab 页 ⑤ 段的 renderjs 壳**不在**逻辑层，
所以现在不冲突），它会拿到一个 uni 的 canvas 实现而不是浏览器 `HTMLCanvasElement`。
本项目当前的处置是「两条路线分页面共存、且分属不同运行时」，**不冲突，但也没做隔离**。
要隔离只能拆包或延后初始化 —— 本轮没做，别以为已经解决了。

**可逆点（回到 renderjs 壳要动的东西）**：`toBarOption` 产出的 option 里**带函数**
（tooltip / axisLabel / series.label 的 formatter，以及 `animationDelay` 的错峰函数）。
renderjs 路线跨「逻辑层 → 视图层」有序列化，函数会被**静默丢掉**。
所以：

- 换回 renderjs 壳时，这些 formatter 必须搬进视图层，显示口径改由 `shown[]` 数组传过去
  （`shown` 已经在返回值里了，就是为这一步留的）；
- `npm run check` 的 chart 组里那条「JSON-safe」断言会自动抓住漏搬 —— 这是 v21 定的口径，
  本文只登记为可逆点，不重复实现。

反过来，`useMarkdownParser` / `useDrillDown` 两个 composable 是**壳无关**的：
它们零 DOM、零 `uni.*`（`check:port` 的纯度组在钉这件事），换任何渲染路线都不用动。
这也正是它们这次能单独写出 94 条断言的原因。

---

## 八、验证台账

| 层 | 命令 / 手段 | 结果（本轮现场） |
|---|---|---|
| 逻辑断言 | `npm run check:lab2` | **94 / 0** |
| 全量断言 | `npm run check` | **379 / 0 / 1**（1 条待补是旧的 transform 项，与本文无关） |
| 搬运不变量 | `npm run check:port` | **84 / 0**（45 → 84，lab2 一节新增 39 条） |
| 构建 | `npx uni build` / `npx uni build -p app` | 双端 **exit 0** |
| dev 依赖预打包 | `_metadata.json` grep `uni-echarts` | **0 次**（排除生效） |
| App 产物垫片 | `app-service.js` grep `wxa` | 命中 4 处，判定读的是 `uni.getSystemInfoSync` |
| H5 画面 | 浏览器脚本 `getImageData` 采墨 | 根层 **41,575** 个非透明像素，5 根柱肉眼可见 |
| H5 交互 | 逐柱 mousedown→mouseup→click | **5/5 身份正确**，换指标列出 96.2%，console 干净 |

**变异测试（本轮新做的，5 个变异全部被抓）**：守卫写完不验就等于没写 ——
它可能是条永真的空断言。做法是临时把 bug 塞回源码、跑 `check:port` 确认对应那条变红、再逐字节改回。

| 变异 | 期望变红的那条 | 实测 |
|---|---|---|
| `vite.config.js` 注释掉 `UniEcharts(` | ★ 构建配置不得预打包 uni-echarts | **红** |
| `currentData` 里塞回 syncRoot 式回写 | ★ 递归更新回归位 | **红**（并如实报"栈引用是否同一=false"） |
| `toBarOption` 加回 `title: {show:false}` | ★ 投影不写 title 键 | **红** |
| 注释掉 `provideEcharts(echarts)` | ★ provideEcharts 显式可见 | **红** |
| 扁平行 `value` 改成 `String(num.value)` | ★ 数值清洗 | **红**（并连带抓红千分位、旁格与整张 lab2.spec） |

改回后复跑 `check:port` **84 / 0**、`check:lab2` **94 / 0**，并 `Select-String MUTATION-TEST`
命中 **0** 确认工作区没留变异残渣。

三条 ★ 是本轮真正的增量，因为**它们对应的三个 bug 都不会让静态断言变红**：
一个在打包期、一个在 Vue 的调度器里、一个在 echarts 的组件注册表里。

---

## 九、还没证明的事

1. **App 真机零证据。** 构建通过 ≠ 画得出来。至少要验三件：`echarts.init` 在 jscore 里不抛、
   canvas 实际有像素、`setPlatformAPI` 那个全局副作用在 App 端与别的库不打架。
2. **dh-marked 本身没跑过。** 本文只证明了它的底座 marked 17.0.2 能跑通整条链路。
3. **`env.wxa → ctx.draw()` 这条 flush 路径我没有下源码级结论。** 我的推理（老 canvas API 是动作队列、
   不 `draw()` 就不 flush，而 zrender 只在 `env.wxa` 为真时补调）与 **H5 实测能画出来**相矛盾。
   以实测为准：web 端不靠这条也能画。至于 web 端**具体**走的哪条路径，本文写成"未定"，
   别把第四节的机制说明当成 web 端的结论。
4. **没有性能账。** 5,975 字节的 mock 文档解析耗时不构成任何结论；真实文档（v20 量过 190 KB 级）
   在 App 端的解析与重绘帧率都没测。
5. **两条路线并存的维护成本没算。** lab（renderjs + DOM 双壳）与 lab2（uni-echarts）现在同时在场，
   最终只该留一个。留哪个是 T4.4/T4.5 的既有议题，本文不新增结论，只补一条：
   **uni-echarts 让"组件化"与"option 带函数"这两件事第一次同时成立**，
   这是它在选型桌上唯一新增的筹码。
   再补一条本轮定的边界：两边的代码已做到**运行时零耦合**（见第十节），
   所以"并存"的成本现在只剩体积与人的注意力，不再只剩"改一边会不会弄坏另一边"。
6. **底部标签改成恒水平之后，可读性没目视。** 现在按「绘图区 ÷ 柱数」收缩可写宽度并截断，
   375px / 5 根这个量级下「南京东路店」会不会被截成「南京东路…」、窄到 320px 时挤不挤，
   都是按估的 `PLOT_W_PX = 300` 推的，不是量的。断言只钉住了配置的形状，钉不住眼观。

---

## 十、lab 与 lab2 的边界：复制，而不是共享

用户定的边界是一句话：**「不要参合，如果存在代码复用就直接复制。」** 这一节记下它
落地时改了什么、以及这个决定真正的风险在哪 —— 因为"复制"听起来像退步，它确实有代价。

### 改之前的四处耦合

| 引用点 | 原本引的 | 现在 |
|---|---|---|
| `useMarkdownParser.js` | `import { inferAgg, toNumber } from '../utils/mdparse.js'` | 本文件内两份副本 |
| `useDrillDown.js` | `import { normLabel } from '../utils/drill.js'` | 本文件内一份副本 |
| `useDrillDown.js` | `import { fmtValue } from '../utils/chart.js'` | 本文件内一份副本 |
| `useDrillDown.js` | `export { pickBand } from '../utils/chart.js'` | 本文件内一份副本，re-export 撤掉 |

改完之后 lab2 侧对 `src/utils/**` 的 **import 是 0 条**（源码里还剩几处路径名，全在注释里，
守卫是 `stripComments` 之后再匹配 `from '...utils/...'`，所以两者分得开）。lab 侧一行没动：
`git diff --stat -- src/utils src/pages/lab` 为空。

层级模型本来就没共享，这次也没动：lab 的 `createDrill`（靠小标题表达归属）与 lab2 的
`buildTree`（靠 parent 列）仍是两套；解析也是两套（`mdparse.parse` 的手写 tokenizer vs marked 的 renderer）。

### 复制的代价，以及把它买回来的那条断言

五份副本里 `toNumber` 与 `inferAgg` 是**带坑库的**：锚定正则、文本列名黑名单、
ratio 不等于百分数，每一条都是实测换来的。共享时它们由同一个文件保证一致；复制之后，
「以后有人只改一边」会让两个台子对同一份 md 算出两种口径，而**两边的断言各自都会绿**——
这类错不报错、不崩，只是数字在说谎。

所以复制能成立的前提是：**分叉必须有一条会红的断言盯着**。`check-port.mjs` 的三·d 一节就是为它加的 7 条：

- 2 条结构位：两个 composable 的源码里不得再出现 `from '.../utils/...'`（把耦合接回去是零成本的，得有人拦）；
- 5 条等价位：同一批样本（`toNumber` 24 个、`inferAgg` 一张 7 列表、`normLabel` 16 个、
  `fmtValue` 13 组、`pickBand` 12 种载荷）分别喂两侧实现，逐个输出必须相等。

为了让等价断言能直接调，副本函数都带了 `export` —— 这是**为断言可见而付的价格**，不是给业务用的 API。
改完任何一侧后跑 `npm run check:port`（基线 91 / 0）。

### 反向验证：6 个变异

新写的守卫必须先证明它不是空断言（本仓库的既有纪律）。每个变异只注入一处、跑完立即还原，
脚本开头先验基线全绿：

| 注入的变异（只改 lab2 侧副本） | 精确打红的那条 | detail 露出的差异 |
|---|---|---|
| `toNumber` 去掉 `^ $` | ★ 副本等价 toNumber | `"1e3"`→null / `{value:1000}`；`"2."`→null / `2` |
| `inferAgg` 把黑名单短路成 `false` | ★ 副本等价 inferAgg | 「日期」列 `label` → `sum` |
| `normLabel` 去掉 `length > 2` | ★ 副本等价 normLabel | 「沙市」→「沙」、「省」→「」 |
| `fmtValue` 千分位阈值 1000 → 100 | ★ 副本等价 fmtValue | `999.995` → `"1000"` / `"1,000"` |
| `pickBand` 丢掉 `typeof p.i === 'number'` | ★ 副本等价 pickBand | `{i:'0'}` → `null` / 命中 `a` |
| 在 `useMarkdownParser.js` 里接回 `import ... '../utils/mdparse.js'` | ★ 结构位（等价位全绿） | `接回去了：from '../utils/mdparse.js'` |

最后一行是这节最有信息量的一条：**结构闸与等价闸相互独立** —— 把 import 接回去时行为完全正常
（接的是个别名，副本仍在生效），只有结构位会红。少写这一条，"零耦合"这件事就没有任何守卫。

跑这份表时先踩到了自己脚本里的一个坑，值得记：**脚本只在循环结束后统一还原文件**，
于是"不碰 mp 文件"的那几个变异会带着上一个变异（inferAgg 短路）的残留跑出幽灵红条，归因虚高。
改成每轮跑完立即还原 + 开头先验基线，每个变异的红条从 3 条降到干净的 2 条（1 条归因 + 1 条汇总）。

### 这个做法的适用边界

复制而不是共享，值得做的条件是：被复制的东西**小且稳定**（这里最长的 `inferAgg` 是 31 行），
且有一条等价断言盯着。反过来，如果哪天这几份副本长到上百行、或者开始互相调用，
就不该继续复制 —— 那时正确的做法是承认它们是一个共享模块，放进公共目录让两边都依赖它，
并把这条改判写回本节。副本存在的合理性完全挂在那 7 条断言上，不是挂在"它们很短"上。

---

## 十一、自查题（能答上再说这条路走稳了）

1. `provideEcharts` 那行删掉，页面会报什么、不报什么？为什么"不报错"比报错更危险？
2. vite 预打包为什么会造出两个 `Symbol`？`optimizeDeps.exclude` 与 `provide:false` 分别管哪件事？
3. `currentData` 里能不能为了"跟上文档变化"而回写 `pathStack`？写出正确的替代写法。
4. 点柱子时 `dataIndex` 在什么窗口里不可信？`pickBand` 返回 `null` 时 UI 该做什么？
5. md 里的 `'96.2%'` 应该在**哪一层**变成 `0.962`，又该在**哪一层**变成 `96.2`？两层的判据分别是什么？
6. 只 `dispatch('click')` 不派发 `mousedown`/`mouseup`，zrender 会怎样？这对"用脚本验证点击"意味着什么？
7. `setPlatformAPI` 为什么算全局副作用？本项目现在靠什么避免它伤到 renderjs 路线，这个办法的边界在哪？
8. 把 lab2 换成 renderjs 壳，`toBarOption` 的返回值里哪些字段必须搬家？哪条既有断言会抓住漏搬？
9. lab2 现在不 import `src/utils/*`。这个"零耦合"靠哪两条**相互独立**的闸守着？把 import 接回去时，
   那 5 条等价断言会不会红？为什么？
10. 「点无下级的柱子它变蓝了」为什么 echarts 一声不响？`emphasis` 写在 series 级与 item 级谁生效、
    为什么？移动端的 `tap` 为什么会把这层蓝留在图上不走？
11. 把底部标签从斜排改成恒水平，为什么不能只删 `rotate`？echarts 6 有没有「太挤就自己转一下」的
    自动倾斜（去 `AxisBuilder.js` 找那一行）？`width` 写死与按柱数收缩，各自在柱多柱少时坏在哪？
