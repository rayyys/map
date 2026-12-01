/**
 * 无环境差异的纯常量，放在 utils 层是为了让 `src/utils/*.js` 能整目录原样搬走
 * （见 docs/porting-checklist.md 第 2 节「可搬件」），不必跨目录拖一个 src 根文件。
 *
 * 为什么不直接放 config.js：
 * config.js 里有被 `#ifdef H5` 包裹的 API_BASE，而 src/utils/* 需要能被 Node
 * 以 ESM 直接 import 跑断言（见 scripts/check.mjs）—— utils 层一旦写
 * `import ... from '@/config.js'`，别名在 Node 里解析不了，整个断言网就废了。
 * 所以常量放这里，config.js 再 re-export 出去，保证**只有一个定义源**。
 */

/** 跳转来源标识（百度 URI API 规范要求，格式: 平台.应用.场景；高德叫 sourceApplication、腾讯叫 referer） */
export const URI_SRC = 'demo.mapchat.app'
