import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { notifySync } from './syncHook'
import { currentOwner } from './owner'
import { normalizeMistakePayload } from './mistakeNormalize'
import { collectCloudRefs } from './imageRef'
import { deleteImages } from './imageStore'
import type {
  BackupData, BankQuestion, KnowledgeDoc, KnowledgeFolder, Mistake, MotherQuestion, Paper,
  PracticeRecord, QuestionCategory, StudyPlan,
} from '../types'

interface WorkbenchDB extends DBSchema {
  mistakes: {
    key: string
    value: Mistake
    indexes: { 'by-created': number; 'by-type': string }
  }
  docs: {
    key: string
    value: KnowledgeDoc
    indexes: { 'by-updated': number; 'by-category': string }
  }
  mothers: {
    key: string
    value: MotherQuestion
    indexes: { 'by-created': number; 'by-type': string }
  }
  plans: {
    key: string
    value: StudyPlan
    indexes: { 'by-date': string; 'by-module': string }
  }
  categories: {
    key: string
    value: QuestionCategory
    indexes: { 'by-updated': number }
  }
  folders: {
    key: string
    value: KnowledgeFolder
    indexes: { 'by-updated': number }
  }
  papers: {
    key: string
    value: Paper
    indexes: { 'by-updated': number }
  }
  practiceRecords: {
    key: string
    value: PracticeRecord
    indexes: { 'by-updated': number; 'by-paper': string }
  }
  bank: {
    key: string
    value: BankQuestion
    indexes: { 'by-updated': number; 'by-module': string; 'by-category': string }
  }
}

export type StoreName = 'mistakes' | 'docs' | 'mothers' | 'plans' | 'categories' | 'folders' | 'papers' | 'practiceRecords' | 'bank'

export type EntityMap = {
  mistakes: Mistake
  docs: KnowledgeDoc
  mothers: MotherQuestion
  plans: StudyPlan
  categories: QuestionCategory
  folders: KnowledgeFolder
  papers: Paper
  practiceRecords: PracticeRecord
  bank: BankQuestion
}

const DB_NAME = 'xingce-workbench'
const DB_VERSION = 6
const CACHE_PREFIX = 'xingce-cache-v1-'
const DELETED_PREFIX = 'xingce-deleted-v1-'
/** 后台数据库读取的最长等待时间；页面渲染不再依赖它 */
const DB_TIMEOUT = 800

let dbPromise: Promise<IDBPDatabase<WorkbenchDB>> | null = null

function getDB(): Promise<IDBPDatabase<WorkbenchDB>> {
  if (dbPromise) return dbPromise
  try {
    dbPromise = openDB<WorkbenchDB>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion) {
        if (oldVersion < 1) {
          const mistakes = db.createObjectStore('mistakes', { keyPath: 'id' })
          mistakes.createIndex('by-created', 'createdAt')
          mistakes.createIndex('by-type', 'type')

          const docs = db.createObjectStore('docs', { keyPath: 'id' })
          docs.createIndex('by-updated', 'updatedAt')
          docs.createIndex('by-category', 'category')

          const mothers = db.createObjectStore('mothers', { keyPath: 'id' })
          mothers.createIndex('by-created', 'createdAt')
          mothers.createIndex('by-type', 'type')
        }
        if (oldVersion < 2) {
          const plans = db.createObjectStore('plans', { keyPath: 'id' })
          plans.createIndex('by-date', 'date')
          plans.createIndex('by-module', 'module')
        }
        if (oldVersion < 3) {
          const categories = db.createObjectStore('categories', { keyPath: 'id' })
          categories.createIndex('by-updated', 'updatedAt')
        }
        if (oldVersion < 4) {
          const folders = db.createObjectStore('folders', { keyPath: 'id' })
          folders.createIndex('by-updated', 'updatedAt')
        }
        if (oldVersion < 5) {
          const papers = db.createObjectStore('papers', { keyPath: 'id' })
          papers.createIndex('by-updated', 'updatedAt')
          const records = db.createObjectStore('practiceRecords', { keyPath: 'id' })
          records.createIndex('by-updated', 'updatedAt')
          records.createIndex('by-paper', 'paperId')
        }
        if (oldVersion < 6) {
          const bank = db.createObjectStore('bank', { keyPath: 'id' })
          bank.createIndex('by-updated', 'updatedAt')
          bank.createIndex('by-module', 'module')
          bank.createIndex('by-category', 'category')
        }
      },
    }).catch((err) => {
      dbPromise = null
      throw err
    })
    return dbPromise
  } catch (err) {
    // 浏览器禁用 IndexedDB 时返回 rejected promise，调用方已有回退逻辑
    return Promise.reject(err)
  }
}

/* ---------- 内存镜像：同步读写，避免每次操作都 JSON.parse 大对象（图片） ---------- */

interface CacheState<K extends StoreName> {
  items: EntityMap[K][]
  deleted: Set<string>
}

const cacheMap = new Map<StoreName, CacheState<StoreName>>()

function stateOf<K extends StoreName>(store: K): CacheState<K> {
  const existing = cacheMap.get(store)
  if (existing) return existing as CacheState<K>

  let items: EntityMap[K][] = []
  let deleted = new Set<string>()
  try {
    const raw = window.localStorage.getItem(`${CACHE_PREFIX}${store}`)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    if (Array.isArray(parsed)) items = parsed as EntityMap[K][]
    const delRaw = window.localStorage.getItem(`${DELETED_PREFIX}${store}`)
    const delParsed: unknown = delRaw ? JSON.parse(delRaw) : []
    if (Array.isArray(delParsed)) {
      deleted = new Set(delParsed.filter((id): id is string => typeof id === 'string'))
    }
  } catch {
    // 存储不可用时从空集合开始，仍可尝试数据库
  }
  const state: CacheState<K> = { items, deleted }
  cacheMap.set(store, state as CacheState<StoreName>)
  return state
}

/** 同步读取集合：页面首帧即可渲染，不等待 IndexedDB */
/** 错题读取归一化：iPad 同步来的旧错题 title 混着【共用材料】…【题目】…，拆分到 material/title */
function normalizeOnRead<K extends StoreName>(store: K, item: EntityMap[K]): EntityMap[K] {
  if (store !== 'mistakes') return item
  return normalizeMistakePayload(item as unknown as Mistake) as unknown as EntityMap[K]
}

export function readCachedAll<K extends StoreName>(store: K): EntityMap[K][] {
  const state = stateOf(store)
  return state.items.filter((item) => !state.deleted.has(item.id)).map((item) => normalizeOnRead(store, item))
}

/** 同步读取单条：详情页首帧即可渲染 */
export function readCachedById<K extends StoreName>(store: K, id: string): EntityMap[K] | undefined {
  const state = stateOf(store)
  if (state.deleted.has(id)) return undefined
  const item = state.items.find((item) => item.id === id)
  return item ? normalizeOnRead(store, item) : undefined
}

/**
 * 缓存写入 localStorage。整库含 base64 大图时可能超配额（Chrome 单域约 5MB），
 * 直接失败会让下次刷新读到旧快照，表现为「题库缺题 / 资料分析整组消失」。
 * 降级策略：先写完整版；超配额则写「无图精简版」——题目字段全部保留，
 * 只剥离图片二进制（IndexedDB 仍是完整真源，listAll 会异步补齐图片）。
 */
function persistCache<K extends StoreName>(store: K, items: EntityMap[K][]): void {
  const state = stateOf(store)
  state.items = items
  try {
    window.localStorage.setItem(`${CACHE_PREFIX}${store}`, JSON.stringify(items))
    return
  } catch {
    // 配额不足：降级写入无图精简版，保证题数/题干/答案等元数据不丢
  }
  try {
    const lite = items.map((item) => stripHeavyImages(item))
    window.localStorage.setItem(`${CACHE_PREFIX}${store}`, JSON.stringify(lite))
  } catch {
    // 连精简版都写不下（极端情况）时只保留内存镜像，本会话功能正常
  }
}

/** 剥离大体积图片字段，仅在 localStorage 降级缓存中使用；IndexedDB 不受影响 */
function stripHeavyImages<K extends StoreName>(item: EntityMap[K]): EntityMap[K] {
  const out = { ...item } as Record<string, unknown>
  let stripped = false
  if (Array.isArray(out.images) && out.images.length) {
    // 只剥离占空间的 dataURL；cloud:// 只是短指针（几十字节），必须保留否则跨设备图片引用丢失
    out.images = out.images.map((src) => (typeof src === 'string' && src.indexOf('data:') === 0 ? '' : src))
    stripped = true
  }
  if (Array.isArray(out.materialImages) && out.materialImages.length) {
    out.materialImages = out.materialImages.map((src) => (typeof src === 'string' && src.indexOf('data:') === 0 ? '' : src))
    stripped = true
  }
  const materialHtml = out.materialHtml
  if (typeof materialHtml === 'string' && /<img[^>]+src=["']data:/i.test(materialHtml)) {
    out.materialHtml = materialHtml.replace(/<img[^>]+src=["']data:[^"']+["']/gi, '<img src=""')
    stripped = true
  }
  // 解析/笔记富文本内嵌图片同样可能撑爆 localStorage 精简缓存，一并剥离。
  for (const field of ['analysisHtml', 'notes'] as const) {
    const html = out[field]
    if (typeof html === 'string' && /<img[^>]+src=["']data:/i.test(html)) {
      out[field] = html.replace(/<img[^>]+src=["']data:[^"']+["']/gi, '<img src=""')
      stripped = true
    }
  }
  if (stripped) out.cacheLite = true
  return out as unknown as EntityMap[K]
}

function persistDeleted(store: StoreName, ids: Iterable<string>): void {
  const state = stateOf(store)
  state.deleted = new Set(ids)
  try {
    window.localStorage.setItem(`${DELETED_PREFIX}${store}`, JSON.stringify(Array.from(state.deleted)))
  } catch {
    // 忽略写失败
  }
}

// 多标签页之间保持缓存同步
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (!event.key) return
    const match = /^xingce-(?:cache|deleted)-v1-(mistakes|docs|mothers|plans|categories|folders|papers|practiceRecords|bank)$/.exec(event.key)
    if (match) cacheMap.delete(match[1] as StoreName)
  })
}

function withFallback<T>(promise: Promise<T>, ms: number, fallbackValue: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true
        resolve(fallbackValue)
      }
    }, ms)
    promise.then(
      (value) => {
        if (!settled) {
          settled = true
          window.clearTimeout(timer)
          resolve(value)
        }
      },
      () => {
        if (!settled) {
          settled = true
          window.clearTimeout(timer)
          resolve(fallbackValue)
        }
      },
    )
  })
}

/** 后台镜像写：不阻塞界面，失败静默忽略（本地缓存已经是最新数据） */
function mirror(work: (db: IDBPDatabase<WorkbenchDB>) => Promise<unknown>): void {
  void getDB().then(work).catch(() => undefined)
}

/** 后台同步数据库数据到缓存；渲染不等待该过程 */
export async function listAll<K extends StoreName>(store: K): Promise<EntityMap[K][]> {
  const remote = await withFallback(
    getDB().then((db) => db.getAll(store) as Promise<EntityMap[K][]>),
    DB_TIMEOUT,
    [] as EntityMap[K][],
  )
  const map = new Map<string, EntityMap[K]>()
  const deleted = stateOf(store).deleted
  remote.forEach((item) => {
    if (!deleted.has(item.id)) map.set(item.id, item)
  })
  // 重新读取缓存：同步期间的写入不能被后台刷新覆盖
  // 但 localStorage 精简版（图片已剥离）不能反向覆盖 IndexedDB 里的完整数据，
  // 否则大题库超配额降级后会刷掉图片，刷题页再次出现「有题无图」。
  readCachedAll(store).forEach((item) => {
    const existing = map.get(item.id)
    if (!existing) {
      map.set(item.id, item)
      return
    }
    const cachedLite = Boolean((item as { cacheLite?: boolean }).cacheLite)
    const remoteLite = Boolean((existing as { cacheLite?: boolean }).cacheLite)
    if (cachedLite && !remoteLite) return
    if ((item.updatedAt ?? 0) >= (existing.updatedAt ?? 0)) map.set(item.id, item)
  })
  const result: EntityMap[K][] = Array.from(map.values())
    .filter((item) => !stateOf(store).deleted.has(item.id))
    .map((item) => normalizeOnRead(store, item))
  // 数据库未返回数据时缓存本身就是结果，避免重复序列化大对象（含图片）
  if (remote.length === 0) {
    const current = readCachedAll(store)
    if (current.length === result.length && current.every((item) => map.get(item.id) === item)) return current
  }
  persistCache(store, result)
  return result
}

/** 后台读取单条；调用方可先用 readCachedById 立即渲染 */
export async function getById<K extends StoreName>(store: K, id: string): Promise<EntityMap[K] | undefined> {
  const cached = readCachedById(store, id)
  const remote = await withFallback(
    getDB().then((db) => db.get(store, id) as Promise<EntityMap[K] | undefined>),
    DB_TIMEOUT,
    undefined as EntityMap[K] | undefined,
  )
  if (stateOf(store).deleted.has(id)) return undefined
  if (cached && (!remote || (cached.updatedAt ?? 0) >= (remote.updatedAt ?? 0))) {
    const cachedLite = Boolean((cached as { cacheLite?: boolean }).cacheLite)
    const remoteLite = Boolean((remote as { cacheLite?: boolean } | undefined)?.cacheLite)
    if (remote && cachedLite && !remoteLite) return normalizeOnRead(store, remote)
    return normalizeOnRead(store, cached)
  }
  return remote ? normalizeOnRead(store, remote) : remote
}

/** 同步写缓存并立即返回；IndexedDB 写入在后台进行 */
export async function put<K extends StoreName>(store: K, rawValue: EntityMap[K]): Promise<void> {
  // 归属兜底：一期所有实体统一带 owner=local，业务层无需逐个改；
  // 用展开运算符保留 images/materialHtml 等原字段，避免精简版覆盖导致「有题无图」。
  const value = (rawValue as { owner?: string }).owner
    ? rawValue
    : { ...rawValue, owner: currentOwner() } as EntityMap[K]
  const state = stateOf(store)
  persistCache(store, state.items.filter((item) => item.id !== value.id).concat(value))
  if (state.deleted.delete(value.id)) persistDeleted(store, state.deleted)
  mirror((db) => db.put(store, value as WorkbenchDB[K]['value']))
  notifySync(store, value.id, value as unknown as Record<string, unknown>, value.updatedAt ?? 0)
}

/** 同步移除缓存并立即返回；IndexedDB 删除在后台进行 */
export async function remove<K extends StoreName>(store: K, id: string): Promise<void> {
  const state = stateOf(store)
  // 删除前收集该实体引用的云端图片；删除成功后异步回收 Storage 对象。
  // 用内容 hash 去重，同图被多实体引用时由 deleteImages 的调用方（此处）逐个提交；
  // SDK 对不存在路径的 remove 幂等，重复删除安全。
  const removed = state.items.find((item) => item.id === id)
  const refs = removed ? collectCloudRefs(removed as unknown as Record<string, unknown>) : []
  persistDeleted(store, [...state.deleted, id])
  persistCache(store, state.items.filter((item) => item.id !== id))
  mirror((db) => db.delete(store, id))
  notifySync(store, id, null, Date.now())
  // 内容 hash 去重：同图可能被多个实体引用。缓存已更新后异步扫描全库，
  // 只回收「不再被任何实体引用」的孤儿对象，避免误删共享图。
  if (refs.length) void gcOrphanImages(refs)
}

/** 删除实体后回收孤儿云端图片：扫描内存镜像全库，仅删除已无任何实体引用的对象 */
async function gcOrphanImages(candidates: string[]): Promise<void> {
  // 让本次 remove 的缓存写入先生效（persistCache 同步，但跨 store 仍按模块状态读取）
  await Promise.resolve()
  const inUse = new Set<string>()
  cacheMap.forEach((cacheState) => {
    cacheState.items.forEach((item) => {
      collectCloudRefs(item as unknown as Record<string, unknown>).forEach((ref) => inUse.add(ref))
    })
  })
  const orphans = candidates.filter((ref) => !inUse.has(ref))
  if (orphans.length) await deleteImages(orphans)
}

export async function count(store: StoreName): Promise<number> {
  return (await listAll(store)).length
}

export async function exportAll(): Promise<BackupData> {
  const [mistakes, docs, mothers, plans, categories, folders, papers, practiceRecords, bank] = await Promise.all([
    listAll('mistakes'),
    listAll('docs'),
    listAll('mothers'),
    listAll('plans'),
    listAll('categories'),
    listAll('folders'),
    listAll('papers'),
    listAll('practiceRecords'),
    listAll('bank'),
  ])
  return { version: 3, exportedAt: Date.now(), mistakes, docs, mothers, plans, categories, folders, papers, practiceRecords, bank }
}

export async function importAll(data: BackupData): Promise<void> {
  if (!Array.isArray(data.mistakes) || !Array.isArray(data.docs) || !Array.isArray(data.mothers)) {
    throw new Error('备份文件格式不正确')
  }
  const plans = Array.isArray(data.plans) ? data.plans : []
  const categories = Array.isArray(data.categories) ? data.categories : []
  const folders = Array.isArray(data.folders) ? data.folders : []
  const papers = Array.isArray(data.papers) ? data.papers : []
  const practiceRecords = Array.isArray(data.practiceRecords) ? data.practiceRecords : []
  const bank = Array.isArray(data.bank) ? data.bank : []
  await Promise.all([
    ...data.mistakes.map((item) => put('mistakes', item)),
    ...data.docs.map((item) => put('docs', item)),
    ...data.mothers.map((item) => put('mothers', item)),
    ...plans.map((item) => put('plans', item)),
    ...categories.map((item) => put('categories', item)),
    ...folders.map((item) => put('folders', item)),
    ...papers.map((item) => put('papers', item)),
    ...practiceRecords.map((item) => put('practiceRecords', item)),
    ...bank.map((item) => put('bank', item)),
  ])
}

export async function clearAll(): Promise<void> {
  const stores: StoreName[] = ['mistakes', 'docs', 'mothers', 'plans', 'categories', 'folders', 'papers', 'practiceRecords', 'bank']
  stores.forEach((store) => {
    const ids = stateOf(store).items.map((item) => item.id)
    persistCache(store, [])
    // 删除标记防止后台数据库中尚未清掉的旧数据被重新合并回来
    persistDeleted(store, ids)
  })
  mirror(async (db) => {
    const tx = db.transaction(stores, 'readwrite')
    await Promise.all(stores.map((store) => tx.objectStore(store).clear()))
    await tx.done
  })
}

/**
 * 硬清空所有业务 store：内存镜像、localStorage 缓存与墓碑、IndexedDB 全部清空，
 * 不写删除墓碑、不触发同步钩子。仅供「清除本地数据并从云端覆盖恢复」使用：
 * 覆盖前先把本地清到真正的空，避免旧缓存/墓碑混入云端数据。
 */
export async function resetLocalStores(): Promise<void> {
  const stores: StoreName[] = ['mistakes', 'docs', 'mothers', 'plans', 'categories', 'folders', 'papers', 'practiceRecords', 'bank']
  cacheMap.clear()
  stores.forEach((store) => {
    try {
      window.localStorage.removeItem(`${CACHE_PREFIX}${store}`)
      window.localStorage.removeItem(`${DELETED_PREFIX}${store}`)
    } catch {
      // 存储不可用时忽略，IDB 仍会清空
    }
  })
  let db: IDBPDatabase<WorkbenchDB>
  try {
    db = await getDB()
  } catch {
    return
  }
  const tx = db.transaction(stores, 'readwrite')
  await Promise.all(stores.map((store) => tx.objectStore(store).clear()))
  await tx.done
}
