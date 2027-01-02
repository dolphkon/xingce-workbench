// 「清除本地数据并同步云端最新数据」回归：
// ① 重置标记读写/容错与清理范围（仅 xingce-* 与 workbuddy-cloud.*，标记与其它站点键不动）
// ② clearProjectLocalData 真实清理 localStorage/sessionStorage，保留重置标记与无关键
// ③ pullCloudOverwrite 覆盖式恢复：不推送本地、先拉取成功再硬清并覆盖、失败不半清、可重试
// ④ 重置期间常规同步/推送被抑制，避免把本地旧数据写回云端
// ⑤ 源码约束：设置入口、确认说明范围、门禁流程与重试/登录/进入应用
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

let n = 0
const ok = (cond, msg) => { assert.ok(cond, msg); n += 1 }

// ---------- 浏览器桩 ----------
const makeStorage = () => {
  const map = new Map()
  return {
    map,
    get length() { return map.size },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: (k) => { map.delete(k) },
    clear: () => map.clear(),
  }
}
const local = makeStorage()
const session = makeStorage()
const SESSION_KEY = 'workbuddy-cloud.session.wbpk_6G3nteaUKurmlxHnjcgVk3_BV5PE2vtrQdfg0w8QGMoc8pGU0tkMwCX'
local.setItem('xingce-pending-push-v1', JSON.stringify([{ store: 'docs', id: 'old-pending', payload: { id: 'old-pending' }, updatedAt: 1, deleted: false }]))
local.setItem(SESSION_KEY, JSON.stringify({
  accessToken: 'access-1', refreshToken: 'handle-1', expiresAt: Date.now() + 3600_000,
  user: { id: 'u-reset', name: 'Tester' },
}))

globalThis.window = {
  localStorage: local,
  sessionStorage: session,
  location: { host: 'xingce-workbench-ai.app.workbuddy.host', href: 'https://xingce-workbench-ai.app.workbuddy.host/?sharecode=QEQEGZR6PN' },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
  setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 20)),
  clearTimeout: (id) => clearTimeout(id),
}
globalThis.localStorage = local
globalThis.sessionStorage = session
globalThis.history = { replaceState: () => {} }
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true })

const markerMod = await import('../node_modules/.cache/reset-marker.mjs')
const {
  RESET_MARKER_KEY, readResetMarker, writeResetMarker, clearResetMarker, hasResetMarker,
  shouldRemoveLocalKey, shouldRemoveSessionKey,
} = markerMod

// ---------- ① 标记读写与清理范围判定 ----------
ok(RESET_MARKER_KEY === 'xingce-cloud-reset-v1', '重置标记键名稳定')
ok(readResetMarker() === null && !hasResetMarker(), '初始无重置标记')
writeResetMarker({ phase: 'clearing', startedAt: 100, updatedAt: 200 })
ok(hasResetMarker() && readResetMarker().phase === 'clearing', '标记可写入并读取')
writeResetMarker({ phase: 'error', stage: 'pull', error: '网络超时', startedAt: 100, updatedAt: 300 })
const errMark = readResetMarker()
ok(errMark.phase === 'error' && errMark.stage === 'pull' && errMark.error === '网络超时', '错误态与阶段可持久化，刷新后可续跑')
local.setItem(RESET_MARKER_KEY, '{bad json')
ok(readResetMarker() === null, '损坏标记安全降级为无标记')
local.setItem(RESET_MARKER_KEY, JSON.stringify({ phase: 'unknown-phase' }))
ok(readResetMarker() === null, '非法阶段安全忽略')
clearResetMarker()
ok(!hasResetMarker(), '标记可清除')

ok(shouldRemoveLocalKey('xingce-cache-v1-docs'), '本地缓存键应清理')
ok(shouldRemoveLocalKey('xingce-theme'), '界面偏好键应清理')
ok(shouldRemoveLocalKey('xingce-pending-push-v1'), '待推送队列键应清理')
ok(shouldRemoveLocalKey(SESSION_KEY), '云 SDK 会话键应清理（要求重新登录）')
ok(shouldRemoveLocalKey('workbuddy-cloud.pkce-done.workbuddy.x'), 'SDK 其它 workbuddy-cloud 键应清理')
ok(!shouldRemoveLocalKey(RESET_MARKER_KEY), '重置标记本身不得被清理（跨刷新/跳转续跑）')
ok(!shouldRemoveLocalKey('other-site-pref'), '其它站点/应用键不得清理')
ok(!shouldRemoveLocalKey('xingce'), '非本项目前缀（无连字符）不得误删')
ok(!shouldRemoveLocalKey('my-xingce-cache'), '仅开头匹配本项目前缀')
ok(shouldRemoveSessionKey('xingce-paper-session-v1') && shouldRemoveSessionKey('workbuddy-cloud.pkce.workbuddy.x'), 'sessionStorage 仅清本项目与 SDK 临时键')
ok(!shouldRemoveSessionKey('unrelated-session-key'), 'sessionStorage 无关键不得清理')

// ---------- ② clearProjectLocalData 清理范围 ----------
const localReset = await import('../node_modules/.cache/local-reset.mjs')
const { clearProjectLocalData } = localReset
writeResetMarker({ phase: 'clearing', startedAt: 1, updatedAt: 2 })
local.setItem('xingce-cache-v1-docs', JSON.stringify([{ id: 'd1' }]))
local.setItem('xingce-deleted-v1-docs', JSON.stringify(['d0']))
local.setItem('xingce-theme', 'dark')
local.setItem('other-site-pref', 'keep-me')
local.setItem('xingce', 'no-dash')
session.setItem('xingce-paper-session-v1', '{}')
session.setItem('workbuddy-cloud.pkce.workbuddy.x', 'pkce')
session.setItem('unrelated-session-key', 'keep')
const cleared = await clearProjectLocalData()
ok(cleared.localKeys >= 4, '应清理 localStorage 中的项目键与会话键')
ok(!local.getItem('xingce-cache-v1-docs') && !local.getItem('xingce-deleted-v1-docs') && !local.getItem('xingce-theme'), '项目缓存/墓碑/偏好已清除')
ok(!local.getItem(SESSION_KEY) && !local.getItem('xingce-pending-push-v1'), '登录会话与待推送队列已清除')
ok(local.getItem('other-site-pref') === 'keep-me' && local.getItem('xingce') === 'no-dash', '无关键不得被清除')
ok(local.getItem(RESET_MARKER_KEY) !== null && hasResetMarker(), '重置标记必须保留')
ok(!session.getItem('xingce-paper-session-v1') && !session.getItem('workbuddy-cloud.pkce.workbuddy.x'), 'sessionStorage 项目键与 PKCE 临时键已清除')
ok(session.getItem('unrelated-session-key') === 'keep', 'sessionStorage 无关键保留')
ok(cleared.databases.length === 0 || Array.isArray(cleared.databases), 'node 无 indexedDB 时安全返回')

// ---------- ③ 覆盖式恢复运行时 ----------
// 重新准备一份本地旧数据 + 会话，模拟清库前的残留与登录态
clearResetMarker()
local.clear()
session.clear()
const oldPending = [{ store: 'docs', id: 'old-pending', payload: { id: 'old-pending' }, updatedAt: 1, deleted: false }]
local.setItem('xingce-pending-push-v1', JSON.stringify(oldPending))
local.setItem(SESSION_KEY, JSON.stringify({
  accessToken: 'access-1', refreshToken: 'handle-1', expiresAt: Date.now() + 3600_000,
  user: { id: 'u-reset', name: 'Tester' },
}))

// sync 模块在 bundle 内已经加载（restorePending 已把 old-pending 读入内存）
const validSession = { user: { id: 'u-reset', name: 'Tester' }, expiresAt: Date.now() + 3600_000, refreshToken: 'handle-1' }
let cloudCalls = { mainSelect: 0, upserts: [] }
let currentRows = []
let currentLoadError = null
globalThis.__FAKE_CLOUD__ = {
  auth: {
    getSession: async () => ({ data: validSession, error: null }),
    refreshSession: async () => ({ data: validSession, error: null }),
  },
  database: {
    from: () => ({
      select: () => {
        const chain = {
          order: () => chain,
          range: (from, to) => {
            cloudCalls.mainSelect += 1
            return Promise.resolve(currentLoadError ? { data: null, error: currentLoadError } : { data: currentRows.slice(from, to + 1), error: null })
          },
        }
        return chain
      },
      upsert: async (chunk) => { cloudCalls.upserts.push(chunk); return { error: null } },
    }),
  },
}
const syncMod = await import('../node_modules/.cache/local-reset-sync.mjs')
const { pullCloudOverwrite } = syncMod

const seedOldLocal = () => {
  local.setItem('xingce-cache-v1-docs', JSON.stringify([{ id: 'd-old', title: '旧文档', updatedAt: 1 }]))
  local.setItem('xingce-deleted-v1-mistakes', JSON.stringify(['m-old-del']))
  local.setItem('xingce-plans-v1', JSON.stringify([{ id: 'p-old', date: '2020-01-01', updatedAt: 1 }]))
  local.setItem('xingce-pending-push-v1', JSON.stringify(oldPending))
}
const cloudRows = [
  { store: 'docs', item_id: 'd-cloud', payload: { id: 'd-cloud', title: '云端最新文档', updatedAt: 200 }, updated_at: 200, deleted: false },
  { store: 'docs', item_id: 'd-old', payload: {}, updated_at: 300, deleted: true },
  { store: 'plans', item_id: 'p-cloud', payload: { id: 'p-cloud', date: '2027-01-02', updatedAt: 200 }, updated_at: 200, deleted: false },
]

// ③-1 拉取失败：不触碰本地、不半清
seedOldLocal()
currentRows = []
currentLoadError = { message: '网络异常' }
const failedPull = await pullCloudOverwrite()
ok(failedPull.ok === false, '云端拉取失败须返回失败')
ok(/网络异常/.test(failedPull.message), '失败原因须透出给用户')
ok(String(local.getItem('xingce-cache-v1-docs')).includes('d-old'), '拉取失败时不得先清空本地（不进入半同步）')
ok(cloudCalls.upserts.length === 0, '覆盖恢复过程不得推送任何数据到云端')

// ③-2 重试成功：硬清本地后按云端覆盖，不推送
currentLoadError = null
currentRows = cloudRows
cloudCalls = { mainSelect: 0, upserts: [] }
const pulledOk = await pullCloudOverwrite()
ok(pulledOk.ok === true, '重试后应成功从云端恢复')
ok(pulledOk.pulled === 2 && pulledOk.removed === 1, '恢复条数=2 写入 + 1 云端删除')
const docsCache = JSON.parse(local.getItem('xingce-cache-v1-docs') || '[]')
ok(docsCache.some((d) => d.id === 'd-cloud') && !docsCache.some((d) => d.id === 'd-old'), '本地文档缓存应被云端数据整体覆盖')
const plansCache = JSON.parse(local.getItem('xingce-plans-v1') || '[]')
ok(plansCache.some((p) => p.id === 'p-cloud') && !plansCache.some((p) => p.id === 'p-old'), '学习计划本地缓存应被云端数据整体覆盖')
const tombstones = JSON.parse(local.getItem('xingce-deleted-v1-docs') || '[]')
ok(tombstones.includes('d-old'), '云端墓碑应落为本地删除标记')
ok(local.getItem('xingce-pending-push-v1') === null, '待推送队列应被清空')
ok(cloudCalls.upserts.length === 0, '覆盖恢复后仍不得产生任何上传')
ok(cloudCalls.mainSelect === 1, '每次恢复只完整拉取一次云端数据')

// ---------- ④ 重置期间常规同步/推送被抑制 ----------
writeResetMarker({ phase: 'awaiting-login', startedAt: 1, updatedAt: 2 })
const { getPendingCount, queuePush, syncNow } = syncMod
queuePush('docs', 'x-after-reset', { id: 'x-after-reset' }, 10)
ok(getPendingCount() === 0, '重置流程期间本地写入不得进入待推送队列')
const blockedSync = await syncNow()
ok(blockedSync.ok === false && /重置/.test(blockedSync.message), '重置流程期间常规双向同步须被阻止')
ok(cloudCalls.upserts.length === 0, '被阻止的同步不得上传任何数据')
clearResetMarker()

// ---------- ⑤ 源码约束 ----------
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const dm = src('src/components/DataManagement.tsx')
const gate = src('src/components/CloudResetGate.tsx')
const main = src('src/main.tsx')
const sync = src('src/lib/sync.ts')
const authSrc = src('src/lib/auth.tsx')
const resetSrc = src('src/lib/localReset.ts')

ok(dm.includes('清除本地缓存并同步云端') && dm.includes('startLocalReset()'), '设置-数据管理须提供入口并触发重置流程')
ok(dm.includes('不影响其他网站') && dm.includes('也不会删除云端数据'), '确认弹窗须明确清理范围仅限本项目、不影响其他站点、不删云端')
ok(dm.includes('重新微信登录') && dm.includes('自动从云端拉取最新数据并覆盖本地'), '确认弹窗须说明重新登录与自动覆盖恢复')
ok(dm.includes('尚未同步到云端的本地改动会随清除丢失') && dm.includes('导出备份'), '须提示未同步改动丢失风险并建议先导出备份')
ok(dm.includes('disabled={!available}'), '不支持云同步的域名须禁用入口避免清空后无法恢复')
ok(main.includes('hasResetMarker() ? <CloudResetGate /> : <App />'), '重置流程期间须由门禁页接管而不渲染主应用')
const resetMarkerSrc = src('src/lib/resetMarker.ts')
ok(resetSrc.includes('shouldRemoveLocalKey') && resetMarkerSrc.includes("key.startsWith('xingce-')") && resetMarkerSrc.includes("key.startsWith('workbuddy-cloud.')"), '清理范围须按本项目前缀限定')
ok(resetSrc.includes('deleteProjectDatabases') && resetSrc.includes('deleteProjectCaches'), '须清理项目 IndexedDB 与 Cache Storage')
ok(resetSrc.includes('window.location.reload()'), '重置须刷新页面释放旧内存态与连接')
ok(resetSrc.includes("phase: 'clearing'") && resetSrc.includes("phase: 'awaiting-login'") && resetSrc.includes("phase: 'syncing'") && resetSrc.includes("phase: 'done'"), '流程阶段须完整持久化')
ok(resetSrc.includes("stage: 'clear'") && resetSrc.includes("failMarker(startedAt, 'pull'") && resetSrc.includes("failMarker(startedAt, 'login'"), '失败阶段须可区分以便重试')
ok(resetSrc.includes('withResetFlowLock') && resetSrc.includes('locks.request'), '重置流程须跨标签页加锁串行')
ok(sync.includes('export async function pullCloudOverwrite') && sync.includes('await resetLocalStores()') && sync.includes('resetLocalPlans()') && sync.includes('clearPendingQueue()'), '覆盖恢复须先拉取再硬清本地与队列')
ok(sync.includes('if (hasResetMarker()) return') && sync.includes('正在重置本地数据'), '重置期间 syncNow/queuePush/flush 须被抑制')
ok(authSrc.includes('if (hasResetMarker()) return') && authSrc.includes('RESET_MARKER_KEY') && authSrc.includes('window.location.reload()'), 'auth 须在重置期间跳过自动同步并通知其他标签页刷新')
ok(gate.includes('正在清除本浏览器中行测工作台的本地数据') && gate.includes('正在从云端拉取最新数据并覆盖本地'), '门禁页须提供清晰状态反馈')
ok(gate.includes('cloud-reset-login') && gate.includes('微信登录并继续'), '清除后须引导重新微信登录')
ok(gate.includes('cloud-reset-retry') && gate.includes('重试') && gate.includes('重新微信登录'), '失败须提供重试与重新登录')
ok(gate.includes('cloud-reset-enter') && gate.includes('进入应用') && gate.includes('hasOAuthCallback'), 'OAuth 回跳须自动恢复，完成后由用户进入应用')
ok(gate.includes('data-phase') && gate.includes('data-state'), '门禁状态须可在 DOM 上观测（便于状态反馈与测试）')

console.log(`✓ 本地数据重置与云端覆盖恢复回归全部通过（${n} 项断言）`)
