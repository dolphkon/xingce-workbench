// 云会话恢复 + 多端冲突保护回归：
// ① 启动恢复时 SDK 冷却/网络抖动导致的空会话，须强制续期恢复而不是要求重新登录
// ② 会话获取总耗时受预算约束，不撑爆同步看门狗
// ③ 推送前复核云端时间戳：其它设备并发写入的新版不得被旧快照盲覆盖，并当轮落地本机
// ④ 即时推送队列同样不得用旧 payload 覆盖远端较新数据
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const authSrc = readFileSync(new URL('../src/lib/auth.tsx', import.meta.url), 'utf8')
const layoutSrc = readFileSync(new URL('../src/components/Layout.tsx', import.meta.url), 'utf8')
const syncSrc = readFileSync(new URL('../src/lib/sync.ts', import.meta.url), 'utf8')

let n = 0
const ok = (cond, msg) => { assert.ok(cond, msg); n += 1 }

// ---------- 源码约束：会话恢复闭环与状态反馈 ----------
ok(/export const SESSION_STORAGE_KEY/.test(readFileSync(new URL('../src/lib/cloud.ts', import.meta.url), 'utf8')),
  'cloud.ts 须暴露会话存储键供恢复探测')
ok(syncSrc.includes('export function hasStoredRefreshHandle()'), '须能判断本地是否仍保有可续期句柄')
ok(/if \(hasStoredRefreshHandle\(\)\) \{[\s\S]{0,1800}refreshSessionGuarded\(cloud\)/.test(syncSrc) &&
  /refreshSessionGuarded[\s\S]{0,600}cloud\.auth\.refreshSession\(\)/.test(syncSrc),
  'restoreAuth 在无会话但仍有句柄时须强制续期恢复（跨页互斥）')
const cloudSrc = readFileSync(new URL('../src/lib/cloud.ts', import.meta.url), 'utf8')
ok(cloudSrc.includes('withRefreshLock') && cloudSrc.includes('REFRESH_LOCK_NAME') &&
  ["'getSession'", "'getAccessToken'", "'refreshSession'", "'handleWechatWebCallback'"]
    .every((name) => cloudSrc.includes(`wrap(${name})`)) && syncSrc.includes('export async function getSessionGuarded'),
  'SDK client 全体会话入口（含 database 隐式续期所走的 getAccessToken）须跨页串行化，避免单次轮换 refresh_token 冲突')
ok(cloudSrc.includes('SESSION_BACKUP_KEY') && cloudSrc.includes('restoreSessionFromBackup') &&
  cloudSrc.includes('sessions.abandon =') && cloudSrc.includes('failedHandle') &&
  cloudSrc.includes('withLeaseLock') && syncSrc.includes('restoreSessionFromBackup()'),
  'SDK abandon 清库前须备份句柄、保护其他页已轮换的新会话，并在无 Web Locks 环境降级为租约锁')
ok(authSrc.includes('const healed = await restoreSessionFromBackup()'),
  'SIGNED_OUT 判过期前须尝试用备份句柄续期自愈')
// 同页并发续期必须串行：重入不得放行，否则本页两个流程用同一旧句柄并发 /v1/token 触发 invalid_grant
ok(cloudSrc.includes('lockChain') && !cloudSrc.includes('lockDepth') &&
  cloudSrc.includes('locks.request(REFRESH_LOCK_NAME, fn)'),
  '同页并发续期须经排队链串行化，重入不得直接放行（防本页并发 invalid_grant 清会话）')
ok(/wrap\('signOut'\)/.test(cloudSrc), '登出须纳入跨页续期锁，避免在途续期把用户重新登入')
for (const ipadFile of ['public/ipad-app.html', 'public/ipad.html']) {
  const html = readFileSync(new URL(`../${ipadFile}`, import.meta.url), 'utf8')
  ok(html.includes("var XC_REFRESH_LOCK_NAME = XC_SESSION_KEY + ':refresh'") &&
    html.includes("auth.getAccessToken = function () { return xcWithRefreshLock(origToken) }") &&
    html.includes('function xcBindAuthRecovery') &&
    html.includes('function xcRestoreFromBackup') &&
    html.includes('sessions.abandon = function ()') &&
    html.includes('function xcWithLeaseLock') &&
    html.includes('var xcLockChain = Promise.resolve()') &&
    html.includes('locks.request(XC_REFRESH_LOCK_NAME, fn)') &&
    !html.includes('xcLockDepth'),
    `${ipadFile} 须与主站共用同一把锁、覆盖 getAccessToken 并具备备份自愈/abandon 保护/租约锁降级/同页排队串行`)
}
ok(authSrc.includes('refreshSessionGuarded(cloud)') && authSrc.includes('justSignedInAtRef'),
  '保活续期须受跨页锁保护，刚登录后的 SIGNED_OUT 须优先复核恢复')
ok(/confirmSignedOut[\s\S]{0,1800}acquireSession\(cloud\)/.test(authSrc),
  'SIGNED_OUT 二次确认须经 acquireSession 检测跨页新句柄，不能只做裸 getSession')
ok(readFileSync(new URL('../src/lib/imageStore.ts', import.meta.url), 'utf8').includes('getSessionGuarded(cloud)'),
  '图片上传读取会话也须走跨页互斥入口')
ok(/ACQUIRE_SESSION_BUDGET_MS = 9000/.test(syncSrc), '会话获取须有总预算，防止叠加超时')
ok(syncSrc.includes('filterStalePushes'), '推送前须复核云端时间戳，杜绝盲覆盖')
ok(syncSrc.includes('pullConflictRows'), '并发冲突项须当轮落地本机')
ok(syncSrc.includes('export function getPendingCount()'), '须暴露待推送队列条数')
ok(syncSrc.includes('PENDING_CHANGE_EVENT'), '待推送队列变化须派发事件供 UI 实时反馈')
ok(authSrc.includes('const recoverSession = useCallback'), 'auth 须有统一会话恢复入口')
ok(authSrc.includes('recoverTimerRef'), '会话恢复须有退避重试定时器')
ok(authSrc.includes('sessionRecovering'), 'AuthState 须暴露会话恢复状态')
ok(authSrc.includes('sessionRecoveringRef.current && !userRef.current'), '会话恢复期间触发面不得因 user 为空而停摆')
ok(/if \(!data\) \{[\s\S]{0,200}recoverSessionRef\.current\?\.\(true\)/.test(authSrc),
  '保活检查拿到空会话时须触发强制续期恢复，不得直接 return')
ok(/if \(!active \|\| prevId !== expectedPrevId\) return/.test(authSrc),
  'SIGNED_OUT 二次确认期间若已重新登录，不得把新会话打回离线态')
ok(/finishSyncing\('pending'[\s\S]{0,400}getPendingCount\(\)/.test(authSrc) ||
  authSrc.includes('const queued = getPendingCount()'), 'pending 文案须展示滞留改动条数')
ok(layoutSrc.includes('pendingCount'), '顶部与设置面板须展示待上云条数')
ok(layoutSrc.includes('同步范围：'), '设置面板须明确同步范围与冲突/重试策略')

// ---------- 运行时：注入假云 SDK 验证真实调用顺序 ----------
const KEY = 'workbuddy-cloud.session.wbpk_6G3nteaUKurmlxHnjcgVk3_BV5PE2vtrQdfg0w8QGMoc8pGU0tkMwCX'
const ls = new Map()
globalThis.window = {
  localStorage: {
    getItem: (k) => ls.get(k) ?? null,
    setItem: (k, v) => ls.set(k, String(v)),
    removeItem: (k) => ls.delete(k),
  },
  location: { host: 'xingce-workbench-ai.app.workbuddy.host', href: 'https://xingce-workbench-ai.app.workbuddy.host/' },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
  setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 40)),
  clearTimeout: (id) => clearTimeout(id),
}
globalThis.history = { replaceState: () => {} }
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true })

const mod = await import('../node_modules/.cache/sync-cloud-mock.mjs')
const { restoreAuth, acquireSession, syncNow, queuePush, flushPendingNow, getPendingCount, hasStoredRefreshHandle } = mod

let activeCloud = null
globalThis.__FAKE_CLOUD__ = {
  auth: {
    getSession: (...args) => activeCloud.auth.getSession(...args),
    refreshSession: (...args) => activeCloud.auth.refreshSession(...args),
  },
  database: {
    from: (...args) => activeCloud.database.from(...args),
  },
}

function mockCloud({ getSession, refreshSession, mainRows = [], recheckRows = [], conflictRows = [] }) {
  const calls = { getSession: 0, refreshSession: 0, mainSelect: 0, recheck: 0, upserts: [], conflictSelect: 0 }
  const cloud = {
    auth: {
      getSession: async () => { calls.getSession += 1; return getSession(calls.getSession) },
      refreshSession: async () => { calls.refreshSession += 1; return refreshSession(calls.refreshSession) },
    },
    database: {
      from: () => ({
        select: (cols) => ({
          in: async () => {
            if (String(cols).includes('payload,updated_at,deleted')) {
              calls.conflictSelect += 1
              return { data: conflictRows, error: null }
            }
            calls.recheck += 1
            return { data: recheckRows, error: null }
          },
          then: (resolve) => {
            calls.mainSelect += 1
            return Promise.resolve({ data: mainRows, error: null }).then(resolve)
          },
        }),
        upsert: async (chunk) => { calls.upserts.push(chunk); return { error: null } },
      }),
    },
  }
  activeCloud = cloud
  return { cloud, calls }
}

const validSession = { user: { id: 'u-recover', name: 'Tester' }, expiresAt: Date.now() + 3600_000, refreshToken: 'handle-1' }

// ① 启动恢复：两次 getSession 空 + refreshSession 首次 504 + 再次强制续期成功
ls.set(KEY, JSON.stringify({ accessToken: 'expired', refreshToken: 'handle-1', expiresAt: Date.now() - 1000, user: { id: 'u-recover', name: 'Tester' } }))
ok(hasStoredRefreshHandle(), '本地应识别到可续期句柄')
let refreshed = false
const rec = mockCloud({
  // 只有强制续期真正成功后 getSession 才读到新会话，模拟 SDK 冷却期间一直返回空
  getSession: () => refreshed ? { data: validSession, error: null } : { data: null, error: null },
  refreshSession: (i) => {
    if (i === 1) return { data: null, error: { kind: 'network', message: '504', status: 504 } }
    refreshed = true
    return { data: validSession, error: null }
  },
})
const restored = await restoreAuth()
ok(restored?.id === 'u-recover', '启动瞬时续期失败后须自动恢复登录态，而非要求重新登录')
ok(rec.calls.refreshSession >= 2, '须持续强制续期直至恢复或句柄失效')

// ② 会话获取预算：静默空会话判暂时可用且不超时
const stuck = mockCloud({
  getSession: () => ({ data: null, error: null }),
  refreshSession: () => ({ data: null, error: null }),
})
const t0 = Date.now()
const acquired = await acquireSession(stuck.cloud)
const elapsed = Date.now() - t0
ok(acquired.session === null && acquired.transient === true, 'SDK 静默空会话须判暂时不可用')
ok(elapsed < 11_000, `会话获取须受总预算约束（实测 ${elapsed}ms）`)

// ③ 并发写冲突保护：本地 updatedAt=3000，初始云端=2000，推送前复核发现远端已到 4000
ls.set('xingce-cache-v1-docs', JSON.stringify([{ id: 'd1', title: 'local-3000', updatedAt: 3000 }]))
const race = mockCloud({
  getSession: () => ({ data: validSession, error: null }),
  refreshSession: () => ({ data: validSession, error: null }),
  mainRows: [{ store: 'docs', item_id: 'd1', payload: { id: 'd1', title: 'remote-2000' }, updated_at: 2000, deleted: false }],
  recheckRows: [{ store: 'docs', item_id: 'd1', updated_at: 4000, deleted: false }],
  conflictRows: [{ store: 'docs', item_id: 'd1', payload: { id: 'd1', title: 'remote-4000' }, updated_at: 4000, deleted: false }],
})
const raceResult = await syncNow()
ok(raceResult.ok, '并发冲突下同步本身仍应成功完成')
ok(race.calls.upserts.length === 0, '远端已更新到 4000 时不得用本地 3000 旧快照 upsert')
ok(race.calls.conflictSelect >= 1, '须拉取冲突项的远端完整内容')
const localAfter = JSON.parse(ls.get('xingce-cache-v1-docs') || '[]')
ok(localAfter.some((d) => d.id === 'd1' && d.title === 'remote-4000'), '并发冲突须当轮把远端新版落地本机')

// ④ 即时推送队列：待推送项 outdated 时不得覆盖远端较新版
queuePush('docs', 'd2', { id: 'd2', title: 'queued-old' }, 1000)
ok(getPendingCount() === 1, '待推送队列应含 1 项')
const flush = mockCloud({
  getSession: () => ({ data: validSession, error: null }),
  refreshSession: () => ({ data: validSession, error: null }),
  recheckRows: [{ store: 'docs', item_id: 'd2', updated_at: 5000, deleted: false }],
  conflictRows: [{ store: 'docs', item_id: 'd2', payload: { id: 'd2', title: 'remote-5000' }, updated_at: 5000, deleted: false }],
})
flushPendingNow()
await new Promise((resolve) => setTimeout(resolve, 100))
ok(flush.calls.upserts.length === 0, '待推送旧项不得盲覆盖远端较新版')
ok(getPendingCount() === 0, '过期待推送项经远端新版落地后应出队，避免永久滞留')

// ⑤ 同一 refresh 句柄短时复用：连续会话获取不得反复触发 SDK 续期轮换
ls.set(KEY, JSON.stringify({ accessToken: 'cached', refreshToken: 'handle-cache', expiresAt: Date.now() + 3600_000, user: { id: 'u-recover', name: 'Tester' } }))
const cacheCase = mockCloud({
  getSession: () => ({ data: validSession, error: null }),
  refreshSession: () => ({ data: validSession, error: null }),
})
const a1 = await acquireSession(cacheCase.cloud)
const a2 = await acquireSession(cacheCase.cloud)
ok(a1.session?.user?.id === 'u-recover' && a2.session?.user?.id === 'u-recover', '同一句柄会话获取应返回有效用户')
ok(cacheCase.calls.getSession === 1, '同一句柄短时内连续 acquireSession 须复用，避免重复轮换 refresh_token')

// ⑥ 同页并发续期须串行：本页两个流程同时续期，服务端单次轮换下不得出现 invalid_grant
// （重入放行会让两者并发请求 /v1/token，一次成功一次 invalid_grant → SDK abandon 清会话）
Object.defineProperty(globalThis, 'navigator', {
  value: { onLine: true, locks: undefined }, configurable: true,
})
// 主键已被 SDK abandon() 清空、只剩备份句柄：两路并发续期须串行
ls.delete(KEY)
ls.set('xingce-cloud-session-backup-v1', JSON.stringify({ accessToken: 'expired', refreshToken: 'R-same', expiresAt: Date.now() - 1000, user: { id: 'u-recover', name: 'Tester' } }))
const used7 = new Set()
let invalidGrants7 = 0
let tokenAttempts7 = 0
const makeTokenResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
})
const onSharedToken7 = (body) => {
  tokenAttempts7 += 1
  if (used7.has(body.refresh_token)) {
    invalidGrants7 += 1
    return makeTokenResponse(401, { error: 'invalid_grant' })
  }
  used7.add(body.refresh_token)
  return makeTokenResponse(200, { access_token: 'access-R-serialized', refresh_token: body.refresh_token, expires_in: 3600, sub: 'u-recover', name: 'Tester' })
}
const tokenUrl = `https://xingce-workbench-ai.app.workbuddy.host/.cloud/auth/v1/token`
const realFetch = globalThis.window.fetch
globalThis.window.fetch = async (url, init) => {
  if (String(url) === tokenUrl) return onSharedToken7(JSON.parse(String(init.body)))
  return realFetch(url, init)
}
const { restoreSessionFromBackup: rb } = await import('../node_modules/.cache/sync-cloud-mock.mjs')
const [h1, h2] = await Promise.all([rb(), rb()])
globalThis.window.fetch = realFetch
ok(tokenAttempts7 === 1 && invalidGrants7 === 0, `同页并发续期须串行（token 请求 ${tokenAttempts7} 次，invalid_grant ${invalidGrants7} 次）`)
ok(h1?.user?.id === 'u-recover' && h2?.user?.id === 'u-recover', '同页并发续期后两路均应恢复有效会话，不得被判过期')

// ⑦ 服务端 token 响应缺失 expires_in 时，落盘会话不得呈现「登录即过期」
// SDK parseSession 对缺失 expires_in 默认按 0 秒落盘 → expiresAt=落盘时刻 → 每次请求都触发
// /v1/token 轮换，并发请求必有一方 invalid_grant → abandon 清会话 → 误报刚登录就过期。
// 落盘出口须统一修正为默认 TTL。
ls.delete(KEY)
ls.set('xingce-cloud-session-backup-v1', JSON.stringify({ accessToken: 'expired', refreshToken: 'R-no-ttl', expiresAt: Date.now() - 1000, user: { id: 'u-recover', name: 'Tester' } }))
globalThis.window.fetch = async (url, init) => {
  if (String(url) === tokenUrl) {
    // 真实场景：服务端响应不携带 expires_in（SDK 会落盘成 0 秒有效期）
    return makeTokenResponse(200, { access_token: 'access-R-no-ttl', refresh_token: 'R-no-ttl', sub: 'u-recover', name: 'Tester' })
  }
  return realFetch(url, init)
}
const healed7 = await rb()
globalThis.window.fetch = realFetch
const storedRaw7 = JSON.parse(String(ls.get(KEY)))
ok(healed7?.user?.id === 'u-recover', '缺失 expires_in 的续期响应须能恢复会话')
ok(storedRaw7.expiresAt > Date.now() + 5 * 60 * 1000, `落盘会话须修正为有效 TTL（expiresAt 剩余 ${Math.round((storedRaw7.expiresAt - Date.now()) / 1000)}s），不得一落盘即过期`)
ok(storedRaw7.expiresAt === healed7.expiresAt, '恢复返回值与落盘会话须一致，避免上层持有过期句柄')

console.log(`cloud-session-recovery: ${n}/${n} 断言通过`)
