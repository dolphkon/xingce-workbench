import {
  CLOUD_AVAILABLE, getCloud, restoreSessionFromBackup, SESSION_BACKUP_KEY, SESSION_STORAGE_KEY,
  type SyncUser,
} from './cloud'
import { addSyncHook, pauseSync, resumeSync } from './syncHook'
import {
  applyLocal, buildSnapshot, collectLocal, emitSyncApplied, mergeStores,
  STORES, type ApplyEntry, type LocalEntry,
} from './snapshot'
import { resetLocalStores, type StoreName } from './db'
import { resetLocalPlans } from './plans'
import { hasResetMarker } from './resetMarker'
import type { BackupData } from '../types'
import { hasRealImage, reconcileImageSync } from './syncSource'

/** 注册写入钩子：任何本地增改删都会排队推送到云端 */
addSyncHook((store, id, payload, updatedAt) => queuePush(store, id, payload, updatedAt))

export { SYNC_EVENT, emitSyncApplied } from './snapshot'
export { LOCAL_CHANGE_EVENT } from './syncHook'

interface CloudRow {
  store: StoreName
  item_id: string
  payload: Record<string, unknown>
  updated_at: number
  deleted: boolean
}

/**
 * upsert 的冲突目标必须与云端唯一约束 UNIQUE(owner_id, store, item_id) 完全一致。
 * 不传 onConflict 时 PostgREST 按主键 id 冲突，而前端 payload 不含自增 id →
 * 每次都退化成 INSERT → 重复推送同一条即触发 23505 duplicate key（跨设备同步必现）。
 * owner_id 由服务端用 auth.uid() 填充，前端不传。
 */
const UPSERT_ON_CONFLICT = 'owner_id,store,item_id'

/** 待推送队列变化事件，供顶部同步入口实时展示「待同步 N 项」 */
export const PENDING_CHANGE_EVENT = 'xingce-pending-change'

type PushCandidate = { store: string; item_id: string; payload: Record<string, unknown>; updatedAt: number; deleted: boolean }
type RemoteStamp = { store: StoreName; item_id: string; updated_at: number; deleted?: boolean; payload?: Record<string, unknown> }
const pushKey = (store: string, itemId: string) => `${store}\u0000${itemId}`

/**
 * 推送前复核云端当前时间戳与并发写入：
 * 1. 只推 `updatedAt > 云端 updated_at` 的条目，杜绝把旧快照盲 upsert 覆盖远端新版；
 * 2. 返回推送前刚被其它设备更新的冲突项，调用方把云端新版落地本机，当轮即收敛。
 * 查询失败直接抛错（保留本地队列），绝不退化为「不检查直接覆盖」。
 */
async function filterStalePushes(cloud: CloudForSync, items: PushCandidate[]): Promise<{
  fresh: PushCandidate[]
  conflicts: RemoteStamp[]
}> {
  if (items.length === 0) return { fresh: [], conflicts: [] }
  const ids = Array.from(new Set(items.map((i) => i.item_id)))
  const rows: RemoteStamp[] = []
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80)
    const res = await cloud.database.from('workbench_items')
      .select('store,item_id,updated_at,deleted')
      .in('item_id', chunk)
    if (res.error) throw res.error
    rows.push(...((res.data ?? []) as RemoteStamp[]))
  }
  const remoteTs = new Map<string, number>()
  const remoteRows = new Map<string, RemoteStamp>()
  rows.forEach((row) => {
    const key = pushKey(row.store, row.item_id)
    remoteTs.set(key, Number(row.updated_at ?? 0))
    remoteRows.set(key, row)
  })
  const fresh: PushCandidate[] = []
  const conflicts = new Set<RemoteStamp>()
  items.forEach((item) => {
    const key = pushKey(item.store, item.item_id)
    const ts = remoteTs.get(key)
    if (ts !== undefined && item.updatedAt <= ts) {
      const row = remoteRows.get(key)
      if (row) conflicts.add(row)
    } else {
      fresh.push(item)
    }
  })
  return { fresh, conflicts: Array.from(conflicts) }
}

/** 把推送前发现的远端较新版落盘到本机，保证并发编辑当轮即收敛 */
async function pullConflictRows(cloud: CloudForSync, rows: RemoteStamp[]): Promise<number> {
  const conflictIds = Array.from(new Set(rows.filter((r) => STORES.includes(r.store) && r.item_id).map((r) => r.item_id)))
  if (conflictIds.length === 0) return 0
  const fullRows: RemoteStamp[] = []
  for (let i = 0; i < conflictIds.length; i += 80) {
    const res = await cloud.database.from('workbench_items')
      .select('store,item_id,payload,updated_at,deleted')
      .in('item_id', conflictIds.slice(i, i + 80))
    if (res.error) throw res.error
    fullRows.push(...((res.data ?? []) as RemoteStamp[]))
  }
  const applies = fullRows
    .filter((row) => STORES.includes(row.store) && row.item_id)
    .map((row) => ({
      store: row.store,
      item: row.deleted || Object.keys(row.payload ?? {}).length === 0 ? null : (row.payload as Record<string, unknown>),
      deleteId: row.deleted || Object.keys(row.payload ?? {}).length === 0 ? row.item_id : null,
    }))
  if (applies.length === 0) return 0
  pauseSync()
  try {
    await applyLocal(applies)
  } finally {
    resumeSync()
  }
  emitSyncApplied()
  return applies.length
}

/** 同步结果：区分「真实失败」与「会话暂未就绪/离线」，供 UI 决定是否显示红色失败态 */
export type SyncIssueCode = 'NO_SESSION' | 'SESSION_WAITING' | 'OFFLINE'
export type SyncResult = {
  ok: boolean
  message: string
  pushed: number
  pulled: number
  code?: SyncIssueCode
}

const SESSION_REFRESH_TIMEOUT_MS = 3500
/** 单次会话获取的总预算：必须明显小于 auth.tsx 的 20s 同步看门狗，避免叠加超时 */
const ACQUIRE_SESSION_BUDGET_MS = 9000
type SyncSession = { user: { id: string; name?: string } }
type CloudForSync = NonNullable<Awaited<ReturnType<typeof getCloud>>>
type SessionResult = Awaited<ReturnType<CloudForSync['auth']['getSession']>>
type RefreshResult = Awaited<ReturnType<CloudForSync['auth']['refreshSession']>>

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => { window.setTimeout(resolve, ms) })
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([promise, new Promise<T>((resolve) => { window.setTimeout(() => resolve(fallback), ms) })])
}

function readRefreshHandle(key: string): string | null {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { refreshToken?: unknown }
    return typeof parsed?.refreshToken === 'string' && parsed.refreshToken ? parsed.refreshToken : null
  } catch {
    return null
  }
}

/** 本地是否仍保存着可续期的 refresh 句柄（主会话键或 SDK abandon 前的备份键） */
export function hasStoredRefreshHandle(): boolean {
  return Boolean(readRefreshHandle(SESSION_STORAGE_KEY) || readRefreshHandle(SESSION_BACKUP_KEY))
}

export { restoreSessionFromBackup }

/** 同一 refresh 句柄下短时复用已取得的会话，避免一轮同步链路反复触发 SDK 续期轮换 */
const ACQUIRED_SESSION_TTL_MS = 10_000

function readStoredRefreshToken(): string | null {
  return readRefreshHandle(SESSION_STORAGE_KEY) || readRefreshHandle(SESSION_BACKUP_KEY)
}

/**
 * 跨标签页安全的会话读取。跨页互斥已在 cloud.ts 下沉到 SDK client 全体会话入口
 * （含 database 请求隐式续期所走的 getAccessToken），这里保留统一语义出口。
 */
export async function getSessionGuarded(cloud: CloudForSync): Promise<SessionResult> {
  return cloud.auth.getSession()
}

/**
 * 跨标签页安全的强制续期：先复核是否已被其它页轮换并落盘新会话，避免重复请求 /v1/token。
 */
export async function refreshSessionGuarded(cloud: CloudForSync): Promise<RefreshResult> {
  const fallback: RefreshResult = { data: null, error: { kind: 'network', message: '会话续期超时', status: 0 } }
  const latest = await withTimeout(cloud.auth.getSession(), SESSION_REFRESH_TIMEOUT_MS, {
    data: null, error: { kind: 'network', message: '会话读取超时', status: 0 },
  } as SessionResult)
  if (latest.data?.user?.id) return { data: latest.data, error: null } as RefreshResult
  return withTimeout(cloud.auth.refreshSession(), SESSION_REFRESH_TIMEOUT_MS, fallback)
}

/**
 * OAuth 回调兑换（在 cloud.ts 已纳入同一把跨页锁）。
 * 回调刚落盘新会话时若另一页正用旧句柄续期，互斥可避免 invalid_grant 清空刚写好的新会话。
 */
export async function handleWechatCallbackGuarded(
  cloud: CloudForSync,
): Promise<Awaited<ReturnType<CloudForSync['auth']['handleWechatWebCallback']>>> {
  return cloud.auth.handleWechatWebCallback()
}

/**
 * 拿可用会话。云 SDK 在 access token 临期时会自动续期；续期若遇网络抖动会进入
 * 60s 冷却，期间 getSession() 直接返回 null（但本地 refresh token 仍有效）。
 * 旧逻辑把这种「冷却中的有效会话」判成失败，用户点击同步就看到红色报错。
 * 这里先等内部续期落地，再强制刷新一次绕过冷却，真正恢复会话后再同步。
 *
 * 关键区分：只有「本地 refresh 句柄已不存在」才判 transient=false（确实未登录 /
 * 凭据被拒），其余一律 transient=true，让 UI 退避重试而不是误导用户重新扫码。
 * 总耗时受 ACQUIRE_SESSION_BUDGET_MS 约束，防止多段超时叠加撑爆同步看门狗。
 */
let sessionGate: Promise<{ session: SyncSession | null; transient: boolean }> | null = null
let acquiredCache: { handle: string; session: SyncSession; at: number } | null = null
export async function acquireSession(cloud: CloudForSync): Promise<{ session: SyncSession | null; transient: boolean }> {
  if (sessionGate) return sessionGate
  sessionGate = (async () => {
    const handleNow = readStoredRefreshToken()
    if (handleNow && acquiredCache && acquiredCache.handle === handleNow && Date.now() - acquiredCache.at < ACQUIRED_SESSION_TTL_MS) {
      return { session: acquiredCache.session, transient: false }
    }
    const remember = (session: SyncSession | null) => {
      const handle = readStoredRefreshToken()
      acquiredCache = session && handle ? { handle, session, at: Date.now() } : null
    }
    const deadline = Date.now() + ACQUIRE_SESSION_BUDGET_MS
    const budget = () => Math.max(250, Math.min(SESSION_REFRESH_TIMEOUT_MS, deadline - Date.now()))
    const sessionTimeout: SessionResult = { data: null, error: { kind: 'network', message: '会话读取超时', status: 0 } }
    const first = await withTimeout(getSessionGuarded(cloud), budget(), sessionTimeout)
    if (first.data?.user?.id) {
      remember(first.data as SyncSession)
      return { session: first.data as SyncSession, transient: false }
    }

    // 给 SDK 内部 inflight 刷新/跨标签页会话落盘一点时间，避免 OAuth 回调竞态读到空值
    await delay(120)
    const second = await withTimeout(getSessionGuarded(cloud), budget(), sessionTimeout)
    if (second.data?.user?.id) {
      remember(second.data as SyncSession)
      return { session: second.data as SyncSession, transient: false }
    }

    // 强制续期一次（ignoreCooldown）：这是修复「点击同步显示会话尚未就绪」的关键
    const fallback: RefreshResult = {
      data: null,
      error: { kind: 'network', message: '会话续期超时', status: 0 },
    }
    const refreshed = await withTimeout(refreshSessionGuarded(cloud), budget(), fallback)
    if (refreshed.data?.user?.id) {
      remember(refreshed.data as SyncSession)
      return { session: refreshed.data as SyncSession, transient: false }
    }

    // SDK 的 forceRefresh() 在「冷却中 / 网络抖动 / inflight 竞态」下会静默返回 null，
    // 经 refreshSession() 包装成 { data: null, error: null }（不是 error！）。
    // 旧代码用 Boolean(refreshed.error) 判定 transient → 得到 false → 被当成「请先登录」，
    // 用户明明已登录却看到会话错误。这里再给 SDK 一点时间并复核一次会话落盘，
    // 之后按「本地是否仍有 refresh 句柄」区分暂时不可用与确实未登录。
    await delay(150)
    const third = await withTimeout(getSessionGuarded(cloud), budget(), sessionTimeout)
    if (third.data?.user?.id) {
      remember(third.data as SyncSession)
      return { session: third.data as SyncSession, transient: false }
    }
    // 最后一次兜底：SDK abandon() 清掉主键后，尝试用备份句柄直接续期恢复，
    // 避免把「跨页误清 / 并发轮换失败」误判为「云登录已过期」。
    const healed = await withTimeout(restoreSessionFromBackup(), budget(), null)
    if (healed?.user?.id) {
      const after = await withTimeout(getSessionGuarded(cloud), budget(), sessionTimeout)
      const session = after.data?.user?.id
        ? (after.data as SyncSession)
        : ({ user: { id: healed.user.id, name: healed.user.name } } as SyncSession)
      remember(session)
      return { session, transient: false }
    }
    return { session: null, transient: true }
  })().finally(() => { sessionGate = null })
  return sessionGate
}

/** 同步过程中 access token 过期 / 凭据被拒：需要续期后完整重试，而不是直接报同步失败 */
export function isSessionRejected(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as Record<string, unknown>
  if (e.kind === 'unauthenticated' || e.status === 401 || e.code === '401') return true
  return /unauth|invalid[ _-]?token|jwt|expired|凭据|登录已过期/i.test(String(e.message ?? ''))
}

/**
 * 统一提取云同步错误文案。
 * 云 SDK 抛的是归一化 CloudError / PostgREST 错误（普通对象，非 Error 实例），
 * 旧代码 `err instanceof Error ? err.message : '同步失败，请稍后重试'` 会把真实原因
 * （如 RLS 拒绝、超时、字段冲突）全部吞掉，用户只看到无意义的兜底文案、无法自助排查。
 * 这里按 Error → CloudError(message,kind,code) → PostgrestError(message,hint) → 字符串
 * 逐层提取，并在控制台打印完整 cause 供深度排查。
 */
export function describeSyncError(err: unknown): string {
  if (err == null) return '同步失败（无错误信息）'
  if (typeof err === 'string') return err
  if (err instanceof Error && err.message) return err.message
  if (typeof err === 'object') {
    const e = err as Record<string, unknown>
    const message = typeof e.message === 'string' && e.message ? e.message : ''
    const hint = typeof e.hint === 'string' && e.hint ? e.hint : ''
    const code = typeof e.code === 'string' && e.code ? e.code : ''
    const kind = typeof e.kind === 'string' && e.kind ? e.kind : ''
    const detail = message || (typeof e.error_description === 'string' ? e.error_description : '')
    if (detail) return [detail, hint, code && `错误码 ${code}`, kind && `类型 ${kind}`].filter(Boolean).join(' · ')
    // 有 cause 但无 message：递归提取，最多一层避免环
    if ('cause' in e && e.cause && e.cause !== err) return describeSyncError(e.cause)
  }
  try { return `同步失败：${JSON.stringify(err)}` } catch { return '同步失败，请稍后重试' }
}

function currentUser(session: { user: { id: string; name?: string } } | null | undefined): SyncUser | null {
  if (!session?.user?.id) return null
  return { id: session.user.id, name: session.user.name || '用户' }
}

/**
 * OAuth 回调全局只消费一次。
 * React StrictMode 会双挂载 effect → restoreAuth 被并发调用两次；若各自调用
 * handleWechatWebCallback，第二次会因 code 已被消费拿到 invalid_grant，甚至把
 * 第一次刚写入的 session 冲掉，表现为「刚扫码成功就显示未登录/已过期」。
 * 用模块级 in-flight 去重：两次调用共享同一个 Promise，只走一次回调消费。
 */
let oauthRestoreInFlight: Promise<SyncUser | null> | null = null

/** 启动页处理微信 OAuth 回调；普通访问时仅恢复会话。必须在任何渲染前调用。 */
export async function restoreAuth(): Promise<SyncUser | null> {
  const url = new URL(window.location.href)
  const hasCallback = url.searchParams.has('code') || url.searchParams.has('error')
  if (!CLOUD_AVAILABLE) return null
  const cloudPromise = getCloud()
  if (!cloudPromise) return null

  if (!hasCallback) {
    const cloud = await cloudPromise
    const result = await withTimeout(getSessionGuarded(cloud), SESSION_REFRESH_TIMEOUT_MS, {
      data: null,
      error: { kind: 'network', message: '会话读取超时', status: 0 },
    } as SessionResult)
    if (result.data?.user?.id) return currentUser(result.data)
    // 启动/休眠恢复时如果 access token 已过续期窗口，SDK 的 getSession() 可能因
    // 网络抖动或 60s 冷却返回空会话，但本地 refresh 句柄仍有效。这里主动强制续期
    // 并做一次短延时复核，避免把「可恢复会话」误判成未登录而要求用户重新扫码。
    if (hasStoredRefreshHandle()) {
      // 主键已被 SDK abandon() 清空但备份句柄仍在时，优先直接续期恢复，
      // 避免启动瞬间先闪一下「云登录已过期」。
      const healed = await withTimeout(restoreSessionFromBackup(), SESSION_REFRESH_TIMEOUT_MS, null)
      if (healed?.user?.id) {
        const after = await withTimeout(getSessionGuarded(cloud), SESSION_REFRESH_TIMEOUT_MS, {
          data: null,
          error: { kind: 'network', message: '会话读取超时', status: 0 },
        } as SessionResult)
        if (after.data?.user?.id) return currentUser(after.data)
        return { id: healed.user.id, name: healed.user.name || '用户' }
      }
      const refresh: RefreshResult = {
        data: null,
        error: { kind: 'network', message: '会话续期超时', status: 0 },
      }
      // forceRefresh 绕过 SDK 60s 冷却；一次网络抖动失败后隔 200ms 再强制续一次，
      // 覆盖启动瞬间连续抖动的场景，成功即恢复登录态。
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (attempt > 0) await delay(200)
        const forced = await withTimeout(refreshSessionGuarded(cloud), SESSION_REFRESH_TIMEOUT_MS, refresh)
        if (forced.data?.user?.id) return currentUser(forced.data)
        const retry = await withTimeout(getSessionGuarded(cloud), SESSION_REFRESH_TIMEOUT_MS, {
          data: null,
          error: { kind: 'network', message: '会话读取超时', status: 0 },
        } as SessionResult)
        if (retry.data?.user?.id) return currentUser(retry.data)
      }
    }
    return null
  }

  // in-flight 必须在任何 await 之前设置：StrictMode 双挂载 / 并发恢复若各自
  // await getCloud() 后才检查，会重复消费一次性 OAuth code，导致刚登录即失效。
  if (!oauthRestoreInFlight) {
    oauthRestoreInFlight = (async () => {
      const cloud = await cloudPromise
      const provider = url.searchParams.get('provider')
      let session: Awaited<ReturnType<typeof cloud.auth.handleWechatWebCallback>>['data'] = null
      let callbackError = false
      if (provider === 'wechat' || !provider) {
        const result = await handleWechatCallbackGuarded(cloud)
        session = result.data
        callbackError = Boolean(result.error)
      }
      // 无论成功失败都清掉 URL 参数，避免刷新/重复挂载时重放已消费的 code
      for (const key of ['code', 'state', 'provider']) url.searchParams.delete(key)
      history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
      if (session && !callbackError) return currentUser(session)
      // 回调失败或竞态未返回 session：复核真实会话，避免"扫码成功却显示未登录/已过期"。
      const retry = await getSessionGuarded(cloud)
      return currentUser(retry.data)
    })().finally(() => { oauthRestoreInFlight = null })
  }
  return oauthRestoreInFlight
}

/** 发起微信扫码登录：同标签页跳转，回调落在站点根路径 */
export async function signInWithWechat(): Promise<string | null> {
  // OAuth 回调必须落在站点根：hash 路由会让 code/state 参数落进片段而读不到，
  // 因此这里只保留业务 query（如 sharecode），去掉 path 子级与 hash。
  const cloudPromise = getCloud()
  if (!cloudPromise) return '当前域名不支持云登录'
  const cloud = await cloudPromise
  const back = new URL(window.location.origin + '/')
  const current = new URL(window.location.href)
  current.searchParams.forEach((value, key) => {
    if (!['code', 'state', 'provider'].includes(key)) back.searchParams.set(key, value)
  })
  const { data, error } = await cloud.auth.signInWithOAuth({
    provider: 'wechat',
    redirectTo: back.toString(),
  })
  if (error) return error.message
  if (!data?.url) return '登录跳转失败，请重试'
  window.location.assign(data.url)
  return null
}

export async function signOut(): Promise<void> {
  const cloudPromise = getCloud()
  if (!cloudPromise) return
  const cloud = await cloudPromise
  await cloud.auth.signOut()
}

/**
 * 双向同步（WorkBuddy 云）：
 * 1. 拉取云端全部行  2. 与本地按 updatedAt 合并  3. 上传较新项  4. 通知界面刷新
 */
export async function syncNow(): Promise<SyncResult> {
  if (!CLOUD_AVAILABLE) return { ok: false, code: 'OFFLINE', message: '当前域名不支持云同步', pushed: 0, pulled: 0 }
  // 重置流程进行中（本地已清空/等待重新登录/正在覆盖恢复）：禁止常规双向同步把旧数据推回云端
  if (hasResetMarker()) return { ok: false, code: 'OFFLINE', message: '正在重置本地数据，请稍候', pushed: 0, pulled: 0 }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, code: 'OFFLINE', message: '网络不可用，改动已保存在本地', pushed: 0, pulled: 0 }
  }
  const cloudPromise = getCloud()
  if (!cloudPromise) return { ok: false, code: 'OFFLINE', message: '云同步初始化失败', pushed: 0, pulled: 0 }
  const cloud = await cloudPromise

  // access token 可能在拉取/上传过程中过期：续期后完整重试一次，用户无感
  for (let authRetry = 0; authRetry < 2; authRetry += 1) {
    const { session, transient } = await acquireSession(cloud)
    if (!session) {
      return {
        ok: false,
        code: transient ? 'SESSION_WAITING' : 'NO_SESSION',
        message: transient ? '云会话正在恢复，请稍候' : '请先登录',
        pushed: 0,
        pulled: 0,
      }
    }

    // 登录恢复后必须先冲刷待推送队列：登录过期期间本地编辑的笔记/解析会落盘在
    // PENDING_PUSH_KEY，700ms 定时冲刷时因无 session 直接 return 而保留。若这里不
    // flush，重新登录只拉取云端（无这些编辑），随后 mergeStores 还可能用云端旧版
    // 覆盖本地，表现为「编辑的笔记和解析丢失」。先补传再拉取，本地编辑才能上云。
    await flushPushes()

    try {
      const fetchResult = await cloud.database.from('workbench_items').select('store, item_id, payload, updated_at, deleted')
      if (fetchResult.error) throw fetchResult.error
      const rows = (fetchResult.data ?? []) as CloudRow[]
      const remote = new Map<StoreName, Map<string, LocalEntry>>()
      rows.forEach((row) => {
        if (!STORES.includes(row.store) || !row.item_id) return
        if (!remote.has(row.store)) remote.set(row.store, new Map())
        remote.get(row.store)!.set(row.item_id, {
          payload: row.deleted ? {} : (row.payload as Record<string, unknown>),
          updatedAt: Number(row.updated_at ?? 0),
        })
      })

      const local = await collectLocal()
      const merged = mergeStores(local, remote)
      const appliesBefore = merged.applies.length
      // 图片优先：本地有真实图片而云端是无图精简版时，强制重推并挡掉云端覆盖。
      // 修复历史遗留的「题库图片上云时被剥离」存量数据，跨设备自动补齐图片。
      const reconciled = reconcileImageSync(local, remote, merged.pushes, merged.applies)
      const pushes = reconciled.pushes
      const applies = reconciled.applies
      const pulled = merged.pulled - (appliesBefore - applies.length)

      // 先应用云端较新的数据到本地（暂停推送，避免把刚拉下来的数据又推回去）
      if (applies.length) {
        pauseSync()
        try {
          await applyLocal(applies)
        } finally {
          resumeSync()
        }
      }

      // 图片修复项（本地有真实图片、云端无图精简版）需强制覆盖，时间戳抬到远端之后 1ms，
      // 否则后续条件校验会把它当成旧快照挡掉，存量图片自愈失效。
      const basePushKeys = new Set(merged.pushes.map((p) => pushKey(p.store, p.item_id)))
      pushes.forEach((item) => {
        const remoteEntry = remote.get(item.store)?.get(item.item_id)
        if (!remoteEntry || basePushKeys.has(pushKey(item.store, item.item_id))) return
        if (Object.keys(remoteEntry.payload).length === 0) return // 远端已删除，不复活
        if (hasRealImage(item.payload) && !hasRealImage(remoteEntry.payload)) {
          item.updatedAt = Math.max(item.updatedAt, remoteEntry.updatedAt + 1)
        }
      })

      // 再推送本地较新的数据到云端（带身份隔离，前端不传 owner_id）。
      // 推送前复核云端最新时间戳：其它设备在本轮拉取后写入的新版不会被旧快照盲覆盖，
      // 冲突项直接把云端新版落地本机，保证多端当轮收敛。
      const { fresh, conflicts } = await filterStalePushes(cloud, pushes)
      const chunkSize = 40
      for (let i = 0; i < fresh.length; i += chunkSize) {
        const chunk = fresh.slice(i, i + chunkSize).map((item) => ({
          store: item.store,
          item_id: item.item_id,
          payload: item.payload,
          updated_at: item.updatedAt,
          deleted: item.deleted,
        }))
        const upsert = await cloud.database.from('workbench_items').upsert(chunk as never, { onConflict: UPSERT_ON_CONFLICT } as never)
        if (upsert.error) throw upsert.error
      }
      const conflictPulled = await pullConflictRows(cloud, conflicts)

      // 每次成功同步都通知界面刷新：即使本次没有下载项，本地改动推送成功后也应让各页面
      // 重新读取最新缓存，确保同账号多端收敛到一致状态（尤其文档正文的跨端刷新）。
      emitSyncApplied()
      return { ok: true, message: `同步完成：上传 ${fresh.length} 项，下载 ${pulled + conflictPulled} 项`, pushed: fresh.length, pulled: pulled + conflictPulled }
    } catch (err) {
      if (authRetry === 0 && isSessionRejected(err)) {
        // 续期后完整重试：不把 token 过期当作同步失败
        const fallback: RefreshResult = {
          data: null,
          error: { kind: 'network', message: '会话续期超时', status: 0 },
        }
        await withTimeout(refreshSessionGuarded(cloud), SESSION_REFRESH_TIMEOUT_MS, fallback)
        const retry = await withTimeout(getSessionGuarded(cloud), SESSION_REFRESH_TIMEOUT_MS, {
          data: null,
          error: { kind: 'network', message: '会话读取超时', status: 0 },
        } as SessionResult)
        if (!retry.data?.user?.id) {
          return { ok: false, code: 'SESSION_WAITING', message: '云会话正在恢复，请稍候', pushed: 0, pulled: 0 }
        }
        continue
      }
      const message = describeSyncError(err)
      // 完整错误（含 cause / hint / code）打到控制台，便于定位 RLS、超时、字段冲突等真实原因
      console.error('[云同步] syncNow 失败：', err)
      return { ok: false, message, pushed: 0, pulled: 0 }
    }
  }
  return { ok: false, code: 'SESSION_WAITING', message: '云会话正在恢复，请稍候', pushed: 0, pulled: 0 }
}

/** 单条数据写入后的即时上云推送（失败静默，定时同步会兜底） */
type PendingPush = { store: string; id: string; payload: Record<string, unknown>; updatedAt: number; deleted: boolean }
const PENDING_PUSH_KEY = 'xingce-pending-push-v1'
let pushTimer: number | null = null
const pendingPushes = new Map<string, PendingPush>()

/** 待推送队列条数，供顶部同步状态反馈「还有几项未上云」 */
export function getPendingCount(): number {
  return pendingPushes.size
}

/** 待推送队列落盘：未登录 / 刷新页面都不丢，登录后自动补推（根治跨设备编辑丢失） */
function persistPending(): void {
  try {
    window.localStorage.setItem(PENDING_PUSH_KEY, JSON.stringify(Array.from(pendingPushes.values())))
  } catch {
    // 配额不足时忽略：内存队列仍在，本次会话内仍可冲刷
  }
  window.dispatchEvent?.(new Event(PENDING_CHANGE_EVENT))
}

/** 模块加载时从磁盘恢复未推送项（上一会话未登录期间产生的编辑） */
function restorePending(): void {
  try {
    const raw = window.localStorage.getItem(PENDING_PUSH_KEY)
    if (!raw) return
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return
    parsed.forEach((item) => {
      if (item && typeof item === 'object' && typeof item.store === 'string' && typeof item.id === 'string') {
        const p = item as PendingPush
        pendingPushes.set(`${p.store}:${p.id}`, p)
      }
    })
  } catch {
    // 损坏数据忽略，不影响本次会话
  }
}
restorePending()

export function queuePush(store: string, id: string, payload: Record<string, unknown> | null, updatedAt: number): void {
  if (!CLOUD_AVAILABLE) return
  // 重置流程期间禁止积累/推送本地改动（此时本地数据随时会被云端覆盖）
  if (hasResetMarker()) return
  pendingPushes.set(`${store}:${id}`, { store, id, payload: payload ?? {}, updatedAt, deleted: !payload })
  persistPending()
  if (pushTimer != null) window.clearTimeout(pushTimer)
  pushTimer = window.setTimeout(() => void flushPushes(), 700)
}

/** 立即冲刷待推送队列（网络恢复 / 页面离开时调用，fire-and-forget） */
export function flushPendingNow(): void {
  if (hasResetMarker()) return
  if (pushTimer != null) { window.clearTimeout(pushTimer); pushTimer = null }
  if (pendingPushes.size === 0) return
  void flushPushes()
}

async function flushPushes(): Promise<void> {
  pushTimer = null
  if (pendingPushes.size === 0 || hasResetMarker()) return
  const cloudPromise = getCloud()
  if (!cloudPromise) return
  const cloud = await cloudPromise
  // 复用统一会话获取：冷却期裸 getSession() 会返回空会话，导致即时推送队列卡住、
  // 编辑数据长时间只留在本地。acquireSession 会强制续期绕过冷却，确保队列及时上云。
  const { session } = await acquireSession(cloud)
  // 未登录不推送也不清除：队列已落盘，等登录后由 onAuthStateChange / sync 触发补推
  if (!session) return
  const items = Array.from(pendingPushes.values())
  const candidates = items.map((item) => ({
    store: item.store as StoreName,
    item_id: item.id,
    payload: item.payload,
    updatedAt: item.updatedAt,
    deleted: item.deleted,
  }))
  try {
    // 推送前复核云端：远端电脑更新的同条数据不会被本端旧队列覆盖，冲突项落地远端新版
    const { fresh, conflicts } = await filterStalePushes(cloud, candidates)
    const freshKeys = new Set(fresh.map((item) => pushKey(item.store, item.item_id)))
    for (let i = 0; i < fresh.length; i += 40) {
      const chunk = fresh.slice(i, i + 40).map((item) => ({
        store: item.store,
        item_id: item.item_id,
        payload: item.payload,
        updated_at: item.updatedAt,
        deleted: item.deleted,
      }))
      const upsert = await cloud.database.from('workbench_items').upsert(chunk as never, { onConflict: UPSERT_ON_CONFLICT } as never)
      if (upsert.error) throw upsert.error
    }
    // 仅在服务端确认成功后移除已推送项（按 key 精确删除，避免并发写入的新项被误清）
    // 被判定过期的本地旧项同样移除，避免每次 flush 重复查询；远端新版已由 pullConflictRows 落地
    items.forEach((item) => {
      const key = `${item.store}:${item.id}`
      if (!freshKeys.has(pushKey(item.store, item.id)) || pendingPushes.get(key) === item) {
        if (pendingPushes.get(key) === item) pendingPushes.delete(key)
      }
    })
    await pullConflictRows(cloud, conflicts)
    persistPending()
  } catch (err) {
    // 网络/服务端失败不丢数据：队列仍在内存且已落盘，等待下次触发重试
    console.warn('[云同步] 即时推送失败，已保留待推送队列：', describeSyncError(err))
  }
}

/** 清空待推送队列（内存 + 落盘）：「清除本地数据并从云端覆盖恢复」时调用，防止旧改动回写云端 */
export function clearPendingQueue(): void {
  pendingPushes.clear()
  if (pushTimer != null) { window.clearTimeout(pushTimer); pushTimer = null }
  try { window.localStorage.removeItem(PENDING_PUSH_KEY) } catch { /* ignore */ }
  if (typeof window !== 'undefined') window.dispatchEvent?.(new Event(PENDING_CHANGE_EVENT))
}

export interface CloudOverwriteResult {
  ok: boolean
  message: string
  /** 从云端恢复（写入本地）的实体条数 */
  pulled: number
  /** 按云端墓碑从本地移除的实体条数 */
  removed: number
  code?: SyncIssueCode
}

/** 覆盖恢复专用：分页拉取云端全部行，避免单次响应行数上限导致「覆盖」丢失云端数据 */
const OVERWRITE_PAGE_SIZE = 500
async function fetchAllCloudRows(cloud: CloudForSync): Promise<CloudRow[]> {
  const rows: CloudRow[] = []
  const seen = new Set<string>()
  let prevFirst = ''
  for (let page = 0; page < 400; page += 1) {
    const from = page * OVERWRITE_PAGE_SIZE
    const res = await cloud.database.from('workbench_items')
      .select('store,item_id,payload,updated_at,deleted')
      .order('item_id', { ascending: true })
      .order('store', { ascending: true })
      .range(from, from + OVERWRITE_PAGE_SIZE - 1)
    if (res.error) throw res.error
    const chunk = (res.data ?? []) as CloudRow[]
    if (chunk.length === 0) break
    const firstKey = `${chunk[0].store}\u0000${chunk[0].item_id}`
    // 防服务端忽略 range 造成重复页无限循环
    if (page > 0 && firstKey === prevFirst) break
    prevFirst = firstKey
    chunk.forEach((row) => {
      const key = `${row.store}\u0000${row.item_id}`
      if (seen.has(key)) return
      seen.add(key)
      rows.push(row)
    })
    if (chunk.length < OVERWRITE_PAGE_SIZE) break
  }
  return rows
}

/**
 * 「清除本地数据并同步云端最新数据」专用：以云端为准的覆盖式恢复。
 *
 * 与 syncNow 的双向合并不同：
 *   1. 不推送任何本地数据（此时本地已清空，也不允许把任何本地内容写回云端）；
 *   2. 先完整拉取云端全部行（拉取失败时不动本地，保持"已清除"的干净状态）；
 *   3. 拉取成功后在一个 pauseSync 临界区内硬清本地 9 个 store、墓碑、学习计划与待推送队列，
 *      再把云端行逐条写入（删除行落为本地墓碑）；
 *   4. 凭证过期时续期后完整重试；其余失败直接返回 ok:false，由外层门禁停留在错误态重试，
 *      不会进入「本地一半旧数据一半云端数据」的不一致状态。
 */
export async function pullCloudOverwrite(): Promise<CloudOverwriteResult> {
  if (!CLOUD_AVAILABLE) return { ok: false, code: 'OFFLINE', message: '当前域名不支持云同步', pulled: 0, removed: 0 }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, code: 'OFFLINE', message: '网络不可用，请检查网络后重试', pulled: 0, removed: 0 }
  }
  const cloudPromise = getCloud()
  if (!cloudPromise) return { ok: false, code: 'OFFLINE', message: '云同步初始化失败', pulled: 0, removed: 0 }
  const cloud = await cloudPromise

  for (let authRetry = 0; authRetry < 2; authRetry += 1) {
    const { session, transient } = await acquireSession(cloud)
    if (!session) {
      return {
        ok: false,
        code: transient ? 'SESSION_WAITING' : 'NO_SESSION',
        message: transient ? '云会话暂时不可用，请稍后重试' : '请重新微信登录',
        pulled: 0,
        removed: 0,
      }
    }
    try {
      const fetchedRows = await fetchAllCloudRows(cloud)
      const rows = fetchedRows.filter((row) => STORES.includes(row.store) && row.item_id)
      const applies: ApplyEntry[] = rows.map((row) => {
        const deleted = Boolean(row.deleted) || !row.payload || Object.keys(row.payload).length === 0
        return {
          store: row.store,
          item: deleted ? null : (row.payload as Record<string, unknown>),
          deleteId: deleted ? row.item_id : null,
        }
      })
      const pulled = applies.filter((entry) => entry.item).length
      const removed = applies.length - pulled

      pauseSync()
      try {
        await resetLocalStores()
        resetLocalPlans()
        clearPendingQueue()
        if (applies.length) await applyLocal(applies)
      } finally {
        resumeSync()
      }
      emitSyncApplied()
      return {
        ok: true,
        pulled,
        removed,
        message: `已从云端恢复 ${pulled} 项最新数据${removed ? `，同步云端删除 ${removed} 项` : ''}`,
      }
    } catch (err) {
      if (authRetry === 0 && isSessionRejected(err)) {
        const fallback: RefreshResult = {
          data: null,
          error: { kind: 'network', message: '会话续期超时', status: 0 },
        }
        await withTimeout(refreshSessionGuarded(cloud), SESSION_REFRESH_TIMEOUT_MS, fallback)
        const retry = await withTimeout(getSessionGuarded(cloud), SESSION_REFRESH_TIMEOUT_MS, {
          data: null,
          error: { kind: 'network', message: '会话读取超时', status: 0 },
        } as SessionResult)
        if (!retry.data?.user?.id) {
          return { ok: false, code: 'SESSION_WAITING', message: '云会话暂时不可用，请稍后重试', pulled: 0, removed: 0 }
        }
        continue
      }
      const message = describeSyncError(err)
      console.error('[云同步] 覆盖恢复失败：', err)
      return { ok: false, message, pulled: 0, removed: 0 }
    }
  }
  return { ok: false, code: 'SESSION_WAITING', message: '云会话暂时不可用，请稍后重试', pulled: 0, removed: 0 }
}

/** 备份导出时附带云端同步标记，导入时把数据并入本地后统一上云 */
export async function exportWithCloud(): Promise<BackupData> {
  const snap = await buildSnapshot()
  return {
    version: 2,
    exportedAt: snap.exportedAt,
    mistakes: Object.values(snap.stores.mistakes ?? {}).map((e) => e.payload) as unknown as BackupData['mistakes'],
    docs: Object.values(snap.stores.docs ?? {}).map((e) => e.payload) as unknown as BackupData['docs'],
    mothers: Object.values(snap.stores.mothers ?? {}).map((e) => e.payload) as unknown as BackupData['mothers'],
    plans: Object.values(snap.stores.plans ?? {}).map((e) => e.payload) as unknown as BackupData['plans'],
    categories: Object.values(snap.stores.categories ?? {}).map((e) => e.payload) as unknown as BackupData['categories'],
    folders: Object.values(snap.stores.folders ?? {}).map((e) => e.payload) as unknown as BackupData['folders'],
    papers: Object.values(snap.stores.papers ?? {}).map((e) => e.payload) as unknown as BackupData['papers'],
    practiceRecords: Object.values(snap.stores.practiceRecords ?? {}).map((e) => e.payload) as unknown as BackupData['practiceRecords'],
    bank: Object.values(snap.stores.bank ?? {}).map((e) => e.payload) as unknown as BackupData['bank'],
  }
}
