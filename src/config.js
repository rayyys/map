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
