// 会话保活 + 过期提示回归测试：防止「登录过一会儿又要重新登录」复发
// 1) SDK 默认只在 access token 过期前 90s 续期，设备休眠/网络抖动易错过窗口 → 必须提前 10 分钟强制轮换句柄
// 2) SIGNED_OUT 必须区分「从未登录」与「登录过期」，且不能把用户主动退出误判成过期
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const authSrc = readFileSync(new URL('../src/lib/auth.tsx', import.meta.url), 'utf8')
const mistakesSrc = readFileSync(new URL('../src/features/mistakes/MistakesPage.tsx', import.meta.url), 'utf8')
const layoutSrc = readFileSync(new URL('../src/components/Layout.tsx', import.meta.url), 'utf8')

// ① 保活常量与刷新调用
assert.ok(/KEEPALIVE_REFRESH_AHEAD_MS\s*=\s*10\s*\*\s*60\s*\*\s*1000/.test(authSrc), '必须提前 10 分钟续期（SDK 默认仅 90 秒）')
assert.ok(/KEEPALIVE_CHECK_MS\s*=\s*5\s*\*\s*60\s*\*\s*1000/.test(authSrc), '保活检查周期应为 5 分钟')
assert.ok(authSrc.includes('cloud.auth.refreshSession()'), '保活必须调用 refreshSession 轮换句柄')
assert.ok(authSrc.includes('data.expiresAt - Date.now()'), '应先读 expiresAt 判断是否进入续期窗口')
assert.ok(authSrc.includes('clearInterval(keepAlive)'), '卸载时必须清理保活定时器，避免泄漏')

// ② 过期提示区分 + 主动退出不算过期
assert.ok(authSrc.includes("LAST_USER_KEY = 'xingce-last-user-v1'"), '应持久化上次登录用户用于过期提示')
assert.ok(authSrc.includes('setSessionExpired(true)'), 'SIGNED_OUT 且之前已登录时应标记会话过期')
assert.ok(authSrc.includes('!manualSignOutRef.current'), '用户主动退出不能误判为会话过期')
assert.ok(authSrc.includes('sessionExpired: boolean'), 'AuthState 必须暴露 sessionExpired')
assert.ok(authSrc.includes('lastUser: SyncUser | null'), 'AuthState 必须暴露 lastUser')

// ③ 两处提示文案都已更新
assert.ok(mistakesSrc.includes('云登录已过期'), '错题库提示须区分登录过期')
assert.ok(mistakesSrc.includes('重新登录并同步'), '错题库过期态按钮文案须更新')
assert.ok(layoutSrc.includes('云登录已过期'), '设置面板提示须区分登录过期')

console.log('会话保活 + 过期提示测试：13/13 通过')
