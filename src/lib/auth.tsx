import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { CLOUD_AVAILABLE, getCloud } from './cloud'
import { restoreAuth, signInWithWechat, signOut as cloudSignOut, syncNow, flushPendingNow, SYNC_EVENT } from './sync'
import type { SyncUser } from './cloud'

interface AuthState {
  available: boolean
  user: SyncUser | null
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

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SyncUser | null>(null)
  const [ready, setReady] = useState(!CLOUD_AVAILABLE)
  const [syncing, setSyncing] = useState(false)
  const [lastResult, setLastResult] = useState<string | null>(null)
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null)
  const appliedListeners = useRef(new Set<() => void>())
  const syncingRef = useRef(false)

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
        setUser(id ? { id, name: session?.user?.name || '用户' } : null)
        if (id && id !== prevId) {
          // 本机或另一标签页新登录：立即拉取云端数据到本机
          prevId = id
          triggerIfSignedIn(true)
        } else if (!id) {
          prevId = null
          setLastSyncedAt(null)
        }
      })

      const timer = window.setInterval(() => triggerIfSignedIn(true), 30_000)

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
    await cloudSignOut()
    setUser(null)
    setLastSyncedAt(null)
    setLastResult('已退出登录')
  }, [])

  const subscribeApplied = useCallback((fn: () => void) => {
    appliedListeners.current.add(fn)
    return () => { appliedListeners.current.delete(fn) }
  }, [])

  return (
    <AuthContext.Provider value={{ available: CLOUD_AVAILABLE, user, ready, syncing, lastResult, lastSyncedAt, signIn, signOut, sync, subscribeApplied }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
