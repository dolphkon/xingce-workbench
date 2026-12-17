/**
 * syncSource.ts — 云同步「本地数据源」组装的纯函数（零浏览器依赖，可独立回归测试）。
 *
 * 背景：题库含大图时超过 localStorage 配额，db.ts 的 persistCache 会降级写「无图精简版」
 * （images 剥成 ['']、带 cacheLite 标记），IndexedDB 才是完整真源。同步源必须优先用
 * IndexedDB 完整数据，否则会把无图版推上云、导致多设备间图片丢失。
 */

export interface LocalEntry { payload: Record<string, unknown>; updatedAt: number }

/**
 * 由「完整数据 + 缓存兜底 + 墓碑」组装某 store 的同步条目。
 * - full 来自 IndexedDB（含 images/materialHtml 大图真源），fallback 来自 localStorage 精简缓存。
 * - full 优先；仅当 full 缺某 id（IndexedDB 读超时/禁用）才用 fallback 兜底。
 * - 写出的 payload 剔除内部 cacheLite 标记，避免降级标记被同步到其它设备。
 * - 墓碑以空 payload 标记，供 mergeStores 识别为删除并推到云端。
 */
/**
 * 条目是否携带「真实图片」（dataURL）。仅认 data: 前缀，空串/占位不算。
 * 用于识别 localStorage 降级缓存产生的 images:[''] 无图版。
 */
export function hasRealImage(payload: Record<string, unknown> | undefined): boolean {
  if (!payload || typeof payload !== 'object') return false
  // 图片「有值」判据：dataURL（历史/回退）或 cloud:// 引用（外置到 Storage）都算真实图片。
  // 外置后 payload 只留指针不含 base64，若仍只认 data: 会把云端有图误判为无图精简版，反复重推。
  // 注意保留原有 data: 前缀判据（不收窄成 data:image），兼容历史数据与既有测试约定。
  const isImage = (x: unknown) => typeof x === 'string' && (x.indexOf('data:') === 0 || x.indexOf('cloud://') === 0)
  const imgs = payload.images
  if (Array.isArray(imgs) && imgs.some(isImage)) return true
  const mats = payload.materialImages
  if (Array.isArray(mats) && mats.some(isImage)) return true
  for (const key of ['materialHtml', 'material', 'analysisHtml', 'notes']) {
    const val = payload[key]
    if (typeof val === 'string' && (val.indexOf('data:image') >= 0 || val.indexOf('cloud://') >= 0)) return true
  }
  return false
}

export interface ImageSyncPush<S> {
  store: S
  item_id: string
  payload: Record<string, unknown>
  updatedAt: number
  deleted: boolean
}
export interface ImageSyncApply<S> {
  store: S
  item: Record<string, unknown> | null
  deleteId: string | null
}

/**
 * 图片优先校正：本地携带真实图片、云端却是无图精简版时，强制「推本地、挡远端」。
 *
 * 修复存量问题：过去 syncNow 用 localStorage 精简缓存作同步源，把无图版推上云；
 * 即便修好同步源，本地有图版与云端无图版 updatedAt 相同，mergeStores 也不会重推，
 * 导致跨设备图片永久缺失。这里让真实图片成为比时间戳更高优先级的判据。
 * 返回被提升的条目数，供同步结果提示使用。
 */
export function reconcileImageSync<S extends string>(
  local: Map<S, Map<string, LocalEntry>>,
  remote: Map<S, Map<string, LocalEntry>>,
  pushes: ImageSyncPush<S>[],
  applies: ImageSyncApply<S>[],
): { pushes: ImageSyncPush<S>[]; applies: ImageSyncApply<S>[]; promoted: number } {
  const pushKeys = new Set(pushes.map((p) => `${p.store}\u0000${p.item_id}`))
  let promoted = 0
  local.forEach((localMap, store) => {
    const remoteMap = remote.get(store)
    localMap.forEach((entry, id) => {
      if (!hasRealImage(entry.payload)) return
      const remoteEntry = remoteMap?.get(id)
      if (hasRealImage(remoteEntry?.payload)) return // 云端也含图，交给时间戳逻辑
      const key = `${store}\u0000${id}`
      // 挡掉「用云端无图版覆盖本地有图版」的应用项
      for (let i = applies.length - 1; i >= 0; i--) {
        const a = applies[i]
        const itemId = a.deleteId ?? String(a.item?.id ?? '')
        if (a.store === store && itemId === id) applies.splice(i, 1)
      }
      if (!pushKeys.has(key)) {
        pushes.push({ store, item_id: id, payload: entry.payload, updatedAt: entry.updatedAt, deleted: false })
        pushKeys.add(key)
        promoted++
      }
    })
  })
  return { pushes, applies, promoted }
}

export function buildSyncEntries(
  full: unknown[],
  fallback: unknown[],
  deleted: Iterable<string>,
): Map<string, LocalEntry> {
  const map = new Map<string, LocalEntry>()
  const add = (item: unknown) => {
    const raw = item as Record<string, unknown>
    const id = String(raw.id ?? '')
    if (!id) return
    let payload = raw
    if (raw.cacheLite) {
      const copy = { ...raw }
      delete copy.cacheLite
      payload = copy
    }
    map.set(id, { payload, updatedAt: Number(raw.updatedAt ?? 0) })
  }
  fallback.forEach(add) // 先写兜底（精简版），full 随后覆盖
  full.forEach(add)
  for (const id of deleted) {
    map.set(id, { payload: {}, updatedAt: 0 })
  }
  return map
}
