import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { CLOUD_AVAILABLE, getCloud } from './cloud'
import { hasResetMarker, RESET_MARKER_KEY } from './resetMarker'
import {
  acquireSession, flushPendingNow, getPendingCount, getSessionGuarded, hasStoredRefreshHandle,
  LOCAL_CHANGE_EVENT, PENDING_CHANGE_EVENT, refreshSessionGuarded, restoreAuth,
  restoreSessionFromBackup, signInWithWechat,
  signOut as cloudSignOut, SYNC_EVENT, syncNow,
} from './sync'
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
  /** 待推送队列条数（含未登录/会话不可用期间滞留的本地改动） */
  pendingCount: number
  /** 本地仍有可续期句柄、正在自动恢复云会话（区别于从未登录） */
  sessionRecovering: boolean
  signIn: () => Promise<void>
  signOut: () => Promise<void>
  sync: (manual?: boolean) => Promise<void>
  subscribeApplied: (fn: () => void) => () => void
}

const AuthContext = createContext<AuthState | null>(null)

const LAST_USER_KEY = 'xingce-last-user-v1'
/**
 * SDK 默认只在 access token 过期前 90 秒续期；设备休眠、后台挂起、网络抖动时可能错过
 * 这个窗口。这里提前 2 分钟主动轮换句柄（仍早于 SDK 的 90s 窗口，且不与之叠加），
 * 不设过长的提前量，避免频繁轮换单次有效的 refresh_token 放大跨页竞态。
 */
const KEEPALIVE_REFRESH_AHEAD_MS = 2 * 60 * 1000
const KEEPALIVE_CHECK_MS = 5 * 60 * 1000
/** 顶部同步按钮旋转动画最短展示时长，避免同步过快时一闪而过看不到旋转 */
const SYNC_SPINNER_MIN_MS = 600
/** 本地改动后触发完整双向同步的防抖时长：合并同一批连续保存（如文档块编辑） */
const LOCAL_CHANGE_DEBOUNCE_MS = 900
/** "已同步"对勾展示时长，之后回落到静止态，避免长期高亮占用视觉 */
const SYNCED_BADGE_MS = 2200
/** 同步看门狗超时：超时强制结束 syncing 状态，避免网络卡住时图标一直转圈 */
const SYNC_WATCHDOG_MS = 20_000
/** 云会话未就绪时的退避重试间隔：覆盖 SDK 续期冷却窗口，期间保持同步中不误报失败 */
const SESSION_RETRY_DELAYS_MS = [300, 700, 1500, 3000]
/**
 * 落 pending（会话/网络暂不可用）后自动补同步的间隔。
 * 必须大于退避重试总窗口，避免刚结束一轮失败就立刻重发请求、不断刷新 SDK 的 60s 冷却；
 * 又小于常规定时轮询，保证会话恢复后本地改动能较快上云而不长期滞留。
 */
const PENDING_RETRY_MS = 12_000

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
    else window.localStorage.removeItem(LAST_USER_KEY)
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
  /** 同步代次：防止上一轮延迟收尾覆盖新一轮同步状态（图标闪回/误变橙） */
  const syncGenerationRef = useRef(0)
  const syncEndTimerRef = useRef<number | null>(null)
  const syncedTimerRef = useRef<number | null>(null)
  const watchdogTimerRef = useRef<number | null>(null)
  const localChangeTimerRef = useRef<number | null>(null)
  const dirtyRef = useRef(false)
  /** 同步中发生的手动点击：结束后补跑一次，保证每次点击都有实际反馈 */
  const pendingManualRef = useRef(false)
  /** pending 态自动补同步定时器：会话/网络恢复后主动把滞留的本地改动推上云 */
  const pendingRetryTimerRef = useRef<number | null>(null)
  /** 会话恢复退避：SDK 冷却/网络抖动期间周期性强续，直到句柄被确认失效或恢复成功 */
  const recoverTimerRef = useRef<number | null>(null)
  const recoverDelayRef = useRef(3000)
  const [pendingCount, setPendingCount] = useState(getPendingCount)
  const [sessionRecovering, setSessionRecovering] = useState(false)
  const sessionRecoveringRef = useRef(false)
  useEffect(() => { sessionRecoveringRef.current = sessionRecovering }, [sessionRecovering])
  /** 最新登录态引用，供 sync 判断"未登录"是否只是刚登录的暂时现象 */
  const userRef = useRef(user)
  /** 会话过期标记引用：SDK 确认 SIGNED_OUT 后同步循环须立即停止等待 */
  const sessionExpiredRef = useRef(sessionExpired)
  /** 最近一次确认登录成功的时刻：刚登录后收到 SIGNED_OUT 多为跨页刷新竞态，须优先复核恢复 */
  const justSignedInAtRef = useRef(0)
  useEffect(() => { userRef.current = user }, [user])
  useEffect(() => { sessionExpiredRef.current = sessionExpired }, [sessionExpired])

  // 结束一次同步的 UI 状态：清除看门狗；旋转动画至少展示 SYNC_SPINNER_MIN_MS；
  // 成功→绿色对勾；失败→红色 error 态（保留原因）；会话暂未就绪→dirty 待同步（不误报失败），
  // 让用户既能看到点击有响应，又不会被 SDK 续期冷却期的空会话吓到。
  const finishSyncing = useCallback((outcome: boolean | 'pending', reason?: string, generation = syncGenerationRef.current) => {
    if (watchdogTimerRef.current !== null) {
      window.clearTimeout(watchdogTimerRef.current)
      watchdogTimerRef.current = null
    }
    const remain = Math.max(0, SYNC_SPINNER_MIN_MS - (Date.now() - syncStartRef.current))
    if (syncEndTimerRef.current !== null) window.clearTimeout(syncEndTimerRef.current)
    syncEndTimerRef.current = window.setTimeout(() => {
      syncEndTimerRef.current = null
      // 期间已经开始了新一轮同步：旧一轮的收尾不得覆盖新状态
      if (generation !== syncGenerationRef.current) return
      setSyncing(false)
      if (outcome === true) {
        setSyncError(null)
        setSyncPhase('synced')
        // 同步成功：取消任何 pending 补跑，避免成功后再多打一次云请求
        if (pendingRetryTimerRef.current !== null) {
          window.clearTimeout(pendingRetryTimerRef.current)
          pendingRetryTimerRef.current = null
        }
        if (syncedTimerRef.current !== null) window.clearTimeout(syncedTimerRef.current)
        syncedTimerRef.current = window.setTimeout(() => {
          syncedTimerRef.current = null
          // 静止态仍用 synced 表现（绿色对勾常驻），仅移除"刚刚同步"的高亮动画由 CSS 处理
        }, SYNCED_BADGE_MS)
      } else if (outcome === 'pending') {
        // 会话/网络暂时不可用：不是数据错误，保持待同步橙色脉冲，稍后自动重试
        setSyncError(null)
        setSyncPhase('dirty')
        setPendingCount(getPendingCount())
        if (reason) setLastResult(reason)
        // 关键兜底：安排一次自动补同步。会话恢复/网络恢复后无需用户手动点击，
        // 滞留的本地改动也能上云；只有仍有改动且已登录时才真正发起。
        if (pendingRetryTimerRef.current !== null) window.clearTimeout(pendingRetryTimerRef.current)
        pendingRetryTimerRef.current = window.setTimeout(() => {
          pendingRetryTimerRef.current = null
          if (dirtyRef.current && userRef.current && !sessionExpiredRef.current && !syncingRef.current) {
            void syncRef.current?.(false)
          }
        }, PENDING_RETRY_MS)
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
  const recoverSessionRef = useRef<((force?: boolean) => Promise<boolean>) | null>(null)

  const clearRecoverTimer = () => {
    if (recoverTimerRef.current !== null) {
      window.clearTimeout(recoverTimerRef.current)
      recoverTimerRef.current = null
    }
  }

  /**
   * 云会话恢复：SDK 冷却/休眠/网络抖动导致 getSession 为空时，强制续期并退避重试。
   * 只有本地 refresh 句柄被 SDK 确认清理（invalid_grant / 主动登出）才判过期要求重新登录；
   * 句柄仍在时持续恢复，恢复成功立即补跑双向同步，不让本地改动长期滞留。
   */
  const recoverSession = useCallback(async (force = false): Promise<boolean> => {
    if (!CLOUD_AVAILABLE || manualSignOutRef.current || sessionExpiredRef.current) return false
    const cloudPromise = getCloud()
    if (!cloudPromise) return false
    const cloud = await cloudPromise
    const { session } = await acquireSession(cloud)
    if (session?.user?.id) {
      clearRecoverTimer()
      recoverDelayRef.current = 3000
      const next: SyncUser = { id: session.user.id, name: session.user.name || '用户' }
      setUser(next)
      userRef.current = next
      setLastUser(next)
      rememberUser(next)
      justSignedInAtRef.current = Date.now()
      setSessionExpired(false)
      sessionExpiredRef.current = false
      setSessionRecovering(false)
      sessionRecoveringRef.current = false
      setSyncError(null)
      void syncRef.current?.(force)
      return true
    }
    if (!hasStoredRefreshHandle()) {
      clearRecoverTimer()
      recoverDelayRef.current = 3000
      setSessionRecovering(false)
      sessionRecoveringRef.current = false
      setSessionExpired(true)
      sessionExpiredRef.current = true
      setSyncPhase('offline')
      setSyncError(null)
      return false
    }
    sessionRecoveringRef.current = true
    setSessionRecovering(true)
    setSyncPhase((phase) => (phase === 'syncing' || phase === 'error' ? phase : 'dirty'))
    setLastResult(`云会话正在恢复 · ${getPendingCount()} 项改动已保存在本地`)
    const wait = recoverDelayRef.current
    recoverDelayRef.current = Math.min(30_000, wait * 2)
    clearRecoverTimer()
    recoverTimerRef.current = window.setTimeout(() => {
      recoverTimerRef.current = null
      void recoverSessionRef.current?.(false)
    }, wait)
    return false
  }, [])
  useEffect(() => { recoverSessionRef.current = recoverSession }, [recoverSession])

  const sync = useCallback(async (manual = false) => {
    if (!CLOUD_AVAILABLE) return
    // 重置流程进行中：由 CloudResetGate 独占流程，禁止常规同步并发干扰
    if (hasResetMarker()) return
    if (syncingRef.current) {
      // 同步进行中又被触发（手动点击 / 本地写入）：记下来，结束后补跑一次。
      // 关键：编辑错题会连续写 mistakes + bank 两条数据，第二条若撞上正在进行的同步
      // 就直接 return 会丢掉这次同步机会，改动滞留本地；无论 manual 与否都要排队补跑。
      pendingManualRef.current = true
      return
    }
    syncingRef.current = true
    const generation = ++syncGenerationRef.current
    syncStartRef.current = Date.now()
    setSyncing(true)
    setSyncPhase('syncing')
    // 看门狗：网络/SDK 卡住时强制结束，杜绝图标无意义地一直转圈
    watchdogTimerRef.current = window.setTimeout(() => {
      if (!syncingRef.current || generation !== syncGenerationRef.current) return
      console.warn('[auth] 同步超时，强制结束同步状态')
      syncingRef.current = false
      setLastResult('同步超时，请检查网络后重试')
      finishSyncing(false, '同步超时，请检查网络后重试', generation)
    }, SYNC_WATCHDOG_MS)

    try {
      for (let attempt = 0; attempt <= SESSION_RETRY_DELAYS_MS.length; attempt += 1) {
        if (!syncingRef.current) return
        const result = await syncNow()
        if (!syncingRef.current) return

        if (result.ok) {
          const at = Date.now()
          setLastSyncedAt(at)
          setLastSyncStats({ pushed: result.pushed, pulled: result.pulled, at })
          dirtyRef.current = false
          if (manual) setLastResult(result.message)
          syncingRef.current = false
          finishSyncing(true, undefined, generation)
          return
        }

        if (manual || !result.ok) setLastResult(result.message)

        // 会话未就绪 / 离线 ≠ 同步失败。云 SDK 续期失败后有 60s 冷却，
        // 期间 getSession 为空但凭据仍有效；旧逻辑两次 900ms 重试后报红，
        // 用户点一次同步就看到"会话尚未就绪"。现在改为退避等待并自动重试。
        const waitingForSession = result.code === 'NO_SESSION' || result.code === 'SESSION_WAITING' || result.code === 'OFFLINE'
        if (waitingForSession) {
          if ((!userRef.current && !sessionRecoveringRef.current) || sessionExpiredRef.current) {
            // 确实未登录 / SDK 已确认过期：立即回到离线态，不做无意义等待
            syncingRef.current = false
            if (watchdogTimerRef.current !== null) {
              window.clearTimeout(watchdogTimerRef.current)
              watchdogTimerRef.current = null
            }
            if (syncEndTimerRef.current !== null) window.clearTimeout(syncEndTimerRef.current)
            const remain = Math.max(0, SYNC_SPINNER_MIN_MS - (Date.now() - syncStartRef.current))
            syncEndTimerRef.current = window.setTimeout(() => {
              syncEndTimerRef.current = null
              if (generation !== syncGenerationRef.current) return
              setSyncing(false)
              setSyncPhase('offline')
              setSyncError(null)
            }, remain)
            return
          }
          if (attempt < SESSION_RETRY_DELAYS_MS.length) {
            await new Promise<void>((resolve) => { window.setTimeout(resolve, SESSION_RETRY_DELAYS_MS[attempt]) })
            continue
          }
          // 重试窗口结束仍未恢复：保留本地改动、落 dirty 待同步态，不做红色失败吓唬用户
          syncingRef.current = false
          const queued = getPendingCount()
          const detail = queued > 0 ? `${queued} 项改动` : '改动'
          const base = result.code === 'OFFLINE'
            ? '网络暂不可用'
            : '云会话暂时不可用'
          finishSyncing('pending', `${base}，${detail}已保存在本地，${PENDING_RETRY_MS / 1000} 秒后自动重试（恢复后自动同步）`, generation)
          // 同时启动会话级恢复（强制续期 + 退避），与数据层补同步双轨兜底
          if (result.code !== 'OFFLINE') void recoverSession(false)
          return
        }

        // 真实同步错误（RLS / 配额 / 字段冲突等）：红色 error 态，点击可重试
        syncingRef.current = false
        finishSyncing(false, result.message, generation)
        return
      }
    } catch (err) {
      if (syncingRef.current) {
        syncingRef.current = false
        const reason = err instanceof Error ? err.message : '同步失败'
        setLastResult(reason)
        finishSyncing(false, reason, generation)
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

  useEffect(() => {
    const onPending = () => setPendingCount(getPendingCount())
    window.addEventListener(PENDING_CHANGE_EVENT, onPending)
    return () => window.removeEventListener(PENDING_CHANGE_EVENT, onPending)
  }, [])

  // 本地任意增改删（文档/文件/文件夹/错题/题库校对…）→ 标记 dirty 并防抖触发完整双向同步。
  // 这样保存后无需等待 30s 轮询即可推上云、并把云端其它设备的新版拉回本机。
  useEffect(() => {
    if (!CLOUD_AVAILABLE) return
    if (hasResetMarker()) return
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
    // 重置流程进行中：不启动自动恢复/自动同步/保活，全部交由 CloudResetGate 接管
    if (hasResetMarker()) return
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
        userRef.current = restored
        setLastUser(restored)
        rememberUser(restored)
        justSignedInAtRef.current = Date.now()
        setSessionExpired(false)
        sessionExpiredRef.current = false
        setSyncError(null)
      }
      setReady(true)
      if (restored) {
        setSyncPhase('syncing')
        await sync()
      } else if (hasStoredRefreshHandle() && readLastUser()) {
        // 启动/休眠恢复时 SDK 续期可能暂时失败，但本地 refresh 句柄还在：
        // 不把用户打回"未登录"，进入会话恢复态并自动强续 + 补同步。
        sessionRecoveringRef.current = true
        setSessionRecovering(true)
        setSyncPhase('dirty')
        setLastResult(`云会话正在恢复 · ${getPendingCount()} 项改动已保存在本地`)
        void recoverSession(true)
      } else {
        // 之前登录过但本地已无刷新句柄：SDK 确认凭据失效（SIGNED_OUT 发生在监听器注册前），
        // 明确标记过期，提示"重新登录"而非笼统的"点击登录"，且不长期滞留"云会话暂时不可用"。
        if (readLastUser() && !manualSignOutRef.current) {
          setSessionExpired(true)
          sessionExpiredRef.current = true
        }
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
        // 不再用 getSession 结果当门禁：SDK 续期冷却期它会短暂返回空，导致自动同步
        // 整个跳过。直接交给 sync() 处理会话恢复/离线降级，保证本地改动一定被推送。
        if (sessionRecoveringRef.current && !userRef.current) void recoverSessionRef.current?.(true)
        if (userRef.current && !sessionExpiredRef.current) void sync()
      }

      let prevId: string | null = restored?.id ?? null
      if (restored) justSignedInAtRef.current = Date.now()
      // SIGNED_OUT 可能来自「跨标签页单次 refresh_token 轮换竞态」「登录回调消费瞬间的竞态」
      // 或「INITIAL_SESSION 空值」，不能直接判成过期。SDK 广播 SIGNED_OUT 时已清空本地句柄，
      // 此时裸调 getSession() 必然为 null；旧逻辑 400ms 后即判过期，会把刚登录的用户打回扫码页。
      // 改为分段复核：经 acquireSession（跨页互斥续期 + 检测其它标签页写入的新句柄）
      // 给在途续期留出恢复窗口，只有确认彻底无会话且无刷新句柄时才提示重新登录。
      const confirmSignedOut = (expectedPrevId: string) => {
        const freshLogin = Date.now() - justSignedInAtRef.current < 15_000
        const checkpoints = freshLogin ? [350, 1000, 2200, 3800] : [350, 1100, 2200]
        const check = async (index: number) => {
          if (!active || prevId !== expectedPrevId) return
          try {
            const cloud = await getCloud()
            if (!cloud || !active || prevId !== expectedPrevId) return
            const { session } = await acquireSession(cloud)
            if (!active || prevId !== expectedPrevId) return
            if (session?.user?.id) {
              // 会话其实还在（跨页轮换/瞬时事件），恢复登录态，清除误报
              const still: SyncUser = { id: session.user.id, name: session.user.name || '用户' }
              setUser(still)
              userRef.current = still
              setLastUser(still)
              rememberUser(still)
              justSignedInAtRef.current = Date.now()
              setSessionExpired(false)
              sessionExpiredRef.current = false
              setSessionRecovering(false)
              sessionRecoveringRef.current = false
              setSyncError(null)
              prevId = still.id
              triggerIfSignedIn(true)
              return
            }
            if (index < checkpoints.length - 1) {
              window.setTimeout(() => { void check(index + 1) }, Math.max(200, checkpoints[index + 1] - checkpoints[index]))
              return
            }
            // 复核结束前再给备份句柄一次续期机会：SDK abandon() 会把刚签发的主键清掉，
            // 但备份句柄可能尚未被服务端消费，能直接无损恢复，绝不能误报「已过期」。
            const healed = await restoreSessionFromBackup()
            if (healed?.user?.id && prevId === expectedPrevId) {
              const still: SyncUser = { id: healed.user.id, name: healed.user.name || '用户' }
              setUser(still)
              userRef.current = still
              setLastUser(still)
              rememberUser(still)
              justSignedInAtRef.current = Date.now()
              setSessionExpired(false)
              sessionExpiredRef.current = false
              setSessionRecovering(false)
              sessionRecoveringRef.current = false
              setSyncError(null)
              prevId = still.id
              triggerIfSignedIn(true)
              return
            }
            // 复核结束：句柄仍在（SDK 冷却/网络抖动）→ 进入会话恢复态，不打回扫码页；
            // 句柄确实已被清空 → 确认凭据失效，明确提示重新登录。
            // 期间若有新登录（prevId 已变）直接 return，绝不把新会话打回离线态。
            if (prevId === expectedPrevId && !manualSignOutRef.current) {
              if (hasStoredRefreshHandle()) {
                setSessionRecovering(true)
                sessionRecoveringRef.current = true
                setSyncPhase('dirty')
                setLastResult(`云会话正在恢复 · ${getPendingCount()} 项改动已保存在本地`)
                void recoverSessionRef.current?.(true)
              } else {
                setSessionExpired(true)
                sessionExpiredRef.current = true
                setSessionRecovering(false)
                sessionRecoveringRef.current = false
                setUser(null)
                userRef.current = null
                setSyncPhase('offline')
                setSyncError(null)
                dirtyRef.current = false
                setLastSyncedAt(null)
                setLastSyncStats(null)
              }
            }
            prevId = null
          } catch {
            // 确认请求失败时保守处理：不误报过期，等下次事件/轮询再判
          }
        }
        window.setTimeout(() => { void check(0) }, checkpoints[0])
      }
      const off = cloud.auth.onAuthStateChange((event, session) => {
        if (!active) return
        const id = session?.user?.id ?? null
        if (id) {
          const nextUser: SyncUser = { id, name: session?.user?.name || '用户' }
          setUser(nextUser)
          userRef.current = nextUser
          setLastUser(nextUser)
          rememberUser(nextUser)
          justSignedInAtRef.current = Date.now()
          setSessionExpired(false)
          sessionExpiredRef.current = false
          setSessionRecovering(false)
          sessionRecoveringRef.current = false
          clearRecoverTimer()
          recoverDelayRef.current = 3000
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
      // 关键修复：getSession 为空（冷却/网络抖动）时不再直接 return，而是强制续期并进入
      // 会话恢复退避，避免休眠或一次网络失败后会话悄悄掉线、长期停在"云会话不可用"。
      const keepAlive = window.setInterval(async () => {
        if (!active) return
        try {
          const { data } = await getSessionGuarded(cloud)
          if (!active) return
          if (!data) {
            if (userRef.current || sessionRecoveringRef.current) void recoverSessionRef.current?.(true)
            return
          }
          if (data.expiresAt - Date.now() < KEEPALIVE_REFRESH_AHEAD_MS) {
            const res = await refreshSessionGuarded(cloud)
            if (res.error) console.warn('[auth] 会话保活续期失败', res.error)
            if (!res.data && (userRef.current || sessionRecoveringRef.current)) void recoverSessionRef.current?.(true)
          }
        } catch (err) {
          console.warn('[auth] 会话保活检查失败', err)
          if (userRef.current || sessionRecoveringRef.current) void recoverSessionRef.current?.(true)
        }
      }, KEEPALIVE_CHECK_MS)

      const onVisible = () => {
        if (document.visibilityState === 'visible') {
          if (sessionRecoveringRef.current) void recoverSessionRef.current?.(true)
          triggerIfSignedIn()
        }
      }
      const onFocus = () => {
        if (sessionRecoveringRef.current) void recoverSessionRef.current?.(true)
        triggerIfSignedIn()
      }
      const onOnline = () => {
        flushPendingNow()
        if (sessionRecoveringRef.current) void recoverSessionRef.current?.(true)
        triggerIfSignedIn(true)
      }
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
      clearRecoverTimer()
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

  // 多标签页一致性：另一标签页触发了「清除本地数据」时，本页立即刷新进入重置门禁，
  // 避免旧页面用内存中的旧数据继续写缓存/推云端。重置门禁页自身不挂载本监听。
  useEffect(() => {
    if (hasResetMarker()) return
    const onStorage = (event: StorageEvent) => {
      if (event.key !== RESET_MARKER_KEY || !event.newValue) return
      try { window.location.reload() } catch { /* ignore */ }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const signIn = useCallback(async () => {
    const error = await signInWithWechat()
    if (error) setLastResult(error)
  }, [])

  const signOut = useCallback(async () => {
    manualSignOutRef.current = true
    await cloudSignOut()
    clearRecoverTimer()
    recoverDelayRef.current = 3000
    rememberUser(null)
    setLastUser(null)
    setUser(null)
    userRef.current = null
    setSessionExpired(false)
    sessionExpiredRef.current = false
    setSessionRecovering(false)
    sessionRecoveringRef.current = false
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
      lastResult, lastSyncedAt, lastSyncStats, signIn,
      pendingCount, sessionRecovering, signOut, sync, subscribeApplied,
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
