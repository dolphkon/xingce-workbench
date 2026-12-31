/**
 * imageStore.ts — 云存储服务层：图片外置到 WorkBuddy Storage 的唯一入口。
 *
 * 职责：
 *  - 上传：dataURL → Storage，返回 cloud:// 引用；失败/未登录/未开通时回退 dataURL（零丢失）
 *  - 读取：cloud:// 引用 → blob URL（鉴权通道，无签名过期问题），带缓存/并发去重/懒加载上限
 *  - 删除：按引用删 Storage 对象；失败静默（孤儿对象由下一次 GC 或手动清理兜底）
 *  - 生命周期：blob URL 引用计数 + 主动释放，杜绝长会话内存泄漏
 *
 * 关键约束（来自 SDK）：
 *  - storage 路径必须 users/<uid>/... 或 shared/<owner>/...；本项目用当前登录 uid
 *  - download(path) 每次现取 token（与 auth 保活配合），不要改用 createSignedUrl（默认仅 10s）
 *  - 只在 CLOUD_AVAILABLE 域名加载 SDK；GitHub Pages 等域名全程走 dataURL 回退
 */

import { CLOUD_AVAILABLE, getCloud } from './cloud'
import { getSessionGuarded } from './sync'
import {
  cloudRefToPath, dataUrlToBlob, isCloudRef, isDataUrl, makeCloudRef,
} from './imageRef'

/** 外置总开关：localStorage 可强制关（出问题秒级回滚到 dataURL） */
const SWITCH_KEY = 'xingce-image-storage-v1'

export function imageStorageEnabled(): boolean {
  if (!CLOUD_AVAILABLE) return false
  try {
    return window.localStorage.getItem(SWITCH_KEY) !== 'off'
  } catch {
    return true
  }
}

export function setImageStorageEnabled(on: boolean): void {
  try {
    window.localStorage.setItem(SWITCH_KEY, on ? 'on' : 'off')
  } catch {
    // localStorage 不可用时忽略（内存态仍按启用处理）
  }
}

/** 获取当前登录 uid；未登录返回 null（上传回退 dataURL） */
async function sessionUid(): Promise<string | null> {
  const promise = getCloud()
  if (!promise) return null
  try {
    const cloud = await promise
    const { data } = await getSessionGuarded(cloud)
    return data?.user?.id ?? null
  } catch {
    return null
  }
}

/* ------------------------------ 上传 ------------------------------ */

/**
 * 把一张 dataURL 外置到云端，返回可入库的字符串引用。
 * 幂等：内容 hash 作路径，同图重复上传直接复用；upsert 兜底并发首传。
 * 任何异常都回退原 dataURL —— 调用方无需 try/catch，数据永不丢。
 */
export async function storeImage(dataUrl: string): Promise<string> {
  if (!isDataUrl(dataUrl) || !imageStorageEnabled()) return dataUrl
  const uid = await sessionUid()
  if (!uid) return dataUrl
  const blob = dataUrlToBlob(dataUrl)
  if (!blob) return dataUrl
  const path = cloudRefToPath(makeCloudRef(uid, dataUrl))
  try {
    const cloud = await getCloud()!
    const bucket = cloud.storage.from()
    const { data: exists, error: exErr } = await bucket.exists(path)
    if (!exErr && !exists) {
      const up = await bucket.upload(path, blob, { contentType: blob.type || 'image/png', upsert: true })
      if (up.error) return dataUrl
    }
    return `${'cloud://'}${path}`
  } catch {
    return dataUrl
  }
}

/** 批量外置，保持顺序与长度（失败项保留原 dataURL） */
export async function storeImages(items: string[]): Promise<string[]> {
  return Promise.all(items.map((item) => storeImage(item)))
}

/* ------------------------------ 读取 ------------------------------ */

interface ResolvedEntry {
  url: string
  /** 正在使用 blob URL 的组件数；归零即 revoke */
  count: number
}

const resolved = new Map<string, ResolvedEntry>()
const inflight = new Map<string, Promise<string>>()
/** 下载失败冷却表：避免网络断开时列表反复重试打爆 SDK */
const failedUntil = new Map<string, number>()
const FAIL_COOLDOWN = 15_000

/** 同步命中缓存（渲染首帧用；未命中返回 null） */
export function cachedImageUrl(ref: string): string | null {
  return isCloudRef(ref) ? (resolved.get(ref)?.url ?? null) : null
}

/**
 * 把任意图片字符串解析成 <img src> 可直接用的地址：
 *  - data:/http(s):/blob: → 原样
 *  - cloud:// → 鉴权下载 → blob URL（缓存 + 并发去重）
 * 失败返回空串，调用方据此显示占位。
 */
export async function resolveImage(ref: string): Promise<string> {
  if (!isCloudRef(ref)) return ref
  if (!imageStorageEnabled()) return ''

  const hit = resolved.get(ref)
  if (hit) {
    hit.count += 1
    return hit.url
  }

  let pending = inflight.get(ref)
  if (!pending) {
    const until = failedUntil.get(ref) ?? 0
    if (Date.now() < until) return ''
    pending = (async () => {
      try {
        const cloud = await getCloud()
        if (!cloud) return ''
        const result = await cloud.storage.from().download(cloudRefToPath(ref))
        if (result.error || !result.data) return ''
        resolved.set(ref, { url: URL.createObjectURL(result.data), count: 0 })
        failedUntil.delete(ref)
        return resolved.get(ref)!.url
      } catch {
        failedUntil.set(ref, Date.now() + FAIL_COOLDOWN)
        return ''
      }
    })()
    inflight.set(ref, pending)
    void pending.then(() => { inflight.delete(ref) })
  }

  const url = await pending
  // 每个成功 resolve 的调用方记一次引用，与调用方 release 成对
  if (url) {
    const entry = resolved.get(ref)
    if (entry) entry.count += 1
  }
  return url
}

/**
 * 解析结果不再使用时调用一次（组件卸载 / ref 变化清理旧值）。
 * 与 resolveImage 内部的计数成对：每次成功 resolve 对应一次 release。
 * 归零时 revoke blob URL，避免长会话内存泄漏。
 */
export function releaseImage(ref: string): void {
  if (!isCloudRef(ref)) return
  const entry = resolved.get(ref)
  if (!entry) return
  entry.count = Math.max(0, entry.count - 1)
  if (entry.count === 0) {
    try { URL.revokeObjectURL(entry.url) } catch { /* 已释放 */ }
    resolved.delete(ref)
  }
}

/* ------------------------------ 删除 ------------------------------ */

/** 删除云端对象（路径来自引用）；失败静默，不影响本地删除主流程 */
export async function deleteImages(refs: string[]): Promise<void> {
  const paths = refs.filter(isCloudRef).map(cloudRefToPath)
  if (!paths.length || !imageStorageEnabled()) return
  try {
    const cloud = await getCloud()
    if (!cloud) return
    await cloud.storage.from().remove(paths)
  } catch {
    // 网络失败不阻塞；孤儿对象由下次 GC 或手动清理兜底
  }
}

/* ------------------------------ 迁移 ------------------------------ */

/**
 * 惰性迁移：把仍以 dataURL 存在的图片外置，返回新引用（失败保留原值）。
 * 迁移在后台进行，不阻塞界面；调用方拿到结果后再写回实体。
 */
export async function migrateImage(dataUrl: string): Promise<string> {
  return isDataUrl(dataUrl) ? storeImage(dataUrl) : dataUrl
}

/** 迁移回调：把外置后的实体写回（由 db 层注入，避免 imageStore 反向依赖 db 造成循环） */
type MigrateWriter = (store: string, id: string, payload: Record<string, unknown>) => Promise<void>

/**
 * 批量迁移存量图片：扫描传入的各 store 实体，把 images/materialImages 里的 dataURL
 * 外置到云端后写回。进度通过 onProgress 汇报。单个实体失败不影响其它项。
 * 幂等：已是 cloud:// 的引用原样跳过；重复执行只处理剩余 dataURL。
 */
export async function migrateAllImages(
  entries: Array<{ store: string; id: string; payload: Record<string, unknown> }>,
  writeBack: MigrateWriter,
  onProgress?: (done: number, total: number, migrated: number) => void,
): Promise<{ scanned: number; migrated: number; failed: number }> {
  let migrated = 0
  let failed = 0
  for (let i = 0; i < entries.length; i++) {
    const { store, id, payload } = entries[i]
    const next: Record<string, unknown> = { ...payload }
    let changed = false
    for (const field of ['images', 'materialImages']) {
      const arr = next[field]
      if (!Array.isArray(arr) || !arr.some(isDataUrl)) continue
      const converted = await Promise.all(arr.map((item) => migrateImage(String(item ?? ''))))
      if (converted.some((v, k) => v !== arr[k])) {
        next[field] = converted
        changed = true
      }
    }
    if (changed) {
      try {
        await writeBack(store, id, next)
        migrated += 1
      } catch {
        failed += 1
      }
    }
    onProgress?.(i + 1, entries.length, migrated)
  }
  return { scanned: entries.length, migrated, failed }
}
