/**
 * localReset.ts — 「清除本地数据并重新登录 → 从云端覆盖恢复」流程编排。
 *
 * 完整链路（每一步状态都落在 resetMarker，刷新/OAuth 跳转/崩溃后可续跑）：
 *   1. 设置页确认 → startLocalReset() 写入 clearing 标记并刷新页面（让上一页所有模块内存态、
 *      IndexedDB 连接、缓存全部释放，避免旧数据被内存态回写）
 *   2. 刷新后的页面由 CloudResetGate 接管：clearProjectLocalData() 只清理本项目数据
 *      （localStorage/sessionStorage 的 xingce-* 与 workbuddy-cloud.*、项目 IndexedDB、项目 Cache Storage），
 *      不动其他站点数据，也不动云端
 *   3. 进入 awaiting-login：界面锁定并引导微信重新登录；OAuth 回跳后自动 restoreAuth()
 *   4. 登录成功 → pullCloudOverwrite()：先完整拉取云端行，再硬清本地并逐条覆盖写入
 *   5. 任一环节失败都停在 error 态（应用保持锁定）并可重试；只有全部成功后才进入 done
 *
 * 一致性保障：
 *   - 清空后、覆盖完成前 App 不渲染（main.tsx 用 Root 分流），启动种子/自动同步等写入不会发生
 *   - sync.ts / auth.tsx 在标记存在时拒绝推送与自动同步；其他已打开标签页收到标记会刷新进入门禁
 *   - 覆盖写入在 pauseSync() 下完成，不会把刚落地的云端数据又推回云端
 */
import { clearResetMarker, PROJECT_DB_NAMES, PROJECT_DB_PREFIX, readResetMarker, shouldRemoveLocalKey, shouldRemoveSessionKey, writeResetMarker, type ResetMarker } from './resetMarker'
import { pullCloudOverwrite, restoreAuth } from './sync'

const RESET_FLOW_LOCK = 'xingce-cloud-reset-flow'
const DB_DELETE_TIMEOUT_MS = 3000

function now(): number {
  return Date.now()
}

function errorText(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message
  if (typeof err === 'string' && err) return err
  return fallback
}

/** 面板里点击「清除并重新登录」：写入 clearing 标记后整页刷新，由 CloudResetGate 接管后续流程 */
export function startLocalReset(): void {
  const existing = readResetMarker()
  const at = now()
  writeResetMarker({ phase: 'clearing', startedAt: existing?.startedAt ?? at, updatedAt: at })
  window.location.reload()
}

/** 跨标签页串行化重置流程：避免两个标签页同时清库/同时覆盖 */
export async function withResetFlowLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = (navigator as Navigator & {
    locks?: { request: (name: string, callback: () => Promise<T>) => Promise<T> }
  }).locks
  if (locks?.request) return await locks.request(RESET_FLOW_LOCK, fn)
  return await fn()
}

function deleteDatabase(idb: IDBFactory, name: string): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false
    let timer: number | null = null
    const done = (ok: boolean) => {
      if (settled) return
      settled = true
      if (timer !== null) clearTimeout(timer)
      resolve(ok)
    }
    try {
      const request = idb.deleteDatabase(name)
      request.onsuccess = () => done(true)
      request.onerror = () => done(false)
      request.onblocked = () => {
        // 其他标签页仍占用连接：等待其释放，超时后按未删除处理（覆盖写入阶段会再清空各 store）
        if (timer === null) timer = window.setTimeout(() => done(false), DB_DELETE_TIMEOUT_MS)
      }
      timer = window.setTimeout(() => done(false), DB_DELETE_TIMEOUT_MS)
    } catch {
      done(false)
    }
  })
}

async function deleteProjectDatabases(warnings: string[]): Promise<string[]> {
  const deleted: string[] = []
  const idb = typeof indexedDB !== 'undefined' ? indexedDB : null
  if (!idb) return deleted
  let names: string[] = [...PROJECT_DB_NAMES]
  try {
    const factory = idb as IDBFactory & { databases?: () => Promise<Array<{ name?: string }>> }
    if (typeof factory.databases === 'function') {
      const list = await factory.databases()
      const found = list.map((item) => item.name || '').filter((name) => name.startsWith(PROJECT_DB_PREFIX))
      names = Array.from(new Set([...names, ...found]))
    }
  } catch {
    // databases() 不可用：用明确枚举的库名兜底
  }
  for (const name of names) {
    const ok = await deleteDatabase(idb, name)
    if (ok) deleted.push(name)
    else warnings.push(`数据库 ${name} 暂未删除（可能被其他标签页占用，恢复阶段会清空其内容）`)
  }
  return deleted
}

async function deleteProjectCaches(warnings: string[]): Promise<void> {
  try {
    if (typeof caches === 'undefined') return
    const keys = await caches.keys()
    for (const key of keys) {
      if (key.startsWith('xingce')) await caches.delete(key)
    }
  } catch {
    warnings.push('Cache Storage 清理未完成')
  }
}

export interface ClearLocalResult {
  localKeys: number
  sessionKeys: number
  databases: string[]
  warnings: string[]
}

/**
 * 仅清理当前站点下「行测工作台」相关数据：
 *  - localStorage：xingce-*（业务缓存/设置/墓碑/待推送队列等）与 workbuddy-cloud.*（登录会话）
 *  - sessionStorage：xingce-* 与 workbuddy-cloud.*（PKCE/剪贴板缓存等）
 *  - IndexedDB：xingce-* 项目数据库（主库 + Obsidian 句柄库）
 *  - Cache Storage：xingce* 命名的缓存
 * 重置流程标记 xingce-cloud-reset-v1 保留，其他键与云端数据一律不碰。
 */
export async function clearProjectLocalData(): Promise<ClearLocalResult> {
  const warnings: string[] = []
  let localKeys = 0
  let sessionKeys = 0

  const localRemove: string[] = []
  for (let i = 0; i < window.localStorage.length; i += 1) {
    const key = window.localStorage.key(i)
    if (key && shouldRemoveLocalKey(key)) localRemove.push(key)
  }
  for (const key of localRemove) {
    window.localStorage.removeItem(key)
    localKeys += 1
  }

  try {
    const sessionRemove: string[] = []
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const key = window.sessionStorage.key(i)
      if (key && shouldRemoveSessionKey(key)) sessionRemove.push(key)
    }
    for (const key of sessionRemove) {
      window.sessionStorage.removeItem(key)
      sessionKeys += 1
    }
  } catch {
    warnings.push('sessionStorage 清理未完成')
  }

  // 门禁页不会打开数据库连接（App 未渲染），直接删除项目 IndexedDB；
  // 其他标签页若暂未释放连接，deleteDatabase 会等待并在超时后记为警告（恢复阶段会再清空各 store）
  const databases = await deleteProjectDatabases(warnings)
  await deleteProjectCaches(warnings)
  return { localKeys, sessionKeys, databases, warnings }
}

/** 步骤一：清除本地数据 → 进入等待重新登录态 */
export async function runClearPhase(): Promise<ResetMarker> {
  const existing = readResetMarker()
  const startedAt = existing?.startedAt ?? now()
  const clearing: ResetMarker = { phase: 'clearing', startedAt, updatedAt: now() }
  writeResetMarker(clearing)
  try {
    await clearProjectLocalData()
    const next: ResetMarker = { phase: 'awaiting-login', startedAt, updatedAt: now() }
    writeResetMarker(next)
    return next
  } catch (err) {
    const next: ResetMarker = {
      phase: 'error', stage: 'clear', startedAt, updatedAt: now(),
      error: errorText(err, '清除本地数据失败'),
    }
    writeResetMarker(next)
    return next
  }
}

function failMarker(startedAt: number, stage: NonNullable<ResetMarker['stage']>, error: string, user?: ResetMarker['user']): ResetMarker {
  const next: ResetMarker = { phase: 'error', stage, startedAt, updatedAt: now(), error, user }
  writeResetMarker(next)
  return next
}

/**
 * 步骤二+三：确认登录（处理 OAuth 回调/恢复会话）→ 从云端覆盖拉取。
 * 任何失败都不会留下半同步数据：fetch 失败时本地仍是干净的已清除状态；
 * reset+apply 阶段失败时保留 error 标记并允许整段重试（重试会先硬清再重放云端行）。
 */
export async function runCloudRestorePhase(): Promise<ResetMarker> {
  const existing = readResetMarker()
  const startedAt = existing?.startedAt ?? now()
  let user: { id: string; name?: string } | null = existing?.user ?? null
  writeResetMarker({ phase: 'syncing', startedAt, updatedAt: now(), user: user ?? undefined })

  try {
    const restored = await restoreAuth()
    if (restored?.id) {
      user = { id: restored.id, name: restored.name }
    } else if (!user) {
      const next: ResetMarker = {
        phase: 'awaiting-login', startedAt, updatedAt: now(),
        error: '登录尚未完成，请点击下方按钮使用微信登录',
      }
      writeResetMarker(next)
      return next
    }
  } catch (err) {
    return failMarker(startedAt, 'login', `确认登录状态失败：${errorText(err, '未知错误')}`, user ?? undefined)
  }

  writeResetMarker({ phase: 'syncing', startedAt, updatedAt: now(), user: user ?? undefined })
  const result = await pullCloudOverwrite()
  if (result.ok) {
    const at = now()
    const next: ResetMarker = {
      phase: 'done', startedAt, updatedAt: at, completedAt: at,
      user: user ?? undefined,
      pulled: result.pulled, removed: result.removed, message: result.message,
    }
    writeResetMarker(next)
    return next
  }
  if (result.code === 'NO_SESSION') {
    const next: ResetMarker = {
      phase: 'awaiting-login', startedAt, updatedAt: now(),
      user: user ?? undefined,
      error: '云登录已失效，请重新微信登录',
    }
    writeResetMarker(next)
    return next
  }
  return failMarker(startedAt, 'pull', result.message, user ?? undefined)
}

/** 完成态点击「进入应用」：移除标记并回到首页，整页重新加载按正常流程启动（此时已登录、数据已就绪） */
export function enterAfterReset(): void {
  clearResetMarker()
  const url = new URL(window.location.href)
  for (const key of ['code', 'state', 'provider']) url.searchParams.delete(key)
  // 只改 hash 不会触发整页刷新，而 Root 的门禁分流在首次渲染时已确定：先改地址再强制 reload
  window.history.replaceState(null, '', `${url.pathname}${url.search}#/`)
  window.location.reload()
}

/** 供 UI 展示清理范围数字（调试/测试用，不参与核心逻辑） */
export const RESET_PROJECT_STORE_COUNT = 9
