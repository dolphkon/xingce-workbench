import type { WorkBuddyCloudClient } from '@tencent-ai/workbuddy-cloud-sdk'

/** 本站的云端配置来自 workbuddy_cloud_service 返回的 publicConfig（公开值，可随前端发布） */
const ENDPOINT = 'https://xingce-workbench-ai.app.workbuddy.host'
const OAUTH_RELAY = 'https://www.workbuddy.cn/v2/as/genie-baas/oauth'
const PUBLISHABLE_KEY = 'wbpk_6G3nteaUKurmlxHnjcgVk3_BV5PE2vtrQdfg0w8QGMoc8pGU0tkMwCX'

/** SDK 会话在 localStorage 的存储键前缀，用于判断本地是否仍保有可续期句柄 */
const SESSION_STORAGE_PREFIX = 'workbuddy-cloud.session.'
export const SESSION_STORAGE_KEY = `${SESSION_STORAGE_PREFIX}${PUBLISHABLE_KEY}`
/** SDK 主动 abandon() 前的句柄备份：用于跨页误清后无损恢复，而非立即提示重新登录 */
export const SESSION_BACKUP_KEY = 'xingce-cloud-session-backup-v1'
const TOKEN_PATH = '/.cloud/auth/v1/token'
/**
 * 会话过期时间异常修正阈值。
 *
 * 云 SDK 的 parseSession 对缺失 expires_in 的 token 响应默认按 0 秒处理：
 * expiresAt = 落盘时刻，会话一落盘即被判为「已过期」，此后每次数据请求都会触发
 * /v1/token 轮换（refresh_token 单次轮换下并发请求必有一方 invalid_grant → SDK
 * abandon() 清会话 → 误报「刚登录就过期」）。这是「登录同步问题」的根因。
 * 这里在会话落盘的唯一出口统一修正：expiresAt 已过期或短于 MIN_SESSION_TTL_MS
 * 时，按默认 TTL 延长到「现在 + DEFAULT_SESSION_TTL_MS」，消除「登录即过期」状态。
 */
const DEFAULT_SESSION_TTL_MS = 30 * 60 * 1000
const MIN_SESSION_TTL_MS = 5 * 60 * 1000

function sanitizeSessionExpiry(session: StoredSession): StoredSession {
  const now = Date.now()
  const expiresAt = typeof session?.expiresAt === 'number' ? session.expiresAt : 0
  if (!(expiresAt > now + MIN_SESSION_TTL_MS)) {
    return { ...session, expiresAt: now + DEFAULT_SESSION_TTL_MS }
  }
  return session
}

/** 云同步只在绑定的发布域名可用；其它域名（如 GitHub Pages）退回本地模式 */
export const CLOUD_AVAILABLE = (() => {
  try {
    return new URL(ENDPOINT).host === window.location.host
  } catch {
    return false
  }
})()

type CloudClient = WorkBuddyCloudClient
type StoredSession = {
  accessToken: string
  refreshToken: string
  expiresAt: number
  user: { id: string; name?: string; [key: string]: unknown }
  [key: string]: unknown
}

/**
 * 全局唯一的 SDK 客户端实例。
 *
 * 关键：同步（getCloud）与 AI 拆题（getCloudForLlm）必须共用同一个 client，
 * 因为 SDK 的 session 存在 localStorage（按 publishableKey 共享），但每个 client
 * 各自持有独立的 SessionManager / inflight 刷新锁 / 失败冷却。两个实例会在 access
 * token 临期（<90s）时各用同一个 refresh_token 并发请求 /v1/token；服务端轮换
 * refresh_token 后，必然一个成功、另一个拿到 invalid_grant → SDK 判定凭据被拒 →
 * abandon() 清空共享 session 并广播 SIGNED_OUT → 界面误报「云登录已过期」。
 * 这就是「刚扫码登录就过期、反复要重新登录」的根因。合并为单实例后，所有
 * getSession/LLM 调用共享同一个 inflight 锁与刷新冷却，刷新天然串行化。
 */
let sharedClientPromise: Promise<CloudClient> | null = null

function getSharedClient(): Promise<CloudClient> {
  if (!sharedClientPromise) {
    sharedClientPromise = createClient().catch((err) => {
      sharedClientPromise = null
      throw err
    })
  }
  return sharedClientPromise
}

/**
 * 跨标签页/跨页面（主站 + ipad-app.html）共用的 refresh_token 轮换互斥锁。
 * 云 SDK 的 refresh_token 单次轮换，同域两页共用同一个 localStorage 会话键：
 * 只要并发请求 /v1/token，必有一方拿 invalid_grant → SDK abandon() 清空共享会话并
 * 广播 SIGNED_OUT，表现为「刚扫码登录就被要求重新登录」。
 *
 * 关键：SDK 的 database/storage 请求走 auth.getAccessToken() → sessions.ensure()，
 * 它不会经过 auth.getSession()。因此互斥必须下沉到 SDK client 的全体会话入口
 * （getSession / getAccessToken / refreshSession / handleWechatWebCallback），
 * 只在业务层包装 getSession 会漏掉数据请求触发的隐式续期。
 */
export const REFRESH_LOCK_NAME = `${SESSION_STORAGE_KEY}:refresh`
const LEASE_KEY = `${REFRESH_LOCK_NAME}:lease`
const LEASE_TTL_MS = 8_000
const LEASE_WAIT_LIMIT_MS = 12_000
const LOCK_OWNER = `${Date.now()}-${Math.random().toString(36).slice(2)}`
/**
 * 同页并发续期的排队链。
 *
 * 同页重入（如 acquireSession 的复核段再次调用 refreshSessionGuarded）必须**队列串行**，
 * 而不是放行：放行会让本页两个独立流程用同一个旧句柄并发请求 /v1/token，服务端单次轮换
 * 下必有一方 invalid_grant → SDK abandon() 清会话 → 误报「云登录已过期」。这是「登录后仍
 * 显示过期」的残留根因。同页回调与跨页互斥共用同一把锁与租约键，语义统一为严格串行。
 */
let lockChain: Promise<unknown> = Promise.resolve()

function readJson(key: string): StoredSession | null {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as StoredSession
    return parsed && typeof parsed.refreshToken === 'string' && parsed.refreshToken ? parsed : null
  } catch {
    return null
  }
}

function writeJson(key: string, value: StoredSession): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // 存储配额/隐私模式下忽略备份失败，不影响主会话
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => { window.setTimeout(resolve, ms) })
}

/**
 * 无 Web Locks 的旧 WebView 降级：localStorage 租约锁 + 过期接管。
 *
 * 关键：拿到租约后、执行续期前**再次校验**租约仍属于自己。两页几乎同时写租约时，
 * 各自校验通过的瞬间可能被对方覆盖；若执行前不复核，两页会用同一旧句柄并发 /v1/token
 * → invalid_grant → SDK abandon() 清会话。复核失败即释放并重新排队，保证严格串行。
 */
async function withLeaseLock<T>(fn: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + LEASE_WAIT_LIMIT_MS
  while (true) {
    const raw = readLease()
    if (!raw || raw.owner === LOCK_OWNER || raw.expiresAt <= Date.now()) {
      const mine = { owner: LOCK_OWNER, expiresAt: Date.now() + LEASE_TTL_MS }
      try { window.localStorage.setItem(LEASE_KEY, JSON.stringify(mine)) } catch { return fn() }
      if (readLease()?.owner === LOCK_OWNER) {
        // 执行前复核：租约期间若被其它页覆盖，释放并重新排队，绝不并发续期
        if (readLease()?.owner !== LOCK_OWNER) {
          try { window.localStorage.removeItem(LEASE_KEY) } catch { /* ignore */ }
        } else {
          try {
            return await fn()
          } finally {
            if (readLease()?.owner === LOCK_OWNER) {
              try { window.localStorage.removeItem(LEASE_KEY) } catch { /* ignore */ }
            }
          }
        }
      }
    }
    if (Date.now() >= deadline) return fn()
    await sleep(45)
  }
}

function readLease(): { owner: string; expiresAt: number } | null {
  try {
    const raw = window.localStorage.getItem(LEASE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { owner?: unknown; expiresAt?: unknown }
    return typeof parsed.owner === 'string' && typeof parsed.expiresAt === 'number'
      ? { owner: parsed.owner, expiresAt: parsed.expiresAt }
      : null
  } catch {
    return null
  }
}

/**
 * 跨页互斥续期：Web Locks（跨标签页互斥）+ 同页排队链（本页并发也串行）。
 *
 * 同页重入**不得**直接放行：本页两个独立流程（如 acquireSession 复核段与 keepAlive 保活）
 * 会用同一旧句柄并发请求 /v1/token，服务端单次轮换必有一方 invalid_grant → SDK abandon()
 * 清会话 → 误报「云登录已过期」。同一把锁同时覆盖跨页与同页，保证一次只有一次续期请求。
 */
async function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = (navigator as Navigator & {
    locks?: { request: (name: string, callback: () => Promise<T>) => Promise<T> }
  }).locks
  if (locks?.request) {
    // Web Locks 本身跨标签页互斥，回调内直接执行（不要再递归调用本函数，否则无限重入）
    return await locks.request(REFRESH_LOCK_NAME, fn)
  }
  // 无 Web Locks 的旧 WebView：同页排队链保证串行，跨页靠租约锁互斥
  const run = lockChain.then(() => withLeaseLock(fn))
  lockChain = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

/**
 * 用备份的 refresh_token 直接向云端续期并回写 SDK 会话键。
 * 仅在 SDK abandon() 清掉共享会话后作为自愈兜底：若该句柄确实已被服务端轮换/吊销，
 * 端点仍会返回 401，此时清掉备份并交由上层提示重新登录。
 */
export async function restoreSessionFromBackup(client?: CloudClient): Promise<StoredSession | null> {
  const backup = readJson(SESSION_BACKUP_KEY)
  if (!backup?.refreshToken) return null
  return withRefreshLock(async () => {
    const latest = readJson(SESSION_STORAGE_KEY)
    if (latest?.user?.id) {
      writeJson(SESSION_BACKUP_KEY, latest)
      return latest
    }
    let response: Response
    try {
      response = await window.fetch(`${ENDPOINT}${TOKEN_PATH}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-wb-webapp-access-key': PUBLISHABLE_KEY,
        },
        body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: backup.refreshToken }),
      })
    } catch {
      return null // 网络抖动：保留备份，等待下次自愈
    }
    if (!response.ok) {
      if (response.status === 401 || response.status === 400) {
        try { window.localStorage.removeItem(SESSION_BACKUP_KEY) } catch { /* ignore */ }
      }
      return null
    }
    let payload: Record<string, unknown> = {}
    try { payload = await response.json() as Record<string, unknown> } catch { return null }
    if (typeof payload.access_token !== 'string' || !payload.access_token) return null
    const rawUser = (payload.user && typeof payload.user === 'object' ? payload.user : {}) as Record<string, unknown>
    const restored: StoredSession = {
      accessToken: payload.access_token,
      refreshToken: typeof payload.refresh_token === 'string' && payload.refresh_token
        ? payload.refresh_token : backup.refreshToken,
      expiresAt: Date.now() + (typeof payload.expires_in === 'number' ? payload.expires_in : 3600) * 1000,
      user: {
        id: typeof payload.sub === 'string' ? payload.sub : (typeof rawUser.id === 'string' ? rawUser.id : backup.user?.id || ''),
        name: typeof rawUser.name === 'string' ? rawUser.name : (payload.name as string | undefined) || backup.user?.name,
        raw: payload,
      },
    }
    if (!restored.user.id) return null
    const safe = sanitizeSessionExpiry(restored)
    window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(safe))
    writeJson(SESSION_BACKUP_KEY, safe)
    // 广播 SIGNED_IN，让本页与其它标签页的监听器立即恢复登录态
    const cloud = client ?? await getSharedClient().catch(() => null)
    try {
      const sessions = (cloud?.auth as unknown as { sessions?: { commitSignIn?: (s: StoredSession) => void } } | undefined)?.sessions
      sessions?.commitSignIn?.(safe)
    } catch { /* ignore */ }
    return safe
  })
}

function guardAuthSession(client: CloudClient): CloudClient {
  try {
    const auth = client.auth as unknown as Record<string, unknown> & { __wbGuarded?: boolean }
    if (auth.__wbGuarded) return client
    const wrap = (name: string) => {
      const fn = auth[name]
      if (typeof fn !== 'function') return
      auth[name] = (...args: unknown[]) => withRefreshLock(() => (fn as (...a: unknown[]) => Promise<unknown>).apply(auth, args))
    }
    wrap('getSession')
    wrap('getAccessToken')
    wrap('refreshSession')
    wrap('handleWechatWebCallback')
    // 登出同样纳入跨页锁：与在途续期互斥，避免「用户登出 + 在途续期」把用户重新登入
    wrap('signOut')

    // 记录最近一次失败 / 落盘的 refresh 句柄，用于识别「别的页已成功轮换」
    let failedHandle: string | null = null
    const sessions = auth.sessions as unknown as {
      abandon?: () => null
      store?: { write?: (s: StoredSession) => void }
      emit?: (event: string, session: StoredSession | null) => void
    } | undefined
    const origExchange = typeof auth.exchangeRefreshHandle === 'function'
      ? (auth.exchangeRefreshHandle as (handle: string) => Promise<StoredSession>).bind(auth)
      : null
    if (origExchange) {
      auth.exchangeRefreshHandle = async (handle: string) => {
        try {
          const next = await origExchange(handle)
          if (next?.refreshToken) failedHandle = null
          return next
        } catch (err) {
          failedHandle = handle
          throw err
        }
      }
    }
    if (sessions?.store && typeof sessions.store.write === 'function') {
      const origWrite = sessions.store.write.bind(sessions.store)
      sessions.store.write = (session: StoredSession) => {
        const safe = sanitizeSessionExpiry(session)
        origWrite(safe)
        if (safe?.refreshToken) writeJson(SESSION_BACKUP_KEY, safe)
      }
    }
    if (sessions && typeof sessions.abandon === 'function') {
      const origAbandon = sessions.abandon.bind(sessions)
      sessions.abandon = () => {
        const onDisk = readJson(SESSION_STORAGE_KEY)
        if (onDisk?.refreshToken && failedHandle && onDisk.refreshToken !== failedHandle) {
          // SDK 的 abandon() 缺少 doRefresh() 里的 commit guard：并发失败时会把
          // 另一个标签页刚写入的新会话一并清掉。检测到磁盘已是新句柄则严禁清库。
          sessions.emit?.('SIGNED_IN', onDisk)
          writeJson(SESSION_BACKUP_KEY, onDisk)
          return null
        }
        if (onDisk?.refreshToken) writeJson(SESSION_BACKUP_KEY, onDisk)
        const result = origAbandon()
        // 被动自愈：备份句柄若未被服务端消费，直接续期恢复，避免误报「已过期」
        void restoreSessionFromBackup(client)
        return result
      }
    }
    // 启动恢复时若备份句柄仍有效，先于「未登录」判定完成自愈
    void restoreSessionFromBackup(client)
    auth.__wbGuarded = true
  } catch {
    // 若 SDK 将 auth 定义为不可写，退化为无锁；业务层仍可通过 acquireSession 复核恢复
  }
  return client
}

function createClient(): Promise<CloudClient> {
  return import('@tencent-ai/workbuddy-cloud-sdk')
    .then(({ createWorkBuddyCloud }) => createWorkBuddyCloud({
      endpoint: ENDPOINT,
      oauthRelayBaseUrl: OAUTH_RELAY,
      publishableKey: PUBLISHABLE_KEY,
    }))
    .then(guardAuthSession)
}

/**
 * 同步用客户端：只在 WorkBuddy 发布域名加载。
 * GitHub Pages 等域名 CLOUD_AVAILABLE=false，首屏完全不会下载 SDK，显著加快加载。
 * 注意：与 getCloudForLlm 共用同一实例（见 sharedClientPromise 注释）。
 */
export function getCloud(): Promise<CloudClient> | null {
  if (!CLOUD_AVAILABLE) return null
  return getSharedClient()
}

/**
 * LLM 客户端：与同步共用同一实例，杜绝双实例并发刷新 refresh_token 导致的误登出。
 * 服务端会校验 Origin 与 AI 能力开关，是否可用以实际调用结果为准（见 llm.ts 的探测）。
 * 仅在用户主动触发文档解析时调用，不影响首屏加载。
 */
export function getCloudForLlm(): Promise<CloudClient> {
  return getSharedClient()
}

export type SyncUser = { id: string; name: string }
