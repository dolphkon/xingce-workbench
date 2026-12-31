// 会话保活 + 过期提示回归测试：防止「登录过一会儿又要重新登录」复发
// 1) SDK 默认只在 access token 过期前 90s 续期，设备休眠/网络抖动易错过窗口 → 提前 2 分钟强制轮换句柄（过早轮换会放大单次 refresh_token 跨页竞态）
// 2) SIGNED_OUT 必须区分「从未登录」与「登录过期」，且不能把用户主动退出误判成过期
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const authSrc = readFileSync(new URL('../src/lib/auth.tsx', import.meta.url), 'utf8')
const mistakesSrc = readFileSync(new URL('../src/features/mistakes/MistakesPage.tsx', import.meta.url), 'utf8')
const layoutSrc = readFileSync(new URL('../src/components/Layout.tsx', import.meta.url), 'utf8')
const cloudSrc = readFileSync(new URL('../src/lib/cloud.ts', import.meta.url), 'utf8')
const cssSrc = readFileSync(new URL('../src/styles/global.css', import.meta.url), 'utf8')

// ⓪ 根治「刚登录就过期」：同步与 LLM 必须共用同一个 SDK client，
// 杜绝两个独立 SessionManager 用同一 refresh_token 并发刷新 → invalid_grant → 误登出。
assert.ok(cloudSrc.includes('sharedClientPromise'), '必须存在全局唯一的共享 client promise')
assert.ok(/function getSharedClient\(\)/.test(cloudSrc), '必须提供统一实例获取函数')
assert.ok(/export function getCloud\(\)[\s\S]*?return getSharedClient\(\)/.test(cloudSrc), 'getCloud 必须返回共享实例')
assert.ok(/export function getCloudForLlm\(\)[\s\S]*?return getSharedClient\(\)/.test(cloudSrc), 'getCloudForLlm 必须返回共享实例')
assert.ok(!/llmCloudPromise/.test(cloudSrc), '不得保留独立的 LLM client 实例')

// ① 保活常量与刷新调用
assert.ok(/KEEPALIVE_REFRESH_AHEAD_MS\s*=\s*2\s*\*\s*60\s*\*\s*1000/.test(authSrc), '须提前 2 分钟续期（早于 SDK 90 秒窗口，且不过度放大单次句柄轮换竞态）')
assert.ok(/KEEPALIVE_CHECK_MS\s*=\s*5\s*\*\s*60\s*\*\s*1000/.test(authSrc), '保活检查周期应为 5 分钟')
assert.ok(authSrc.includes('refreshSessionGuarded(cloud)'), '保活必须走受跨页锁保护的 refreshSession 轮换句柄')
assert.ok(authSrc.includes('data.expiresAt - Date.now()'), '应先读 expiresAt 判断是否进入续期窗口')
assert.ok(authSrc.includes('clearInterval(keepAlive)'), '卸载时必须清理保活定时器，避免泄漏')

// ② 过期提示区分 + 主动退出不算过期
assert.ok(authSrc.includes("LAST_USER_KEY = 'xingce-last-user-v1'"), '应持久化上次登录用户用于过期提示')
assert.ok(authSrc.includes('setSessionExpired(true)'), 'SIGNED_OUT 且之前已登录时应标记会话过期')
assert.ok(authSrc.includes('!manualSignOutRef.current'), '用户主动退出不能误判为会话过期')
assert.ok(authSrc.includes('sessionExpired: boolean'), 'AuthState 必须暴露 sessionExpired')
assert.ok(authSrc.includes('lastUser: SyncUser | null'), 'AuthState 必须暴露 lastUser')
// ③ 防「刚登录就误报过期」：区分事件类型 + SIGNED_OUT 二次确认 + 忽略 INITIAL_SESSION 空值
assert.ok(/onAuthStateChange\(\(event, session\)/.test(authSrc), '回调必须接收 event 参数以区分事件类型')
assert.ok(authSrc.includes("event === 'SIGNED_OUT'"), '仅在 SIGNED_OUT 事件判定过期')
assert.ok(authSrc.includes('confirmSignedOut'), 'SIGNED_OUT 必须二次确认会话后才判过期')
assert.ok(authSrc.includes('getSessionGuarded(cloud)'), '会话读取须走跨页互斥入口')
assert.ok(authSrc.includes('INITIAL_SESSION'), '必须显式忽略 INITIAL_SESSION 的空 session')

const syncSrc = readFileSync(new URL('../src/lib/sync.ts', import.meta.url), 'utf8')
assert.ok(/const retry = await getSessionGuarded\(cloud\)/.test(syncSrc), 'OAuth 回调未返回 session 时须经跨页互斥入口复核真实会话')
assert.ok(syncSrc.includes('oauthRestoreInFlight'), 'StrictMode 双挂载时 OAuth 回调必须去重，只消费一次 code')
assert.ok(/finally\(\(\) => \{ oauthRestoreInFlight = null \}\)/.test(syncSrc), '回调去重锁消费后须复位，避免阻塞后续真实登录')
// ④ 登录恢复后必须冲刷待推送队列，否则过期期间编辑的笔记/解析留在本地、被云端旧版覆盖
assert.ok(syncSrc.includes('if (!session) {') && syncSrc.indexOf('await flushPushes()') > syncSrc.indexOf('if (!session) {'), 'syncNow 确认登录后必须先 flushPushes 补传本地编辑，再拉取云端')
assert.ok(syncSrc.indexOf('await flushPushes()') < syncSrc.indexOf("select('store, item_id, payload, updated_at, deleted')"), '冲刷必须在拉取云端之前，避免读到未补传的旧数据')

// ③ 过期提示文案已更新（错题库横幅已移除，过期态改由顶部极简同步按钮 + 设置面板承担）
assert.ok(!mistakesSrc.includes('云登录已过期'), '错题库蓝色横幅已移除，不再内嵌过期提示')
assert.ok(layoutSrc.includes('云登录已过期'), '顶部同步入口须区分登录过期')
assert.ok(layoutSrc.includes('点击重新登录'), '顶部同步入口过期态须提示重新登录')
assert.ok(layoutSrc.includes('云登录已过期'), '设置面板提示须区分登录过期')

// ⑤ 同步数据可见性：auth 沉淀最近一次同步的上传/下载条数，顶部按钮悬停展示；旋转动画保证可见
assert.ok(authSrc.includes('lastSyncStats: { pushed: number; pulled: number; at: number } | null'), 'AuthState 须声明同步统计字段')
assert.ok(authSrc.includes('setLastSyncStats({ pushed: result.pushed, pulled: result.pulled, at })'), '每次同步成功都须记录上传/下载条数（含登录自动同步）')
assert.ok(/await sync\(\)/.test(authSrc), '首屏/手动/本地变更自动同步须统一复用 sync() 入口（统计只记一处，避免重复状态机）')
assert.ok(authSrc.includes('setLastSyncStats(null)'), '退出/过期须清空同步统计')
assert.ok(authSrc.includes('lastSyncStats, signIn'), '同步统计须暴露到 context value')
assert.ok(layoutSrc.includes('上次同步：上传 ${lastSyncStats.pushed} 项 / 下载 ${lastSyncStats.pulled} 项'), '顶部按钮悬停须显示上传/下载具体条数')
// 旋转动画：同步中 svg 持续旋转 + 最短展示时长，避免一闪而过
assert.ok(/\.topbar-sync-mini\.syncing svg[\s\S]{0,80}animation: tsb-spin \.7s linear infinite/.test(cssSrc), '同步中按钮图标须持续旋转')
assert.ok(cssSrc.includes('@keyframes tsb-spin'), '旋转动画关键帧须存在')
assert.ok(authSrc.includes('SYNC_SPINNER_MIN_MS = 600') && /finishSyncing\(/.test(authSrc), '同步中状态须保证最短展示时长，让旋转可见')

console.log('会话保活 + 过期提示 + 防误报 + 单实例/回调去重/待推送冲刷 + 同步数据可见性测试：38/38 通过')
