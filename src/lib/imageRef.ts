/**
 * imageRef.ts — 云存储图片的「引用协议」与纯函数工具（零浏览器/SDK 依赖，可独立单测）。
 *
 * 设计目标：业务字段继续沿用 images: string[] / src: string，不引入新的对象结构，
 * 让几乎所有调用方「零改动」兼容。区分三种字符串形态：
 *   1. data:image/...;base64,...  —— 历史存量 / 未登录回退（原样可用）
 *   2. cloud://<path>             —— 外置到 WorkBuddy Storage 的引用（新）
 *   3. http(s)://... / blob:...    —— 外链或临时地址（原样可用）
 *
 * cloud:// 只是「指针」，真正字节在 Storage。路径遵循 SDK 强约束：
 *   users/<uid>/... 或 shared/<ownerUid>/...（见 validateObjectPath）。
 * 本项目单用户跨设备，统一用 users/<uid>/images/<hash>.<ext>，同一账号跨设备共享。
 *
 * 路径用「内容 hash」而非随机 id：天然去重、幂等上传（同图只传一次）、
 * 更换实体时旧图可被安全回收（引用计数为 0 才删）。
 */

export const CLOUD_REF_SCHEME = 'cloud://'
export const CLOUD_IMAGE_DIR = 'images'

/** 纯函数 hash（FNV-1a 变体），对 base64 大字符串也够快、碰撞率可接受 */
export function contentHash(input: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i)
    h1 ^= c
    h1 = Math.imul(h1, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0
  }
  // 各段定长 8 位 base36，拼接恒为 16 位（跨设备/跨语言稳定）
  return h1.toString(36).padStart(8, '0') + h2.toString(36).padStart(8, '0')
}

/** 从 dataURL 提取 MIME；非 dataURL 返回空串 */
export function mimeOfDataUrl(src: string): string {
  const m = /^data:([^;,]+)[;,]/.exec(src || '')
  return m ? m[1].toLowerCase() : ''
}

/** MIME → 文件扩展名（不含点） */
export function extOfMime(mime: string): string {
  const map: Record<string, string> = {
    'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg',
    'image/gif': 'gif', 'image/webp': 'webp', 'image/bmp': 'bmp',
    'image/svg+xml': 'svg', 'image/x-icon': 'ico',
  }
  return map[mime] || 'bin'
}

/** 是否 dataURL 图片 */
export function isDataUrl(src: unknown): src is string {
  return typeof src === 'string' && /^data:image\//i.test(src)
}

/** 是否云引用 */
export function isCloudRef(src: unknown): src is string {
  return typeof src === 'string' && src.startsWith(CLOUD_REF_SCHEME)
}

/** 是否外链（http/https/blob），这类地址不落库改造，展示层可直接用 */
export function isExternalUrl(src: unknown): src is string {
  return typeof src === 'string' && /^(https?:|blob:)/i.test(src)
}

/** 是否存储层需要接管的字符串（dataURL 或云引用） */
export function isManagedImage(src: unknown): src is string {
  return isDataUrl(src) || isCloudRef(src)
}

/**
 * 生成对象存储路径：users/<uid>/images/<hash>.<ext>
 * uid 做白名单清洗，避免路径注入（SDK validatePathSegment 只允许安全字符）。
 */
export function makeCloudPath(uid: string, dataUrl: string): string {
  const safeUid = (uid || 'local').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) || 'local'
  const mime = mimeOfDataUrl(dataUrl)
  const ext = extOfMime(mime)
  const hash = contentHash(dataUrl)
  return `users/${safeUid}/${CLOUD_IMAGE_DIR}/${hash}.${ext}`
}

/** 生成完整云引用（cloud:// + path） */
export function makeCloudRef(uid: string, dataUrl: string): string {
  return `${CLOUD_REF_SCHEME}${makeCloudPath(uid, dataUrl)}`
}

/** 云引用 → SDK storage 可直接使用的对象路径 */
export function cloudRefToPath(ref: string): string {
  return ref.startsWith(CLOUD_REF_SCHEME) ? ref.slice(CLOUD_REF_SCHEME.length) : ref
}

/** 校验路径是否符合 SDK 约束（users/ 或 shared/ 开头且至少三段） */
export function isValidCloudPath(path: string): boolean {
  const parts = path.split('/')
  return (parts[0] === 'users' || parts[0] === 'shared') && Boolean(parts[1]) && parts.length >= 3
}

/** dataURL → Blob；非法 dataURL 返回 null（调用方据此回退） */
export function dataUrlToBlob(dataUrl: string): Blob | null {
  const m = /^data:([^;,]+);base64,([\s\S]*)$/i.exec(dataUrl || '')
  if (!m) return null
  try {
    const binary = atob(m[2])
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return new Blob([bytes], { type: m[1] })
  } catch {
    return null
  }
}

/** Blob → dataURL（迁移回退用；FileReader 不可用环境下返回空串） */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    try {
      const reader = new FileReader()
      reader.onerror = () => resolve('')
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
      reader.readAsDataURL(blob)
    } catch {
      resolve('')
    }
  })
}

/** 估算 dataURL 字节数（迁移优先级排序用） */
export function dataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',')
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : ''
  return Math.floor(b64.length * 0.75)
}

/**
 * 收集实体中所有 cloud:// 引用（含字符串字段与 HTML 内嵌 src），供删除实体时回收 Storage。
 * 用正则直接扫 JSON 字符串，天然覆盖 images/materialImages/materialHtml/block.text 等任意字段，
 * 调用方零改动；仅匹配受管前缀，不会误伤 http(s) 外链。
 */
export function collectCloudRefs(payload: unknown): string[] {
  if (payload == null) return []
  let text = ''
  try {
    text = typeof payload === 'string' ? payload : JSON.stringify(payload)
  } catch {
    return []
  }
  const found = text.match(/cloud:\/\/[A-Za-z0-9_\-./]+/g) ?? []
  // 只认合法对象路径（users/ 或 shared/ 开头且至少三段），避免误伤正文里的普通文本
  return Array.from(new Set(found.filter((ref) => isValidCloudPath(cloudRefToPath(ref)))))
}

/**
 * 扫描一个 payload（递归）收集所有受管图片引用，用于删除前引用计数与迁移。
 * 支持 images/materialImages 数组、任意字符串字段里的 dataURL / cloud://，
 * 但跳过 HTML 之外的普通文本（DOM 内嵌图由调用方单独处理）。
 */
export function collectRefs(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (typeof value === 'string') {
    if (isDataUrl(value) || isCloudRef(value)) out.add(value)
    return out
  }
  if (Array.isArray(value)) {
    value.forEach((v) => collectRefs(v, out))
    return out
  }
  if (value && typeof value === 'object') {
    Object.values(value as Record<string, unknown>).forEach((v) => collectRefs(v, out))
  }
  return out
}
