import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { CLOUD_AVAILABLE, getCloud } from './cloud'
import { restoreAuth, signInWithWechat, signOut as cloudSignOut, syncNow, flushPendingNow, SYNC_EVENT } from './sync'
import type { SyncUser } from './cloud'

interface AuthState {
  available: boolean
  user: SyncUser | null
  /** 上次成功登录的用户（仅用于文案提示，不代表当前有有效会话） */
  lastUser: SyncUser | null
  /** 会话是否因令牌过期被 SDK 清理（区别于「从未登录」） */
  sessionExpired: boolean
  ready: boolean
  syncing: boolean
  lastResult: string | null
  lastSyncedAt: number | null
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
  const [lastResult, setLastResult] = useState<string | null>(null)
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null)
  const appliedListeners = useRef(new Set<() => void>())
  const syncingRef = useRef(false)
  const manualSignOutRef = useRef(false)

  const sync = useCallback(async (manual = false) => {
    if (!CLOUD_AVAILABLE || syncingRef.current) return
    syncingRef.current = true
    setSyncing(true)
    try {
      const result = await syncNow()
      if (result.ok) setLastSyncedAt(Date.now())
      if (manual || !result.ok) setLastResult(result.message)
    } finally {
      syncingRef.current = false
      setSyncing(false)
    }
  }, [])

  useEffect(() => {
    const onApplied = () => appliedListeners.current.forEach((fn) => fn())
    window.addEventListener(SYNC_EVENT, onApplied)
    return () => window.removeEventListener(SYNC_EVENT, onApplied)
  }, [])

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
      }
      setReady(true)
      if (restored) {
        syncingRef.current = true
        setSyncing(true)
        try {
          const result = await syncNow()
          setLastResult(result.message)
          if (result.ok) setLastSyncedAt(Date.now())
        } finally {
          syncingRef.current = false
          setSyncing(false)
        }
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
      const off = cloud.auth.onAuthStateChange((_event, session) => {
        if (!active) return
        const id = session?.user?.id ?? null
        const nextUser = id ? { id, name: session?.user?.name || '用户' } : null
        setUser(nextUser)
        if (nextUser) {
          setLastUser(nextUser)
          rememberUser(nextUser)
          setSessionExpired(false)
          manualSignOutRef.current = false
        }
        if (id && id !== prevId) {
          // 本机或另一标签页新登录：立即拉取云端数据到本机
          prevId = id
          triggerIfSignedIn(true)
        } else if (!id) {
          // 从「已登录」变为「无会话」= 令牌过期被 SDK 清理；用户主动点退出不算过期。
          if (prevId && !manualSignOutRef.current) setSessionExpired(true)
          prevId = null
          setLastSyncedAt(null)
        }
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
    }
  }, [sync])

  const signIn = useCallback(async () => {
    const error = await signInWithWechat()
    if (error) setLastResult(error)
  }, [])

  const signOut = useCallback(async () => {
    manualSignOutRef.current = true
    await cloudSignOut()
    setUser(null)
    setSessionExpired(false)
    setLastSyncedAt(null)
    setLastResult('已退出登录')
  }, [])

  const subscribeApplied = useCallback((fn: () => void) => {
    appliedListeners.current.add(fn)
    return () => { appliedListeners.current.delete(fn) }
  }, [])

  return (
    <AuthContext.Provider value={{
      available: CLOUD_AVAILABLE, user, lastUser, sessionExpired, ready, syncing,
      lastResult, lastSyncedAt, signIn, signOut, sync, subscribeApplied,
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
