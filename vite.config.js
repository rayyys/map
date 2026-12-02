import { defineConfig } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'
import { UniEcharts } from 'uni-echarts/vite'
// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    uni(),
    // uni-echarts 官方插件。这里只借它两件事，第三件（AST 注入 provideEcharts）刻意关掉：
    // ① optimizeDeps.exclude —— 不排掉的话，dev 模式下 `uni-echarts/shared` 会被 esbuild 预打包成
    //    node_modules/.vite/deps/uni-echarts_shared.js，**里面自带一份** shared-core.js（含
    //    `Symbol('UniEcharts.echarts')`）；而组件本体是 .vue，不预打包、走源码相对路径 import 另一份
    //    shared-core.js。两个 Symbol 不是同一个 ⇒ 组件里 inject 落空，控制台报
    //    `injection "Symbol(UniEcharts.echarts)" not found`，echarts 变 undefined ⇒
    //    `registerPreprocessor` 抛错 ⇒ 图是一片空白，且不报渲染错误（实测踩过，见 docs/learn-drill2.md）。
    // ② zrender env.js 里 `wx` → `uni` 的垫片（只对非 web 平台生效）：App 端要靠它把
    //    `env.wxa` 判成真，zrender 才会在每帧末尾补调 uni 老 canvas API 的 ctx.draw()。
    // ③ provide:false —— AST 注入等于把这行代码藏进构建配置，本仓库要求它在组件里显式可见
    //    （DrillChart.vue 的 provideEcharts(echarts)），所以关掉自动注入只留上面两项。
    UniEcharts({ echarts: { provide: false } }),
  ],
})
