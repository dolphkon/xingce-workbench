/**
 * resetMarker.ts — 「清除本地数据并同步云端最新数据」流程的状态标记与存储范围判定。
 *
 * 为什么标记要独立成模块：sync.ts / auth.tsx 都要在启动或写入时判断"当前是否处于重置流程"，
 * 而 localReset.ts 又要反过来调用 sync.ts 的拉取能力，拆出零依赖的标记模块避免循环依赖。
 *
 * 标记存在 localStorage，并且**不会被清除流程本身删除**：它必须跨页面刷新、跨微信 OAuth
 * 跳转存活，直到用户点击「进入应用」或流程全部完成才移除。这样任何时刻页面崩溃/刷新后
 * 重新进入，都能识别出"本地数据已清空但云端尚未恢复完成"的中间态并继续阻断，避免半同步。
 */
export const RESET_MARKER_KEY = 'xingce-cloud-reset-v1'

export type ResetPhase = 'clearing' | 'awaiting-login' | 'syncing' | 'error' | 'done'
export type ResetErrorStage = 'clear' | 'login' | 'pull'

export interface ResetMarker {
  phase: ResetPhase
  /** 流程开始时间（跨刷新保持不变，便于 UI 展示与幂等判断） */
  startedAt: number
  updatedAt: number
  /** 失败发生在哪一步：清本地 / 确认登录 / 拉取云端 */
  stage?: ResetErrorStage
  error?: string
  user?: { id: string; name?: string }
  pulled?: number
  removed?: number
  message?: string
  completedAt?: number
}

/** 本项目在 localStorage 的键前缀（含云 SDK 的会话/PKCE 等全部键）；重置标记本身除外 */
export function shouldRemoveLocalKey(key: string): boolean {
  if (!key || key === RESET_MARKER_KEY) return false
  return key.startsWith('xingce-') || key.startsWith('workbuddy-cloud.')
}

/** 本项目在 sessionStorage 的键前缀（含 SDK PKCE 临时句柄） */
export function shouldRemoveSessionKey(key: string): boolean {
  if (!key) return false
  return key.startsWith('xingce-') || key.startsWith('workbuddy-cloud.')
}

/** 需要删除的 IndexedDB 数据库名前缀（当前项目所有本地库） */
export const PROJECT_DB_PREFIX = 'xingce-'
/** 明确枚举的本地库名（indexedDB.databases() 不可用时的兜底） */
export const PROJECT_DB_NAMES = ['xingce-workbench', 'xingce-obsidian-sync']

function storageOrNull(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

export function readResetMarker(): ResetMarker | null {
  const storage = storageOrNull()
  if (!storage) return null
  try {
    const raw = storage.getItem(RESET_MARKER_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<ResetMarker>
    if (!parsed || typeof parsed !== 'object') return null
    const phases: ResetPhase[] = ['clearing', 'awaiting-login', 'syncing', 'error', 'done']
    if (!phases.includes(parsed.phase as ResetPhase)) return null
    return {
      ...parsed,
      phase: parsed.phase as ResetPhase,
      startedAt: typeof parsed.startedAt === 'number' ? parsed.startedAt : Date.now(),
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    }
  } catch {
    return null
  }
}

export function writeResetMarker(marker: ResetMarker): void {
  const storage = storageOrNull()
  if (!storage) return
  try {
    storage.setItem(RESET_MARKER_KEY, JSON.stringify(marker))
  } catch {
    // 存储不可用时无法持久化流程状态；当前页面仍可由 React 状态继续驱动
  }
}

export function clearResetMarker(): void {
  const storage = storageOrNull()
  if (!storage) return
  try {
    storage.removeItem(RESET_MARKER_KEY)
  } catch {
    // 忽略
  }
}

export function hasResetMarker(): boolean {
  return readResetMarker() !== null
}
