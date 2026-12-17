import type { StoreName } from './db'

type SyncHook = (store: StoreName, id: string, payload: Record<string, unknown> | null, updatedAt: number) => void

const hooks = new Set<SyncHook>()
let paused = false

/**
 * 本地变更事件：数据层发生任何真实增改删（非云端落地）时派发。
 * auth 层订阅后防抖触发一次完整双向同步（推+拉），使文档/文件/文件夹/错题/题库校对
 * 的保存都能自动同步到其它设备，无需等待 30s 轮询。pauseSync 期间不派发，避免把
 * 刚从云端拉下来的数据又当成"本地改动"触发回环同步。
 */
export const LOCAL_CHANGE_EVENT = 'xingce-local-change'

/** 注册一个写入钩子，返回取消注册函数。多个同步后端可同时监听同一份本地写入。 */
export function addSyncHook(fn: SyncHook): () => void {
  hooks.add(fn)
  return () => { hooks.delete(fn) }
}

/** 兼容旧调用：清空后设置唯一钩子 */
export function setSyncHook(fn: SyncHook | null): void {
  hooks.clear()
  if (fn) hooks.add(fn)
}

/** 应用远端数据时暂停推送，避免把刚拉下来的数据又推回去 */
export function pauseSync(): void { paused = true }
export function resumeSync(): void { paused = false }

export function notifySync(store: StoreName, id: string, payload: Record<string, unknown> | null, updatedAt: number): void {
  if (paused) return
  hooks.forEach((hook) => {
    try {
      hook(store, id, payload, updatedAt)
    } catch {
      // 单个后端失败不应影响其它后端或正常写入
    }
  })
  // 通知 UI 层"本地有新改动"，由 auth 防抖合并成一次完整双向同步。
  // 异步派发，避免与调用方同一 tick 内的批量写入产生多次无效同步。
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LOCAL_CHANGE_EVENT, { detail: { store, id } }))
  }
}
