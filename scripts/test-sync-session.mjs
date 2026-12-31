// 回归：云会话续期冷却期点击同步不得误报失败；会话恢复后继续完整双向同步
// 覆盖：强制续期绕过 SDK 60s 冷却、会话/离线结果分类、退避重试不落红色 error 态
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const root = new URL('../src/', import.meta.url).pathname
const read = (p) => readFileSync(root + p, 'utf8')
const syncSrc = read('lib/sync.ts')
const authSrc = read('lib/auth.tsx')
const layoutSrc = read('components/Layout.tsx')

let n = 0
const ok = (cond, msg) => { assert.ok(cond, msg); n += 1 }

// ---------- ① sync：区分真实失败与会话暂未就绪 ----------
ok(/export type SyncIssueCode = 'NO_SESSION' \| 'SESSION_WAITING' \| 'OFFLINE'/.test(syncSrc),
  '同步结果须区分真实失败与会话等待/离线')
ok(syncSrc.includes('acquireSession'), '须有统一会话获取入口')
ok(/cloud\.auth\.getSession\(\)[\s\S]{0,600}cloud\.auth\.refreshSession\(\)/.test(syncSrc),
  'getSession 拿不到会话时须强制续期，绕过 SDK 续期冷却窗口')
ok(/withTimeout\(cloud\.auth\.refreshSession\(\), SESSION_REFRESH_TIMEOUT_MS/.test(syncSrc),
  '强制续期须有超时保护，避免同步一直转圈')
ok(/code: transient \? 'SESSION_WAITING' : 'NO_SESSION'/.test(syncSrc),
  '续期失败与确实未登录须返回不同代码')
ok(/return \{ session: null, transient: true \}/.test(syncSrc),
  'forceRefresh 静默返回 null（error 也为空）须判为暂时不可用，不得误判为未登录')
ok(/flushPushes\(\)[\s\S]{0,1200}acquireSession\(cloud\)/.test(syncSrc),
  '即时推送队列须复用统一会话获取，冷却期不再因裸 getSession 卡住')
ok(syncSrc.includes("navigator.onLine === false"), '离线状态须单独识别，避免误判为同步失败')
ok(syncSrc.includes('isSessionRejected'), '同步中 token 过期须识别并续期重试')
ok(/authRetry === 0 && isSessionRejected\(err\)/.test(syncSrc), 'token 过期须完整重试一次再失败')

// ---------- ② auth：等待会话期间保持同步中，退避重试，不误报红色失败 ----------
ok(/SESSION_RETRY_DELAYS_MS = \[300, 700, 1500, 3000\]/.test(authSrc), '须有会话恢复退避重试间隔')
ok(authSrc.includes('sessionExpiredRef'), '须用会话过期引用同步停止等待循环')
ok(authSrc.includes('syncGenerationRef') && /generation !== syncGenerationRef\.current/.test(authSrc), '须用同步代次防止旧收尾覆盖新一轮状态')
ok(/const waitingForSession = result\.code === 'NO_SESSION' \|\| result\.code === 'SESSION_WAITING' \|\| result\.code === 'OFFLINE'/.test(authSrc),
  '三类非数据错误须走会话等待分支')
ok(/await new Promise<void>\(\(resolve\) => \{ window\.setTimeout\(resolve, SESSION_RETRY_DELAYS_MS\[attempt\]\) \}\)/.test(authSrc),
  '会话未就绪须在同步任务内退避等待，而不是结束转圈报错')
ok(/finishSyncing\('pending'/.test(authSrc), '等待窗口耗尽须落 pending（dirty 待同步），而非 error')
ok(/PENDING_RETRY_MS = 12_000/.test(authSrc), '须有 pending 态自动补同步间隔常量')
ok(/outcome === 'pending'[\s\S]{0,700}pendingRetryTimerRef\.current = window\.setTimeout/.test(authSrc),
  '落 pending 后须安排自动补同步，会话恢复后把滞留本地改动推上云')
ok(/if \(dirtyRef\.current && userRef\.current && !sessionExpiredRef\.current && !syncingRef\.current\)/.test(authSrc),
  '补同步须仅在仍有改动、已登录、未过期、未同步中时发起')
ok(/if \(syncingRef\.current\) \{[\s\S]{0,300}pendingManualRef\.current = true/.test(authSrc),
  '同步进行中本地写入/点击须排队补跑，编辑错题写 mistakes+bank 不得丢同步')
ok(/outcome === true[\s\S]{0,260}window\.clearTimeout\(pendingRetryTimerRef\.current\)/.test(authSrc),
  '同步成功后须取消 pending 补跑，避免多余云请求')
ok(!authSrc.includes('会话尚未就绪，请稍候重试'), '不得再向用户展示"会话尚未就绪"失败文案')
ok(!/if \(!userRef\.current \|\| sessionExpiredRef\.current\) \{[\s\S]{0,200}setSyncPhase\('error'\)/.test(authSrc),
  '确实未登录/过期须静默离线，不得落 error')
ok(!/void cloud\.auth\.getSession\(\)\.then\(\(\{ data \}\) => \{ if \(data\) void sync\(\) \}\)/.test(authSrc),
  '自动同步触发面不得用 getSession 结果当门禁（冷却期会漏同步）')

// ---------- ③ UI：待同步态给出可解释文案 ----------
ok(layoutSrc.includes('lastResult'), '顶部同步按钮须消费最近一次同步提示')
ok(/暂不可用\|恢复后自动同步/.test(layoutSrc), '待同步态须说明会话/网络暂不可用且改动已保留')

// ---------- ④ 运行时：模拟 SDK 续期冷却，验证强制续期确实恢复会话 ----------
// sync.ts 顶层会 restorePending()，先注入最小 window 环境再导入已打包模块
globalThis.window = {
  localStorage: { getItem: () => null, setItem: () => {} },
  location: { host: 'example.com', href: 'http://example.com/' },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
  setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
  clearTimeout: (id) => clearTimeout(id),
}
const { acquireSession, isSessionRejected } = await import('../node_modules/.cache/sync-error.mjs')
const fakeCloud = (getSession, refreshSession) => ({ auth: { getSession, refreshSession } })

let getCalls = 0
let refreshCalls = 0
const recovered = await acquireSession(fakeCloud(
  async () => { getCalls += 1; return { data: null, error: null } },
  async () => { refreshCalls += 1; return { data: { user: { id: 'u-recovered' } }, error: null } },
))
ok(recovered.session?.user?.id === 'u-recovered', '冷却期空会话须经强制续期后恢复')
ok(refreshCalls === 1 && getCalls === 3, '须在两次 getSession 为空后、再经续期前复核新句柄才强制续期（共 3 次读取）')

const stillTransient = await acquireSession(fakeCloud(
  async () => ({ data: null, error: null }),
  async () => ({ data: null, error: { kind: 'network', message: '网络抖动', status: 0 } }),
))
ok(stillTransient.session === null && stillTransient.transient === true, '续期仍失败须标记为暂时不可用，交给 UI 退避等待')

// 核心回归：forceRefresh 静默返回 {data:null,error:null}（SDK 冷却/网络抖动真实行为）不得误判为未登录
const silentNull = await acquireSession(fakeCloud(
  async () => ({ data: null, error: null }),
  async () => ({ data: null, error: null }),
))
ok(silentNull.session === null && silentNull.transient === true,
  'SDK 静默空会话（error 也为 null）须判为暂时不可用，而非「请先登录」')

let delayedGets = 0
const delayed = await acquireSession(fakeCloud(
  async () => { delayedGets += 1; return delayedGets === 1 ? { data: null, error: null } : { data: { user: { id: 'u-delayed' } }, error: null } },
  async () => { throw new Error('不应触发强制续期') },
))
ok(delayed.session?.user?.id === 'u-delayed', 'SDK inflight 刷新落地后须直接使用恢复的会话')

ok(isSessionRejected({ kind: 'unauthenticated', message: 'no active session', status: 0 }), 'token 失效须触发同步中续期重试')
ok(isSessionRejected({ status: 401, message: 'JWT expired' }), '401/JWT 过期须触发续期重试')
ok(!isSessionRejected({ kind: 'permission-denied', message: 'RLS denied', status: 403 }), 'RLS 权限错误不得误判为会话失效')

console.log(`sync-session: ${n}/${n} 断言通过`)
