/**
 * 题库编辑 → Obsidian 题库文件同步。
 *
 * 浏览器沙箱不能直接写本地磁盘，因此采用两级策略：
 *   1. 用户授权 Obsidian vault 根目录后（File System Access API），保存题目时直接覆盖
 *      `01-题库/<模块>/<id>.md`，与 Obsidian 端 build.js 的模板保持一致；
 *   2. 宿主环境不支持目录授权（如部分 WebView / Safari）时，自动生成同名 .md 下载，
 *      由用户手动放回 vault，同样能完成校对回流。
 *
 * 目录句柄存在独立的小 IndexedDB 中，不改动主库版本，避免迁移风险。
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { BankQuestion } from '../types'
import { cleanBankSource } from './bankImport'
import { richTextToPlain } from './richText'
import { formatQuestionText } from './utils'

/** TS 5.6 DOM 类型尚未包含 File System Access API，这里做最小声明 */
type PermissionMode = { mode: 'read' | 'readwrite' }
declare global {
  interface Window {
    showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>
  }
  interface FileSystemDirectoryHandle {
    queryPermission?: (options: PermissionMode) => Promise<PermissionState>
    requestPermission?: (options: PermissionMode) => Promise<PermissionState>
  }
}

interface SyncDB extends DBSchema {
  config: { key: string; value: unknown }
}

const DB_NAME = 'xingce-obsidian-sync'
const VAULT_KEY = 'vault-root'

let dbPromise: Promise<IDBPDatabase<SyncDB>> | null = null
function getDB(): Promise<IDBPDatabase<SyncDB>> {
  if (!dbPromise) {
    dbPromise = openDB<SyncDB>(DB_NAME, 1, {
      upgrade(db) { if (!db.objectStoreNames.contains('config')) db.createObjectStore('config') },
    })
  }
  return dbPromise
}

/** 宿主是否支持目录授权（Chrome / Edge 支持；Safari 与部分内嵌 WebView 不支持） */
export function canPickVault(): boolean {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function'
}

export async function saveVaultHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  const db = await getDB()
  await db.put('config', handle, VAULT_KEY)
}

export async function loadVaultHandle(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const db = await getDB()
    const value = await db.get('config', VAULT_KEY)
    return value as FileSystemDirectoryHandle | undefined ?? null
  } catch {
    return null
  }
}

export async function clearVaultHandle(): Promise<void> {
  const db = await getDB()
  await db.delete('config', VAULT_KEY)
}

/** 让用户选择 Obsidian vault 根目录（应包含 01-题库 子目录） */
export async function pickVault(): Promise<FileSystemDirectoryHandle> {
  if (!canPickVault()) throw new Error('当前浏览器不支持目录授权，将改用下载 .md 文件')
  const picker = window.showDirectoryPicker
  if (!picker) throw new Error('当前浏览器不支持目录授权，将改用下载 .md 文件')
  const handle = await picker.call(window, { mode: 'readwrite' })
  // 校验目录结构，避免选错文件夹后写了半天找不到文件
  try {
    await handle.getDirectoryHandle('01-题库')
  } catch {
    try {
      const bank = await handle.getDirectoryHandle('01-题库', { create: true })
      await bank.getDirectoryHandle('02-常识判断', { create: true })
    } catch {
      throw new Error('所选目录不是有效的 Obsidian 题库库（缺少 01-题库）')
    }
  }
  await saveVaultHandle(handle)
  return handle
}

/** 主站模块 → Obsidian frontmatter 的 module 值（纯模块名，build.js 靠它归类，勿带顺序前缀） */
export function toVaultModule(module: string): string {
  return module === '常识' ? '常识判断' : module
}

/** 模块目录按公考做题顺序加数字前缀，使 Obsidian 左侧文件树从上到下为：政治→常识→言语→数量→判断→资料。
 *  Obsidian 原生只按名称排序，数字前缀是唯一可靠的自定义顺序方式（无需第三方插件）。 */
const MODULE_DIR_ORDER: Record<string, string> = {
  政治理论: '01-政治理论',
  常识判断: '02-常识判断',
  言语理解: '03-言语理解',
  数量关系: '04-数量关系',
  判断推理: '05-判断推理',
  资料分析: '06-资料分析',
}

/** 主站模块 → Obsidian 题库目录名（带做题顺序前缀；未知模块保留原样兼容历史数据） */
export function toVaultDir(module: string): string {
  return MODULE_DIR_ORDER[toVaultModule(module)] ?? toVaultModule(module)
}

/** 主站题目 ID → Obsidian 文件名：ob-q-20261129-021 → q-20261129-021.md */
export function toVaultFileName(id: string): string {
  return `${id.startsWith('ob-') ? id.slice(3) : id}.md`
}

function yamlScalar(value: string): string {
  return /[:#]/.test(value) ? JSON.stringify(value) : value
}

export interface VaultMeta {
  status?: string
  created?: string
  tags?: string[]
}

/** 从已有 md 中保留 Obsidian 专属字段（status/created/tags/source），避免同步时把它们冲掉 */
export function readVaultMeta(md: string): VaultMeta {
  const fm = md.split('---')[1] ?? ''
  const pick = (key: string) => fm.split('\n').find((line) => line.startsWith(`${key}:`))?.slice(key.length + 1).trim()
  const tagsRaw = pick('tags') ?? ''
  const tags = tagsRaw.startsWith('[')
    ? tagsRaw.slice(1, -1).split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean)
    : undefined
  return {
    status: pick('status') || undefined,
    created: pick('created') || undefined,
    tags,
  }
}

/** 按 Obsidian 题目模板生成 md，字段与 99-模板/题目模板.md 一一对应 */
export function buildVaultMarkdown(q: BankQuestion, meta: VaultMeta = {}): string {
  const id = toVaultFileName(q.id).replace(/\.md$/, '')
  const date = new Date(q.createdAt)
  const created = meta.created || `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  const material = formatQuestionText(richTextToPlain(q.materialHtml || q.material || '')).trim()
  const analysis = formatQuestionText(q.analysis || '').trim()
  const tags = [...(meta.tags ?? [])]
  // 拆题时 AI 初步答案回写 Obsidian，保证题库笔记与答案管理中的比对基线一致
  if (q.aiDerivation?.confidence === 'low' && !tags.includes('AI答案待核对')) tags.push('AI答案待核对')
  const aiFrontmatter = q.aiDerivation?.answer
    ? [`aiAnswer: "${q.aiDerivation.answer}"`, `aiConfidence: ${q.aiDerivation.confidence}`]
    : []
  return [
    '---',
    `id: ${id}`,
    `category: ${q.category}`,
    `module: ${toVaultModule(q.module)}`,
    `subModule: "${q.subModule ?? ''}"`,
    `source: ${yamlScalar(cleanBankSource(q.source) || '四海公考2026下半年一期行测套题1')}`,
    `answer: "${q.answer}"`,
    ...aiFrontmatter,
    ...(typeof q.no === 'number' ? [`no: ${q.no}`] : []),
    `status: ${meta.status ?? 'new'}`,
    `created: ${created}`,
    tags.length ? `tags:\n${tags.map((t) => `  - ${t}`).join('\n')}` : 'tags: []',
    '---',
    '',
    '## 材料',
    '',
    material,
    '',
    '## 题干',
    '',
    formatQuestionText(q.stem),
    '',
    '## 选项',
    '',
    ...q.options.map((option, i) => `${String.fromCharCode(65 + i)}. ${formatQuestionText(option)}`),
    '',
    '## 解析',
    '',
    analysis,
    '',
  ].join('\n')
}

export interface SyncResult {
  ok: boolean
  message: string
  /** 实际写入/下载的文件名 */
  fileName: string
  /** 是否走了下载兜底 */
  downloaded?: boolean
}

/** 把一道题写回 Obsidian；无授权或 API 不可用时下载 .md 兜底 */
export async function syncQuestionToVault(q: BankQuestion, handle?: FileSystemDirectoryHandle | null): Promise<SyncResult> {
  const fileName = toVaultFileName(q.id)
  const root = handle ?? await loadVaultHandle()
  if (root && canPickVault()) {
    try {
      let granted = root.queryPermission ? await root.queryPermission.call(root, { mode: 'readwrite' }) === 'granted' : true
      if (!granted && root.requestPermission) {
        granted = await root.requestPermission.call(root, { mode: 'readwrite' }) === 'granted'
      }
      if (!granted) throw new Error('目录写权限未授予')
      const bankDir = await root.getDirectoryHandle('01-题库')
      const moduleDir = await bankDir.getDirectoryHandle(toVaultDir(q.module), { create: true })
      const fileHandle = await moduleDir.getFileHandle(fileName, { create: true })
      let meta: VaultMeta = {}
      try {
        const existing = await (await fileHandle.getFile()).text()
        if (existing.startsWith('---')) meta = readVaultMeta(existing)
      } catch { /* 新题没有旧文件，使用默认 metadata */ }
      const writable = await fileHandle.createWritable()
      await writable.write(buildVaultMarkdown(q, meta))
      await writable.close()
      return { ok: true, message: `已同步到 Obsidian：01-题库/${toVaultDir(q.module)}/${fileName}`, fileName }
    } catch (err) {
      // 授权失效/目录被移动时降级为下载，不让用户丢失编辑结果
      await clearVaultHandle()
      const message = err instanceof Error ? err.message : '写入 Obsidian 失败'
      downloadVaultMarkdown(q, fileName)
      return { ok: false, message: `Obsidian 同步失败（${message}），已下载 .md 文件，请手动放入 01-题库/${toVaultDir(q.module)}/`, fileName, downloaded: true }
    }
  }
  downloadVaultMarkdown(q, fileName)
  return { ok: false, message: `已下载 ${fileName}，请手动放入 Obsidian 的 01-题库/${toVaultDir(q.module)}/ 目录`, fileName, downloaded: true }
}

/** 下载 Obsidian 格式的 .md（兜底通道，也是「导出校对结果」的通用入口） */
export function downloadVaultMarkdown(q: BankQuestion, fileName = toVaultFileName(q.id)): void {
  const blob = new Blob([buildVaultMarkdown(q)], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
