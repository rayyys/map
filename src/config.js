/**
 * 全局配置
 *
 * App 端走 uniCloud 云对象（server/ 逻辑已迁到 uniCloud-aliyun/cloudfunctions/chat），
 * 密钥在云端，客户端不需要配置任何地址；真机调试免改 IP、免防火墙。
 * H5 开发预览仍走本地薄后端 npm run server。
 */

// #ifdef H5
/** H5 开发预览：本地薄后端 */
export const API_BASE = 'http://localhost:8787'
// #endif

/** 跳转来源标识（百度 URI API 规范要求，格式: 平台.应用.场景） */
export const URI_SRC = 'demo.mapchat.app'

/**
 * 实验台入口开关（docs/todo-v3.md T0.1 的内部验证页，非交付内容）
 * 必须跨端可见：真机没有地址栏，靠这个入口才能进 lab 测 scheme 唤起。
 * 发正式包前置 false；彻底清掉还需删 pages.json 里的 lab 注册 + pages/lab 目录。
 */
export const SHOW_LAB_ENTRY = true
