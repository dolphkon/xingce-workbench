import {
  listAll, put as dbPut, remove as dbRemove,
  type EntityMap, type StoreName,
} from './db'
import {
  cachePlan, deletePlan, loadPlans, normalizePlan, readTombstones as plansTombstones,
} from './plans'
import type { BackupData, StudyPlan } from '../types'
import { buildSyncEntries } from './syncSource'

export { buildSyncEntries } from './syncSource'
export type { LocalEntry } from './syncSource'
import type { LocalEntry } from './syncSource'

export const STORES: StoreName[] = ['mistakes', 'docs', 'mothers', 'plans', 'categories', 'folders', 'papers', 'practiceRecords', 'bank']

/** 同步事件：数据层应用了远端数据后通知界面刷新 */
export const SYNC_EVENT = 'xingce-sync-applied'
export function emitSyncApplied(): void {
  window.dispatchEvent(new Event(SYNC_EVENT))
}

export function readDeleted(store: StoreName): Set<string> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(`xingce-deleted-v1-${store}`) ?? '[]')
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

/**
 * 从各 store 的本地数据收集同步条目。
 *
 * 同步源必须是 IndexedDB 完整数据（listAll 内部已做「IndexedDB 真源 + localStorage 精简缓存」
 * 合并，大图不丢），不能再直接读 readCachedAll——后者在题库含图超 localStorage 配额时会被
 * 降级成 images:[''] 的无图版，导致题库图片上云丢失、多设备间图片不一致。
 */
export async function collectLocal(): Promise<Map<StoreName, Map<string, LocalEntry>>> {
  const result = new Map<StoreName, Map<string, LocalEntry>>()
  const [plans, plansDeleted] = await Promise.all([loadPlans(), Promise.resolve(plansTombstones())])

  // 一次性并发读取所有 store 的完整数据（IndexedDB 真源，含大图）
  const dataStores = STORES.filter((s) => s !== 'plans') as StoreName[]
  const fullLists = await Promise.all(dataStores.map((store) => listAll(store)))

  dataStores.forEach((store, i) => {
    // readDeleted 读的是删除墓碑；缓存兜底仅在 IndexedDB 完全不可用时由 listAll 内部处理，
    // 这里 fallback 传空数组——listAll 返回值本身已包含缓存兜底，避免无图精简版二次混入。
    result.set(store, buildSyncEntries(fullLists[i], [], readDeleted(store)))
  })
  // 学习计划走独立存储（localStorage），无 IndexedDB 镜像
  result.set('plans', buildSyncEntries(plans, [], new Set(plansDeleted)))
  return result
}

export type ApplyEntry = { store: StoreName; item: Record<string, unknown> | null; deleteId: string | null }

/** 把远端数据写入本地：普通 store 用 put/remove，plans 用独立存储 */
export async function applyLocal(applies: ApplyEntry[]): Promise<void> {
  const groups = new Map<StoreName, ApplyEntry[]>()
  applies.forEach((entry) => {
    if (!groups.has(entry.store)) groups.set(entry.store, [])
    groups.get(entry.store)!.push(entry)
  })
  await Promise.all(Array.from(groups.entries()).map(async ([store, entries]) => {
    await Promise.all(entries.map(async (entry) => {
      if (store === 'plans') {
        if (entry.deleteId) await deletePlan(entry.deleteId)
        else if (entry.item) cachePlan(normalizePlan(entry.item as unknown as StudyPlan))
        return
      }
      if (entry.deleteId) await dbRemove(store, entry.deleteId)
      else if (entry.item) await dbPut(store, entry.item as unknown as EntityMap[typeof store])
    }))
  }))
}

/** 通用双向合并：本地 local 与远端 remote 按 updatedAt 取新，删除优先。返回需上传项与需落地项。 */
export interface PushEntry {
  store: StoreName
  item_id: string
  payload: Record<string, unknown>
  updatedAt: number
  deleted: boolean
}

export function mergeStores(
  local: Map<StoreName, Map<string, LocalEntry>>,
  remote: Map<StoreName, Map<string, LocalEntry>>,
): { pushes: PushEntry[]; applies: ApplyEntry[]; pulled: number } {
  const pushes: PushEntry[] = []
  const applies: ApplyEntry[] = []
  let pulled = 0

  STORES.forEach((store) => {
    const localMap = local.get(store)!
    const remoteMap = remote.get(store) ?? new Map()
    const ids = new Set([...localMap.keys(), ...remoteMap.keys()])
    ids.forEach((id) => {
      const localEntry = localMap.get(id)
      const remoteEntry = remoteMap.get(id)
      const localDeleted = Boolean(localEntry && Object.keys(localEntry.payload).length === 0)
      const localTime = localEntry?.updatedAt ?? 0
      const remoteTime = remoteEntry?.updatedAt ?? 0
      const remoteDeleted = Boolean(remoteEntry && Object.keys(remoteEntry.payload).length === 0)

      if (remoteDeleted) {
        if (localEntry && !localDeleted && localTime > remoteTime) {
          pushes.push({ store, item_id: id, payload: localEntry.payload, updatedAt: localTime, deleted: false })
        } else if (localEntry && !localDeleted) {
          applies.push({ store, item: null, deleteId: id })
          pulled += 1
        }
        return
      }
      if (localDeleted) {
        if (!remoteEntry || !remoteDeleted) {
          // 墓碑时间戳须严格大于远端更新时间，避免时钟偏差导致删除与编辑同时间戳分歧
          pushes.push({ store, item_id: id, payload: {}, updatedAt: Math.max(Date.now(), remoteTime + 1), deleted: true })
        }
        return
      }
      if (!localEntry && remoteEntry) {
        applies.push({ store, item: remoteEntry.payload, deleteId: null })
        pulled += 1
        return
      }
      if (localEntry && !remoteEntry) {
        pushes.push({ store, item_id: id, payload: localEntry.payload, updatedAt: localTime, deleted: false })
        return
      }
      if (localEntry && remoteEntry && localTime > remoteTime) {
        pushes.push({ store, item_id: id, payload: localEntry.payload, updatedAt: localTime, deleted: false })
      } else if (localEntry && remoteEntry && remoteTime > localTime) {
        applies.push({ store, item: remoteEntry.payload, deleteId: null })
        pulled += 1
      }
    })
  })
  return { pushes, applies, pulled }
}

export interface Snapshot {
  version: 1
  exportedAt: number
  stores: Record<string, Record<string, LocalEntry>>
  deleted: Record<string, string[]>
}

export async function buildSnapshot(): Promise<Snapshot> {
  const data: BackupData = {
    version: 2,
    exportedAt: Date.now(),
    mistakes: await listAll('mistakes'),
    docs: await listAll('docs'),
    mothers: await listAll('mothers'),
    plans: await loadPlans(),
    categories: await listAll('categories'),
    folders: await listAll('folders'),
    papers: await listAll('papers'),
    practiceRecords: await listAll('practiceRecords'),
    bank: await listAll('bank'),
  }
  const stores: Record<string, Record<string, LocalEntry>> = {}
  STORES.forEach((store) => {
    const map: Record<string, LocalEntry> = {}
    const items = (data[store] ?? []) as unknown as Array<Record<string, unknown>>
    items.forEach((item) => {
      const id = String(item.id ?? '')
      if (id) map[id] = { payload: item, updatedAt: Number(item.updatedAt ?? 0) }
    })
    stores[store] = map
  })
  const deleted: Record<string, string[]> = {}
  STORES.forEach((store) => { deleted[store] = Array.from(readDeleted(store)) })
  deleted.plans = Array.from(new Set([...deleted.plans, ...plansTombstones()]))
  return { version: 1, exportedAt: Date.now(), stores, deleted }
}
