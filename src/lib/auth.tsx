import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { CLOUD_AVAILABLE, getCloud } from './cloud'
import { restoreAuth, signInWithWechat, signOut as cloudSignOut, syncNow, flushPendingNow, SYNC_EVENT, LOCAL_CHANGE_EVENT } from './sync'
import type { SyncUser } from './cloud'

/**
 * 顶部同步图标状态机：
 * - offline  未登录/云不可用/会话失效：点击登录
 * - dirty    已登录但本地有改动待同步：脉冲提示，自动同步随后触发
 * - syncing  正在同步：图标旋转
 * - synced   同步成功：绿色对勾
 * - error    同步失败：红色警示 + 失败原因，点击重试（不再回落到与点击前相同的 dirty 橙色）
 */
export type SyncPhase = 'offline' | 'dirty' | 'syncing' | 'synced' | 'error'

interface AuthState {
  available: boolean
  user: SyncUser | null
  /** 上次成功登录的用户（仅用于文案提示，不代表当前有有效会话） */
  lastUser: SyncUser | null
  /** 会话是否因令牌过期被 SDK 清理（区别于「从未登录」） */
  sessionExpired: boolean
  ready: boolean
  syncing: boolean
  /** 同步状态机，供顶部图标区分未登录/待同步/同步中/已同步/失败 */
  syncPhase: SyncPhase
  /** 最近一次同步失败的原因（error 态悬停可见） */
  syncError: string | null
  lastResult: string | null
  lastSyncedAt: number | null
  /** 最近一次成功同步的上传/下载条数与时间，供顶部按钮悬停展示具体同步数据 */
  lastSyncStats: { pushed: number; pulled: number; at: number } | null
  signIn: () => Promise<void>
  signOut: () => Promise<void>
  sync: (manual?: boolean) => Promise<void>
  subscribeApplied: (fn: () => void) => () => void
}

const AuthContext = createContext<AuthState | null>(null)

const LAST_USER_KEY = 'xingce-last-user-v1'
/**
 * SDK 默认只在 access token 过期前 90 秒续期；设备休眠、后台挂起、网络抖动时极易错过
 * 这个窗口，导致刷新句柄过期被判 invalid_grant → 强制登出。这里提前 10 分钟强制轮换
 * 句柄，把续期从「卡点抢 window」变成「长周期内多次安全轮换」。
 */
const KEEPALIVE_REFRESH_AHEAD_MS = 10 * 60 * 1000
const KEEPALIVE_CHECK_MS = 5 * 60 * 1000
/** 顶部同步按钮旋转动画最短展示时长，避免同步过快时一闪而过看不到旋转 */
const SYNC_SPINNER_MIN_MS = 600
/** 本地改动后触发完整双向同步的防抖时长：合并同一批连续保存（如文档块编辑） */
const LOCAL_CHANGE_DEBOUNCE_MS = 900
/** "已同步"对勾展示时长，之后回落到静止态，避免长期高亮占用视觉 */
const SYNCED_BADGE_MS = 2200
/** 同步看门狗超时：超时强制结束 syncing 状态，避免网络卡住时图标一直转圈 */
const SYNC_WATCHDOG_MS = 20_000

function readLastUser(): SyncUser | null {
  try {
    const raw = window.localStorage.getItem(LAST_USER_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as SyncUser
    return typeof parsed?.id === 'string' && parsed.id ? parsed : null
  } catch {
    return null
  }
}

function rememberUser(u: SyncUser | null): void {
  try {
    if (u) window.localStorage.setItem(LAST_USER_KEY, JSON.stringify(u))
  } catch {
    // 隐私模式 / 存储配额不足时静默降级，不影响登录与同步本身
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SyncUser | null>(null)
  const [lastUser, setLastUser] = useState<SyncUser | null>(readLastUser)
  const [sessionExpired, setSessionExpired] = useState(false)
  const [ready, setReady] = useState(!CLOUD_AVAILABLE)
  const [syncing, setSyncing] = useState(false)
  const [syncPhase, setSyncPhase] = useState<SyncPhase>('offline')
  /** 最近一次同步失败的原因，供顶部图标 error 态悬停展示 */
  const [syncError, setSyncError] = useState<string | null>(null)
  const [lastResult, setLastResult] = useState<string | null>(null)
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null)
  const [lastSyncStats, setLastSyncStats] = useState<{ pushed: number; pulled: number; at: number } | null>(null)
  const appliedListeners = useRef(new Set<() => void>())
  const syncingRef = useRef(false)
  const manualSignOutRef = useRef(false)
  const syncStartRef = useRef(0)
  const syncEndTimerRef = useRef<number | null>(null)
  const syncedTimerRef = useRef<number | null>(null)
  const watchdogTimerRef = useRef<number | null>(null)
  const localChangeTimerRef = useRef<number | null>(null)
  const dirtyRef = useRef(false)
  /** 同步中发生的手动点击：结束后补跑一次，保证每次点击都有实际反馈 */
  const pendingManualRef = useRef(false)
  /** "未拿到会话"竞态重试计数：刚登录时 SDK session 落盘有延迟，不能据此判过期 */
  const noSessionRetryRef = useRef(0)
  /** 最新登录态引用，供 sync 判断"未登录"是否只是刚登录的暂时现象 */
  const userRef = useRef(user)
  useEffect(() => { userRef.current = user }, [user])

  // 结束一次同步的 UI 状态：清除看门狗；旋转动画至少展示 SYNC_SPINNER_MIN_MS；
  // 成功→绿色对勾；失败→红色 error 态（保留原因），让用户明确看到"这次点击失败了"，
  // 而不是回落到与点击前相同的 dirty 橙色导致"点了颜色没变"的错觉。
  const finishSyncing = useCallback((ok: boolean, reason?: string) => {
    if (watchdogTimerRef.current !== null) {
      window.clearTimeout(watchdogTimerRef.current)
      watchdogTimerRef.current = null
    }
    const remain = Math.max(0, SYNC_SPINNER_MIN_MS - (Date.now() - syncStartRef.current))
    if (syncEndTimerRef.current !== null) window.clearTimeout(syncEndTimerRef.current)
    syncEndTimerRef.current = window.setTimeout(() => {
      syncEndTimerRef.current = null
      setSyncing(false)
      if (ok) {
        setSyncError(null)
        setSyncPhase('synced')
        if (syncedTimerRef.current !== null) window.clearTimeout(syncedTimerRef.current)
        syncedTimerRef.current = window.setTimeout(() => {
          syncedTimerRef.current = null
          // 静止态仍用 synced 表现（绿色对勾常驻），仅移除"刚刚同步"的高亮动画由 CSS 处理
        }, SYNCED_BADGE_MS)
      } else {
        // 失败：明确落到 error 态并记录原因，图标变红警示 + 悬停可见，点击可重试
        setSyncError(reason ?? '同步失败，请点击重试')
        setSyncPhase('error')
      }
      // 同步进行中被点击过：补跑一次，确保点击不是"石沉大海"
      if (pendingManualRef.current) {
        pendingManualRef.current = false
        window.setTimeout(() => { void syncRef.current?.(true) }, 60)
      }
    }, remain)
  }, [])

  // 供 finishSyncing 补跑与订阅回调使用的最新 sync 引用（避免闭包捕获旧函数）
  const syncRef = useRef<AuthState['sync'] | null>(null)

  const sync = useCallback(async (manual = false) => {
    if (!CLOUD_AVAILABLE) return
    if (syncingRef.current) {
      // 同步进行中又点击：记下来，结束后补跑一次，保证点击不是"石沉大海、颜色没反应"
      if (manual) pendingManualRef.current = true
      return
    }
    syncingRef.current = true
    syncStartRef.current = Date.now()
    setSyncing(true)
    setSyncPhase('syncing')
    // 看门狗：网络/SDK 卡住时强制结束，杜绝图标无意义地一直转圈
    watchdogTimerRef.current = window.setTimeout(() => {
      if (!syncingRef.current) return
      console.warn('[auth] 同步超时，强制结束同步状态')
      syncingRef.current = false
      setLastResult('同步超时，请检查网络后重试')
      finishSyncing(false, '同步超时，请检查网络后重试')
    }, SYNC_WATCHDOG_MS)
    try {
      const result = await syncNow()
      if (result.ok) {
        const at = Date.now()
        setLastSyncedAt(at)
        setLastSyncStats({ pushed: result.pushed, pulled: result.pulled, at })
        dirtyRef.current = false
      }
      if (manual || !result.ok) setLastResult(result.message)
      // 同步结果的 UI 收尾交给 finishSyncing（含看门狗已触发时跳过重复处理）
      if (syncingRef.current) {
        syncingRef.current = false
        if (!result.ok && /登录|请先登录|session/i.test(result.message)) {
          // 关键：syncNow 报"请先登录"≠会话过期。刚扫码登录瞬间 SDK 的 session 尚未
          // 落盘，getSession() 会短暂返回空，这是正常竞态（上一版据此判过期导致
          // 「刚登录就提示过期」）。过期的唯一权威来源是 onAuthStateChange 的
          // SIGNED_OUT + confirmSignedOut 二次确认，sync 一次失败无权判定。
          // 这里只做静默重试：结束转圈、不落 error、不标过期，稍后由 SDK 就绪后补跑；
          // 仅当重试仍拿不到会话（用户态已确认登录）才提示一次，但不标"过期"。
          if (watchdogTimerRef.current !== null) {
            window.clearTimeout(watchdogTimerRef.current)
            watchdogTimerRef.current = null
          }
          const remain = Math.max(0, SYNC_SPINNER_MIN_MS - (Date.now() - syncStartRef.current))
          if (syncEndTimerRef.current !== null) window.clearTimeout(syncEndTimerRef.current)
          syncEndTimerRef.current = window.setTimeout(() => {
            syncEndTimerRef.current = null
            setSyncing(false)
            // 未登录（确实没会话）：静默落 offline，不提示过期
            if (!userRef.current) {
              setSyncPhase('offline')
              setSyncError(null)
              return
            }
            // 已登录但会话未就绪：有限次静默重试，避免误报也避免无限循环
            if (noSessionRetryRef.current < 2) {
              noSessionRetryRef.current += 1
              window.setTimeout(() => { void syncRef.current?.() }, 900)
            } else {
              noSessionRetryRef.current = 0
              setSyncError('会话尚未就绪，请稍候重试')
              setSyncPhase('error')
            }
          }, remain)
        } else {
          noSessionRetryRef.current = 0
          finishSyncing(result.ok, result.ok ? undefined : result.message)
        }
      }
    } catch (err) {
      if (syncingRef.current) {
        syncingRef.current = false
        const reason = err instanceof Error ? err.message : '同步失败'
        setLastResult(reason)
        finishSyncing(false, reason)
      }
    }
  }, [finishSyncing])

  // 保持最新 sync 引用，供同步中点击补跑使用
  useEffect(() => { syncRef.current = sync }, [sync])

  useEffect(() => {
    const onApplied = () => appliedListeners.current.forEach((fn) => fn())
    window.addEventListener(SYNC_EVENT, onApplied)
    return () => window.removeEventListener(SYNC_EVENT, onApplied)
  }, [])

  // 本地任意增改删（文档/文件/文件夹/错题/题库校对…）→ 标记 dirty 并防抖触发完整双向同步。
  // 这样保存后无需等待 30s 轮询即可推上云、并把云端其它设备的新版拉回本机。
  useEffect(() => {
    if (!CLOUD_AVAILABLE) return
    const schedule = () => {
      dirtyRef.current = true
      // 未登录不主动同步（queuePush 已落盘，登录后由 onAuthStateChange 补推），图标保持离线态
      if (!userRef.current) return
      setSyncPhase((phase) => (phase === 'syncing' ? phase : 'dirty'))
      if (localChangeTimerRef.current !== null) window.clearTimeout(localChangeTimerRef.current)
      localChangeTimerRef.current = window.setTimeout(() => {
        localChangeTimerRef.current = null
        void sync()
      }, LOCAL_CHANGE_DEBOUNCE_MS)
    }
    window.addEventListener(LOCAL_CHANGE_EVENT, schedule)
    return () => {
      window.removeEventListener(LOCAL_CHANGE_EVENT, schedule)
      if (localChangeTimerRef.current !== null) {
        window.clearTimeout(localChangeTimerRef.current)
        localChangeTimerRef.current = null
      }
    }
  }, [sync])

  useEffect(() => {
    if (!CLOUD_AVAILABLE) return
    const cloudPromise = getCloud()
    if (!cloudPromise) return
    let active = true
    let cleanup: (() => void) | undefined

    void cloudPromise.then(async (cloud) => {
      if (!active) return
      const restored = await restoreAuth()
      if (!active) return
      setUser(restored)
      if (restored) {
        setLastUser(restored)
        rememberUser(restored)
        setSessionExpired(false)
        setSyncError(null)
        noSessionRetryRef.current = 0
      }
      setReady(true)
      if (restored) {
        setSyncPhase('syncing')
        await sync()
      } else {
        setSyncPhase('offline')
      }

      // 多设备自动同步触发面：30s 轮询 + 切回前台 + 窗口聚焦 + 网络恢复 + 登录态变化。
      // 1s 节流避免 focus/visibilitychange 同时触发造成重复请求；网络恢复强制清节流立即同步。
      let lastTrigger = 0
      const triggerIfSignedIn = (force = false) => {
        if (!active) return
        const now = Date.now()
        if (!force && now - lastTrigger < 1000) return
        lastTrigger = now
        void cloud.auth.getSession().then(({ data }) => { if (data) void sync() })
      }

      let prevId: string | null = restored?.id ?? null
      // SIGNED_OUT 可能来自「登录回调消费瞬间的竞态」「INITIAL_SESSION 空值」「另一标签页刷新令牌」，
      // 不能直接判成过期。二次 getSession 确认确实无会话后才标记，避免"刚登录就显示登录已过期"。
      const confirmSignedOut = (expectedPrevId: string) => {
        window.setTimeout(async () => {
          if (!active) return
          try {
            const { data } = await cloud.auth.getSession()
            if (!active) return
            if (data?.user?.id) {
              // 会话其实还在（竞态/瞬时事件），恢复登录态，清除误报
              const still: SyncUser = { id: data.user.id, name: data.user.name || '用户' }
              setUser(still)
              setLastUser(still)
              rememberUser(still)
              setSessionExpired(false)
              setSyncError(null)
              noSessionRetryRef.current = 0
              prevId = still.id
              triggerIfSignedIn(true)
              return
            }
            if (prevId === expectedPrevId && !manualSignOutRef.current) setSessionExpired(true)
            prevId = null
            setSyncPhase('offline')
            setSyncError(null)
            dirtyRef.current = false
            setLastSyncedAt(null)
            setLastSyncStats(null)
          } catch {
            // 确认请求失败时保守处理：不误报过期，等下次事件/轮询再判
          }
        }, 400)
      }
      const off = cloud.auth.onAuthStateChange((event, session) => {
        if (!active) return
        const id = session?.user?.id ?? null
        if (id) {
          const nextUser: SyncUser = { id, name: session?.user?.name || '用户' }
          setUser(nextUser)
          setLastUser(nextUser)
          rememberUser(nextUser)
          setSessionExpired(false)
          noSessionRetryRef.current = 0
          manualSignOutRef.current = false
          if (id !== prevId) {
            // 本机或另一标签页新登录：立即拉取云端数据到本机
            prevId = id
            triggerIfSignedIn(true)
          }
          return
        }
        // 无 session：不同事件区别对待
        if (event === 'SIGNED_OUT') {
          if (prevId && !manualSignOutRef.current) confirmSignedOut(prevId)
          else prevId = null
        }
        // INITIAL_SESSION / TOKEN_REFRESHED 等携带 null 的事件一律忽略，不判过期，
        // 也不清空已有登录态（修复 OAuth 回调后 SDK 立即回调空 session 造成的误报）。
      })

      const timer = window.setInterval(() => triggerIfSignedIn(true), 30_000)

      // 会话保活：提前轮换刷新句柄，避免错过 SDK 默认的 90 秒续期窗口后被强制登出。
      const keepAlive = window.setInterval(async () => {
        if (!active) return
        try {
          const { data } = await cloud.auth.getSession()
          if (!data || !active) return
          if (data.expiresAt - Date.now() < KEEPALIVE_REFRESH_AHEAD_MS) {
            const res = await cloud.auth.refreshSession()
            if (res.error) console.warn('[auth] 会话保活续期失败', res.error)
          }
        } catch (err) {
          console.warn('[auth] 会话保活检查失败', err)
        }
      }, KEEPALIVE_CHECK_MS)

      const onVisible = () => {
        if (document.visibilityState === 'visible') triggerIfSignedIn()
      }
      const onFocus = () => triggerIfSignedIn()
      const onOnline = () => { flushPendingNow(); triggerIfSignedIn(true) }
      // 页面离开前把防抖队列里待推送的写入尽快同步上云，避免换设备时读到旧数据
      const onPageHide = () => flushPendingNow()

      document.addEventListener('visibilitychange', onVisible)
      window.addEventListener('focus', onFocus)
      window.addEventListener('online', onOnline)
      window.addEventListener('pagehide', onPageHide)

      cleanup = () => {
        off()
        window.clearInterval(timer)
        window.clearInterval(keepAlive)
        document.removeEventListener('visibilitychange', onVisible)
        window.removeEventListener('focus', onFocus)
        window.removeEventListener('online', onOnline)
        window.removeEventListener('pagehide', onPageHide)
      }
    }).catch(() => { if (active) setReady(true) })

    return () => {
      active = false
      cleanup?.()
      if (syncEndTimerRef.current !== null) {
        window.clearTimeout(syncEndTimerRef.current)
        syncEndTimerRef.current = null
      }
      if (syncedTimerRef.current !== null) {
        window.clearTimeout(syncedTimerRef.current)
        syncedTimerRef.current = null
      }
      if (watchdogTimerRef.current !== null) {
        window.clearTimeout(watchdogTimerRef.current)
        watchdogTimerRef.current = null
      }
    }
  }, [sync, finishSyncing])

  const signIn = useCallback(async () => {
    const error = await signInWithWechat()
    if (error) setLastResult(error)
  }, [])

  const signOut = useCallback(async () => {
    manualSignOutRef.current = true
    await cloudSignOut()
    setUser(null)
    setSessionExpired(false)
    setSyncPhase('offline')
    setSyncError(null)
    dirtyRef.current = false
    setLastSyncedAt(null)
    setLastSyncStats(null)
    setLastResult('已退出登录')
  }, [])

  const subscribeApplied = useCallback((fn: () => void) => {
    appliedListeners.current.add(fn)
    return () => { appliedListeners.current.delete(fn) }
  }, [])

  return (
    <AuthContext.Provider value={{
      available: CLOUD_AVAILABLE, user, lastUser, sessionExpired, ready, syncing, syncPhase, syncError,
      lastResult, lastSyncedAt, lastSyncStats, signIn, signOut, sync, subscribeApplied,
    }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
