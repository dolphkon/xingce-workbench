import type { WorkBuddyCloudClient } from '@tencent-ai/workbuddy-cloud-sdk'

/** 本站的云端配置来自 workbuddy_cloud_service 返回的 publicConfig（公开值，可随前端发布） */
const ENDPOINT = 'https://xingce-workbench-ai.app.workbuddy.host'
const OAUTH_RELAY = 'https://www.workbuddy.cn/v2/as/genie-baas/oauth'
const PUBLISHABLE_KEY = 'wbpk_6G3nteaUKurmlxHnjcgVk3_BV5PE2vtrQdfg0w8QGMoc8pGU0tkMwCX'

/** SDK 会话在 localStorage 的存储键前缀，用于判断本地是否仍保有可续期句柄 */
const SESSION_STORAGE_PREFIX = 'workbuddy-cloud.session.'
export const SESSION_STORAGE_KEY = `${SESSION_STORAGE_PREFIX}${PUBLISHABLE_KEY}`

/** 云同步只在绑定的发布域名可用；其它域名（如 GitHub Pages）退回本地模式 */
export const CLOUD_AVAILABLE = (() => {
  try {
    return new URL(ENDPOINT).host === window.location.host
  } catch {
    return false
  }
})()

type CloudClient = WorkBuddyCloudClient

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

function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = (navigator as Navigator & {
    locks?: { request: (name: string, callback: () => Promise<T>) => Promise<T> }
  }).locks
  if (!locks?.request) return fn()
  return locks.request(REFRESH_LOCK_NAME, fn) as Promise<T>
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
