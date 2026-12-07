import { listAll, put, type StoreName } from './db'
import { ALL_STORES, LOCAL_OWNER } from './owner'

/** 标记迁移已完成的 localStorage key；失败时下次启动重跑（函数幂等） */
export const OWNER_MIGRATED_KEY = 'xingce-owner-migrated'

/** 每批写入条数，避免一次性触发过多同步事件 */
const BATCH_SIZE = 20

/**
 * 幂等：只给 owner 为空的记录补 LOCAL_OWNER，不动已有值。
 * 关键：用展开运算符保留 images/materialHtml 等原字段，
 * 否则含图记录被精简版覆盖会重现「有题无图」。
 */
export async function migrateOwner(): Promise<number> {
  let patched = 0
  for (const store of ALL_STORES as readonly StoreName[]) {
    const items = await listAll(store)
    const targets = items.filter((item) => !(item as { owner?: string }).owner)
    for (let i = 0; i < targets.length; i += BATCH_SIZE) {
      const batch = targets.slice(i, i + BATCH_SIZE)
      await Promise.all(batch.map((item) =>
        put(store, { ...item, owner: LOCAL_OWNER } as typeof item),
      ))
      patched += batch.length
    }
  }
  return patched
}

/** 启动接入：已完成则跳过；完成后打标记，失败静默（下次重试） */
export async function migrateOwnerOnBoot(): Promise<void> {
  try {
    if (window.localStorage.getItem(OWNER_MIGRATED_KEY) === 'v1') return
    await migrateOwner()
    window.localStorage.setItem(OWNER_MIGRATED_KEY, 'v1')
  } catch {
    // 存储不可用时忽略，下次启动重试
  }
}
