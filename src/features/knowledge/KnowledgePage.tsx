/** FlowUs 式知识库单页工作台：左侧无限层级文件夹树 + 文档列表，右侧同屏块编辑器。 */
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type CSSProperties, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ConfirmDialog, Icon, Modal } from '../../components/ui'
import { useAuth } from '../../lib/auth'
import { put, remove } from '../../lib/db'
import { useCollection } from '../../lib/hooks'
import {
  ALL_DOCS_ID,
  UNCATEGORIZED_ID,
  buildFolderTree,
  createFolder,
  deleteFolder,
  descendantFolderIds,
  folderPath,
  migrateLegacyFolderData,
  moveFolder,
  normalizeParentId,
  renameFolder,
  type TreeFolder,
} from '../../lib/folders'
import { uid } from '../../lib/utils'
import { docFileKind, loadDocFile } from '../../lib/docFile'
import DocWorkspace from './DocWorkspace'
import type { KnowledgeDoc, KnowledgeFolder } from '../../types'

const KB_SIDEBAR_KEY = 'xingce-kb-sidebar'
const KB_EXPANDED_KEY = 'xingce-kb-expanded'
const KB_SELECTED_KEY = 'xingce-kb-selected'
const KB_PINNED_KEY = 'xingce-kb-pinned'

type MobileDocGroup = { key: string; label: string; docs: KnowledgeDoc[] }

/** 监听移动端断点；JS 侧同步渲染对应侧栏，避免桌面树与移动分组同时进入 DOM。 */
function useIsMobile(query = '(max-width: 900px)') {
  const [mobile, setMobile] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const onChange = (event: MediaQueryListEvent) => setMobile(event.matches)
    setMobile(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [query])
  return mobile
}

/** 手机端「置顶」分组：本地持久化，不改动文档自身的 tags。 */
function readPinnedState(): string[] {
  try {
    const raw = window.localStorage.getItem(KB_PINNED_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

/** 目录折叠状态与选中项本地持久化；区分「从未保存」与「用户把所有目录都收起了」。 */
function readExpandedState(): { ids: string[]; restored: boolean } {
  try {
    const raw = window.localStorage.getItem(KB_EXPANDED_KEY)
    if (raw !== null) {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) return { ids: parsed.filter((id): id is string => typeof id === 'string'), restored: true }
    }
  } catch { /* 存储不可用或内容损坏时按首次进入处理 */ }
  return { ids: [], restored: false }
}

/** Obsidian 默认按名称排序；文件夹与文档统一使用中文友好的 collator。 */
const nameCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
const byName = (a: string, b: string) => nameCollator.compare(a, b)

export default function KnowledgePage() {
  const { items: docs, loading, error, refresh } = useCollection('docs')
  const { items: folders, refresh: refreshFolders } = useCollection('folders')
  const [searchParams, setSearchParams] = useSearchParams()
  const activeDocId = searchParams.get('doc') || undefined
  const isMobile = useIsMobile()
  const { user } = useAuth()

  const initialExpanded = useRef(readExpandedState()).current
  const [keyword, setKeyword] = useState('')
  const [selected, setSelected] = useState<string>(() => {
    try { return window.localStorage.getItem(KB_SELECTED_KEY) || ALL_DOCS_ID } catch { return ALL_DOCS_ID }
  })
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(initialExpanded.ids))
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    // 手机端：未打开文档时展示列表作为入口；已打开文档则正文全屏
    if (isMobile) return !activeDocId
    try {
      const saved = window.localStorage.getItem(KB_SIDEBAR_KEY)
      return saved === null ? true : saved === '1'
    } catch {
      return true
    }
  })
  const [folderDialog, setFolderDialog] = useState<{ mode: 'create' | 'rename'; folder?: KnowledgeFolder; parentId?: string | null } | null>(null)
  const [folderNameInput, setFolderNameInput] = useState('')
  const [folderError, setFolderError] = useState<string | null>(null)
  const [folderDeleting, setFolderDeleting] = useState<KnowledgeFolder | null>(null)
  // Obsidian 风格右键菜单：文件夹 / 文档共用一套视觉与功能映射
  const [treeMenu, setTreeMenu] = useState<{ kind: 'folder' | 'doc'; id: string; left: number; top: number } | null>(null)
  const [sortMode, setSortMode] = useState<'name' | 'updated'>('name')
  const [showDocNodes, setShowDocNodes] = useState(true)
  const [toast, setToast] = useState('')
  const [movingFolder, setMovingFolder] = useState<KnowledgeFolder | null>(null)
  const [moveFolderTarget, setMoveFolderTarget] = useState('')
  const [renamingDoc, setRenamingDoc] = useState<KnowledgeDoc | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [pinnedIds, setPinnedIds] = useState<string[]>(readPinnedState)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [moveTarget, setMoveTarget] = useState<string>(UNCATEGORIZED_ID)
  const [deletingDoc, setDeletingDoc] = useState<KnowledgeDoc | null>(null)
  // 有保存过的折叠状态就跳过「首次全展开」，true 表示已初始化/无需再展开
  const initExpanded = useRef(initialExpanded.restored)
  const migrating = useRef(false)
  const uploadInputRef = useRef<HTMLInputElement>(null)
  const uploadTargetRef = useRef<string | null>(null)

  const tree = useMemo(() => [...buildFolderTree(folders)].sort((a, b) => byName(a.name, b.name)), [folders])
  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders])
  const isFolderSelected = selected !== ALL_DOCS_ID && selected !== UNCATEGORIZED_ID && folderById.has(selected)
  const activeDoc = docs.find((d) => d.id === activeDocId)

  const { subtreeCounts, uncategorizedCount } = useMemo(() => {
    const direct = new Map<string, number>()
    let unc = 0
    docs.forEach((doc) => {
      if (doc.folderId && folderById.has(doc.folderId)) direct.set(doc.folderId, (direct.get(doc.folderId) ?? 0) + 1)
      else unc += 1
    })
    const subtree = new Map<string, number>()
    folders.forEach((folder) => {
      const ids = descendantFolderIds(folder.id, folders)
      subtree.set(folder.id, ids.reduce((sum, id) => sum + (direct.get(id) ?? 0), 0))
    })
    return { subtreeCounts: subtree, uncategorizedCount: unc }
  }, [docs, folders, folderById])

  const searchResults = useMemo(() => {
    const q = keyword.trim().toLowerCase()
    if (!q) return []
    return docs.filter((doc) =>
      `${doc.title} ${folderPath(doc.folderId, folders)} ${doc.content} ${doc.fileName ?? ''} ${doc.tags.join(' ')}`.toLowerCase().includes(q)
    ).sort((a, b) => b.updatedAt - a.updatedAt)
  }, [docs, folders, keyword])

  /** 手机端文档管理：置顶 / 7 天内 / 历史月份，视觉对齐参考截图。 */
  const mobileGroups = useMemo<MobileDocGroup[]>(() => {
    const now = Date.now()
    const weekAgo = now - 7 * 24 * 60 * 60 * 1000
    const sorted = [...docs].sort((a, b) => b.updatedAt - a.updatedAt)
    const pinned = sorted.filter((doc) => pinnedIds.includes(doc.id))
    const rest = sorted.filter((doc) => !pinnedIds.includes(doc.id))
    const recent = rest.filter((doc) => doc.updatedAt >= weekAgo)
    const older = rest.filter((doc) => doc.updatedAt < weekAgo)
    const byMonth = new Map<string, KnowledgeDoc[]>()
    older.forEach((doc) => {
      const date = new Date(doc.updatedAt)
      const label = `${date.getFullYear()}年${date.getMonth() + 1}月`
      const bucket = byMonth.get(label) ?? []
      bucket.push(doc)
      byMonth.set(label, bucket)
    })
    const groups: MobileDocGroup[] = []
    if (pinned.length) groups.push({ key: 'pinned', label: '置顶', docs: pinned })
    if (recent.length) groups.push({ key: 'recent', label: '7 天内', docs: recent })
    Array.from(byMonth.entries())
      .sort(([a], [b]) => b.localeCompare(a, 'zh-CN', { numeric: true }))
      .forEach(([label, list]) => groups.push({ key: label, label, docs: list }))
    if (!groups.length) groups.push({ key: 'empty', label: '全部文档', docs: [] })
    return groups
  }, [docs, pinnedIds])

  /** 顶部排序按钮：名称（中文友好 collator）/ 最近更新 */
  const sortDocs = useCallback((list: KnowledgeDoc[]) => {
    const sorted = [...list]
    return sortMode === 'name'
      ? sorted.sort((a, b) => byName(a.title || a.fileName || '', b.title || b.fileName || ''))
      : sorted.sort((a, b) => b.updatedAt - a.updatedAt)
  }, [sortMode])

  useEffect(() => {
    if (initExpanded.current || folders.length === 0) return
    initExpanded.current = true
    setExpanded(new Set(folders.map((f) => f.id)))
  }, [folders])

  // 目录展开状态与选中节点持久化，刷新后保持用户的文件树视图
  useEffect(() => {
    try { window.localStorage.setItem(KB_EXPANDED_KEY, JSON.stringify([...expanded])) } catch { /* 忽略写失败 */ }
  }, [expanded])
  useEffect(() => {
    try { window.localStorage.setItem(KB_SELECTED_KEY, selected) } catch { /* 忽略写失败 */ }
  }, [selected])
  useEffect(() => {
    if (selected === ALL_DOCS_ID || selected === UNCATEGORIZED_ID || folderById.has(selected)) return
    setSelected(ALL_DOCS_ID) // 历史选中项指向已删除文件夹时安全回退
  }, [selected, folderById])

  // 打开「另一篇」文档时展开其目录链；刷新后保留用户手动折叠的状态，不强制展开
  const lastAutoExpandDoc = useRef(activeDocId)
  useEffect(() => {
    if (!activeDocId || lastAutoExpandDoc.current === activeDocId) return
    lastAutoExpandDoc.current = activeDocId
    const doc = docs.find((item) => item.id === activeDocId)
    if (!doc?.folderId) return
    const ancestors: string[] = []
    const seen = new Set<string>()
    let cursor = folderById.get(doc.folderId)
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id)
      ancestors.push(cursor.id)
      const parentId = normalizeParentId(cursor.parentId)
      cursor = parentId ? folderById.get(parentId) : undefined
    }
    if (ancestors.length) setExpanded((prev) => new Set([...prev, ...ancestors]))
  }, [activeDocId, docs, folderById])

  useEffect(() => {
    if (migrating.current || loading) return
    if (!docs.some((doc) => !doc.folderId && doc.category?.trim())) return
    migrating.current = true
    void migrateLegacyFolderData(docs, folders)
      .then((count) => { if (count > 0) { refresh(); refreshFolders() } })
      .finally(() => { migrating.current = false })
  }, [docs, folders, loading, refresh, refreshFolders])

  useEffect(() => {
    if (!treeMenu) return
    const close = () => setTreeMenu(null)
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [treeMenu])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 2400)
    return () => window.clearTimeout(timer)
  }, [toast])

  const toggleSidebar = () => {
    setSidebarOpen((prev) => {
      const next = !prev
      // 手机端状态不持久化，避免与桌面偏好互相锁死
      if (!isMobile) {
        try { window.localStorage.setItem(KB_SIDEBAR_KEY, next ? '1' : '0') } catch { /* 忽略写失败 */ }
      }
      return next
    })
    if (!sidebarOpen) setMobileMenuOpen(false)
  }

  // 手机端：Esc 收起文档列表；跨断点切换时自动适配
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isMobile) {
        setSidebarOpen(false)
        setMobileMenuOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isMobile])

  const wasMobile = useRef(isMobile)
  useEffect(() => {
    if (wasMobile.current === isMobile) return
    wasMobile.current = isMobile
    setMobileMenuOpen(false)
    if (isMobile) setSidebarOpen(!activeDocId)
    else {
      let saved: string | null = null
      try { saved = window.localStorage.getItem(KB_SIDEBAR_KEY) } catch { /* 忽略 */ }
      setSidebarOpen(saved !== '0')
    }
  }, [isMobile, activeDocId])

  const toggleFolder = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  /** 右键菜单目标：优先取文件夹，其次取文档 */
  const menuFolder = treeMenu?.kind === 'folder' ? folderById.get(treeMenu.id) : undefined
  const menuDoc = treeMenu?.kind === 'doc' ? docs.find((doc) => doc.id === treeMenu.id) : undefined
  const openTreeMenu = (kind: 'folder' | 'doc', id: string, x: number, y: number) => {
    setTreeMenu({
      kind, id,
      left: Math.max(8, Math.min(x, window.innerWidth - 240)),
      top: Math.max(8, Math.min(y, window.innerHeight - 380)),
    })
  }

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setToast('已复制到剪贴板')
    } catch {
      setToast(text) // 无剪贴板权限时至少展示路径，用户可手动复制
    }
    setTreeMenu(null)
  }

  const copyPath = (text: string) => copyText(text)

  /** 右键菜单「下载」：文件类直接下载原文件，文本文档导出 Markdown */
  const downloadDoc = (doc: KnowledgeDoc) => {
    if (doc.kind === 'file' && doc.fileData) {
      const anchor = document.createElement('a')
      anchor.href = doc.fileData
      anchor.download = doc.fileName || doc.title || '文件'
      anchor.click()
      setToast('已开始下载文件')
    } else {
      const blob = new Blob([`# ${doc.title || '未命名'}\n\n${doc.content || ''}`], { type: 'text/markdown;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `${doc.title || '未命名'}.md`
      anchor.click()
      URL.revokeObjectURL(url)
      setToast('已导出为 Markdown')
    }
    setTreeMenu(null)
  }

  const handleMoveFolder = async () => {
    if (!movingFolder) return
    try {
      const target = moveFolderTarget || null
      await moveFolder(movingFolder.id, target)
      if (target) setExpanded((prev) => new Set([...prev, target]))
      setMovingFolder(null)
      refreshFolders()
      setToast('已移动文件夹')
    } catch (err) {
      setToast(err instanceof Error ? err.message : '移动失败')
    }
  }

  const withParams = useCallback((mutate: (next: URLSearchParams) => void) => {
    const next = new URLSearchParams(searchParams)
    mutate(next)
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams])

  const openDoc = useCallback((id: string) => {
    withParams((next) => { next.set('doc', id); next.delete('read') })
    // 手机端打开文档后收起抽屉，正文占满视口
    if (isMobile) { setSidebarOpen(false); setMobileMenuOpen(false) }
  }, [withParams, isMobile])

  const closeDoc = useCallback(() => {
    withParams((next) => { next.delete('doc'); next.delete('read') })
    // 手机端关闭文档后回到文档列表，避免落到没有入口的空状态
    if (isMobile) setSidebarOpen(true)
  }, [withParams, isMobile])

  const onDocSaved = useCallback(() => { refresh() }, [refresh])
  const onDocDeleted = useCallback(() => { closeDoc(); refresh() }, [closeDoc, refresh])

  // 兼容旧链接 /knowledge/new?folder=xxx
  const pendingNewFolder = searchParams.get('new')
  useEffect(() => {
    if (pendingNewFolder === null) return
    withParams((next) => next.delete('new'))
    void openNewDoc(pendingNewFolder || null)
    // 仅在新文档请求出现时触发一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingNewFolder])

  const openNewDoc = async (folderId?: string | null) => {
    const target = folderId === undefined
      ? (isFolderSelected ? selected : null)
      : normalizeParentId(folderId)
    const folder = target ? folderById.get(target) : undefined
    const now = Date.now()
    const created: KnowledgeDoc = {
      id: uid(),
      title: '',
      content: '',
      blocks: [{ id: uid(), type: 'text', html: '', text: '' }],
      folderId: target ?? undefined,
      category: folder?.name ?? '',
      tags: [],
      createdAt: now,
      updatedAt: now,
      kind: 'md',
    }
    await put('docs', created)
    if (target) {
      setSelected(target)
      setExpanded((prev) => new Set([...prev, target]))
    }
    refresh()
    openDoc(created.id)
  }

  // 文件夹菜单「上传本地文件」：记住目标文件夹并唤起文件选择框
  const startFolderUpload = (folderId: string) => {
    setTreeMenu(null)
    uploadTargetRef.current = folderId
    const input = uploadInputRef.current
    if (!input) return
    input.value = '' // 允许连续选择同一文件
    input.click()
  }

  // 读取所选本地文件（支持多选），逐个创建文档并归入目标文件夹
  const handleFolderUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    const target = uploadTargetRef.current
    uploadTargetRef.current = null
    if (!files.length) return
    const folder = target ? folderById.get(target) : undefined
    const now = Date.now()
    const created: KnowledgeDoc[] = []
    for (const file of files) {
      try {
        const loaded = await loadDocFile(file)
        created.push({
          id: uid(),
          // 文件类保留完整文件名（含扩展名）便于识别，文本类用去扩展名标题
          title: loaded.kind === 'file' ? loaded.fileName : (loaded.title || loaded.fileName),
          content: loaded.content,
          blocks: loaded.kind === 'md' ? undefined : [],
          folderId: target ?? undefined,
          category: folder?.name ?? '',
          tags: [],
          createdAt: now,
          updatedAt: now,
          kind: loaded.kind,
          fileName: loaded.fileName,
          fileType: loaded.fileType,
          fileData: loaded.fileData,
        })
      } catch (err) {
        console.error('读取本地文件失败', file.name, err)
      }
    }
    if (!created.length) return
    await Promise.all(created.map((doc) => put('docs', doc)))
    if (target) {
      setSelected(target)
      setExpanded((prev) => new Set([...prev, target]))
    }
    refresh()
    openDoc(created[0].id)
  }

  const openCreateFolder = (parentId?: string | null) => {
    setFolderDialog({ mode: 'create', parentId: normalizeParentId(parentId) })
    setFolderNameInput('')
    setFolderError(null)
  }

  const openRenameFolder = (folder: KnowledgeFolder) => {
    setFolderDialog({ mode: 'rename', folder })
    setFolderNameInput(folder.name)
    setFolderError(null)
  }

  const handleFolderSubmit = async () => {
    if (!folderDialog) return
    setFolderError(null)
    try {
      if (folderDialog.mode === 'create') {
        const created = await createFolder(folderNameInput, folderDialog.parentId)
        if (created.parentId) setExpanded((prev) => new Set([...prev, created.parentId!]))
        setSelected(created.id)
      } else if (folderDialog.folder) {
        const updated = await renameFolder(folderDialog.folder.id, folderNameInput)
        const affected = docs.filter((doc) => doc.folderId === updated.id)
        await Promise.all(affected.map((doc) => put('docs', { ...doc, category: updated.name, updatedAt: Date.now() })))
        refresh()
      }
      setFolderDialog(null)
      setFolderNameInput('')
      refreshFolders()
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : '操作失败')
    }
  }

  const handleDeleteFolder = async () => {
    if (!folderDeleting) return
    const ids = descendantFolderIds(folderDeleting.id, folders)
    const idSet = new Set(ids)
    await Promise.all(ids.map((id) => deleteFolder(id)))
    const affected = docs.filter((doc) => doc.folderId && idSet.has(doc.folderId))
    await Promise.all(affected.map((doc) => put('docs', { ...doc, folderId: undefined, category: '', updatedAt: Date.now() })))
    if (idSet.has(selected)) setSelected(ALL_DOCS_ID)
    if (activeDocId && affected.some((doc) => doc.id === activeDocId)) closeDoc()
    setExpanded((prev) => new Set([...prev].filter((id) => !idSet.has(id))))
    setFolderDeleting(null)
    refreshFolders()
    refresh()
  }

  const openRenameDoc = (doc: KnowledgeDoc) => {
    setRenamingDoc(doc)
    setRenameValue(doc.title)
    setMoveTarget(doc.folderId && folderById.has(doc.folderId) ? doc.folderId : UNCATEGORIZED_ID)
  }

  const handleRenameDoc = async () => {
    if (!renamingDoc || !renameValue.trim()) return
    const target = moveTarget === UNCATEGORIZED_ID ? undefined : moveTarget
    const folder = target ? folderById.get(target) : undefined
    await put('docs', {
      ...renamingDoc,
      title: renameValue.trim(),
      folderId: target,
      category: folder?.name ?? '',
      updatedAt: Date.now(),
    })
    setRenamingDoc(null)
    refresh()
  }

  const handleDeleteDoc = async () => {
    if (!deletingDoc) return
    await remove('docs', deletingDoc.id)
    if (activeDocId === deletingDoc.id) closeDoc()
    setDeletingDoc(null)
    refresh()
  }

  const renderDocRow = (doc: KnowledgeDoc, depth: number): ReactNode => {
    const fk = doc.kind === 'file' ? docFileKind(doc.fileName, doc.fileType) : 'text'
    const label = doc.title || doc.fileName || '未命名文档'
    return (
      <div className={`fw-doc-row${activeDocId === doc.id ? ' active' : ''}`} key={doc.id}
        data-doc-id={doc.id} title={label} style={{ paddingLeft: 20 + depth * 13 }}
        onContextMenu={(event) => {
          event.preventDefault()
          openTreeMenu('doc', doc.id, event.clientX, event.clientY)
        }}>
        <button className="fw-doc-row-main" onClick={() => openDoc(doc.id)} title={label}>
          <Icon name={fk === 'pdf' ? 'filetext' : fk === 'image' ? 'image' : 'file'} size={13} />
          <span>{label}</span>
        </button>
      </div>
    )
  }

  /** 手机端「置顶」状态：只写本地偏好，不污染文档 tags。 */
  const togglePin = (doc: KnowledgeDoc) => {
    const willPin = !pinnedIds.includes(doc.id)
    const next = willPin ? [...pinnedIds, doc.id] : pinnedIds.filter((id) => id !== doc.id)
    setPinnedIds(next)
    try { window.localStorage.setItem(KB_PINNED_KEY, JSON.stringify(next)) } catch { /* 忽略写失败 */ }
    setToast(willPin ? '已置顶' : '已取消置顶')
  }

  const renderMobileDocRow = (doc: KnowledgeDoc): ReactNode => {
    const label = doc.title || doc.fileName || '未命名文档'
    const pinned = pinnedIds.includes(doc.id)
    return (
      <div className={`fw-mobile-doc-row${activeDocId === doc.id ? ' active' : ''}`} key={`mobile-${doc.id}`}
        data-doc-id={doc.id}
        onContextMenu={(event) => {
          event.preventDefault()
          openTreeMenu('doc', doc.id, event.clientX, event.clientY)
        }}>
        <button className="fw-mobile-doc-main" onClick={() => openDoc(doc.id)} title={label}>
          <span>{label}</span>
        </button>
        <button className={`fw-mobile-pin${pinned ? ' active' : ''}`} title={pinned ? '取消置顶' : '置顶'}
          aria-label={pinned ? '取消置顶' : '置顶'} onClick={() => togglePin(doc)}>
          <Icon name="bookmark" size={15} />
        </button>
      </div>
    )
  }

  const renderFolder = (folder: TreeFolder, depth: number): ReactNode => {
    const docsHere = sortDocs(docs.filter((doc) => doc.folderId === folder.id))
    const children = [...folder.children].sort((a, b) => byName(a.name, b.name))
    const isOpen = expanded.has(folder.id)
    return (
      <div className="fw-tree-branch" key={folder.id} style={{ '--depth': depth } as CSSProperties}>
        <div className={`fw-folder-row${selected === folder.id ? ' active' : ''}`} data-folder-id={folder.id}
          style={{ paddingLeft: 4 + depth * 13 }} title={folderPath(folder.id, folders)}
          onContextMenu={(event) => {
            event.preventDefault()
            openTreeMenu('folder', folder.id, event.clientX, event.clientY)
          }}>
          <button className={`fw-caret${isOpen ? ' open' : ''}`}
            onClick={() => toggleFolder(folder.id)} title={isOpen ? '收起文件夹' : '展开文件夹'}>
            {children.length || docsHere.length ? <Icon name="chevron" size={12} /> : null}
          </button>
          <button className="fw-folder-name" onClick={() => setSelected(folder.id)} title={folderPath(folder.id, folders)}>
            <Icon name={isOpen ? 'folderopen' : 'folder'} size={14} /> <span>{folder.name}</span>
          </button>
          <span className="fw-count">{subtreeCounts.get(folder.id) ?? 0}</span>
          <span className={`fw-row-ops${treeMenu?.id === folder.id ? ' menu-open' : ''}`}>
            <button title={`在「${folder.name}」中新建文档`} onClick={(event) => { event.stopPropagation(); void openNewDoc(folder.id) }}><Icon name="file" size={12} /></button>
            <button title="更多操作" onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect()
              openTreeMenu('folder', folder.id, rect.left, rect.bottom)
            }}><Icon name="more" size={13} /></button>
          </span>
        </div>
        {isOpen && (
          <div className="fw-tree-children">
            {children.map((child) => renderFolder(child, depth + 1))}
            {showDocNodes && docsHere.map((doc) => renderDocRow(doc, depth + 1))}
          </div>
        )}
      </div>
    )
  }

  const parentLabel = folderDialog?.mode === 'rename'
    ? (folderDialog.folder?.parentId ? folderPath(folderDialog.folder.parentId, folders) : '根目录')
    : (folderDialog?.parentId ? folderPath(folderDialog.parentId, folders) : '根目录')

  return (
    <div className="fw-workspace">
      {/* 隐藏文件选择框：由文件夹菜单「上传本地文件」唤起 */}
      <input ref={uploadInputRef} type="file" multiple style={{ display: 'none' }}
        onChange={(event) => { void handleFolderUpload(event) }} aria-label="上传本地文件到文件夹" />
      <aside className={`fw-sidebar${sidebarOpen ? '' : ' collapsed'}`}>
        {isMobile ? (
          <>
            <div className="fw-mobile-side-head">
              <div className="fw-mobile-side-top">
                <div className="fw-side-search">
                  <Icon name="search" size={16} />
                  <input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="搜索文档内容…" aria-label="搜索文档" />
                  {keyword && <button title="清空" onClick={() => setKeyword('')}><Icon name="x" size={13} /></button>}
                </div>
                <button className="fw-mobile-side-close" onClick={toggleSidebar} aria-label="关闭文档列表" title="关闭文档列表">
                  <Icon name="x" size={17} />
                </button>
              </div>
              <div className="fw-mobile-actions">
                <button onClick={() => void openNewDoc()}><Icon name="notepad" size={15} /> 新建文档</button>
                <button onClick={() => openCreateFolder()}><Icon name="folderplus" size={15} /> 新建文件夹</button>
              </div>
            </div>
            <div className="fw-tree fw-mobile-tree">
              {keyword.trim() ? (
                <>
                  <div className="fw-mobile-group-label"><span>搜索结果 · {searchResults.length}</span></div>
                  {searchResults.length === 0
                    ? <div className="fw-tree-empty">没有匹配的文档</div>
                    : searchResults.map((doc) => renderMobileDocRow(doc))}
                </>
              ) : mobileGroups.map((group) => (
                <section className="fw-mobile-group" key={group.key}>
                  <div className="fw-mobile-group-label">
                    <span>{group.label}</span>
                    {group.key === 'pinned' && <Icon name="bookmark" size={14} />}
                  </div>
                  {group.docs.length === 0
                    ? <div className="fw-tree-empty">还没有文档，点击上方「新建文档」</div>
                    : group.docs.map((doc) => renderMobileDocRow(doc))}
                </section>
              ))}
            </div>
            <div className="fw-mobile-side-foot">
              <span className="fw-mobile-avatar">{user?.name?.slice(0, 1) ?? '行'}</span>
              <span className="fw-mobile-user">{user?.name ?? '本地知识库'}</span>
              <button className="fw-mobile-more" onClick={() => setMobileMenuOpen((prev) => !prev)}
                aria-label="更多操作" title="更多操作"><Icon name="more" size={18} /></button>
              {mobileMenuOpen && (
                <div className="fw-mobile-menu" onClick={(event) => event.stopPropagation()}>
                  <button onClick={() => { setMobileMenuOpen(false); void openNewDoc() }}><Icon name="notepad" size={15} /> 新建文档</button>
                  <button onClick={() => { setMobileMenuOpen(false); openCreateFolder() }}><Icon name="folderplus" size={15} /> 新建文件夹</button>
                  <Link to="/" onClick={() => { setMobileMenuOpen(false); setSidebarOpen(false) }}><Icon name="home" size={15} /> 返回总览</Link>
                  <Link to="/question-bank" onClick={() => { setMobileMenuOpen(false); setSidebarOpen(false) }}><Icon name="play" size={15} /> 在线题库</Link>
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="fw-side-head">
              {/* Obsidian 文件资源管理器顶部工具条：新建笔记 / 新建文件夹 / 排序 / 文档节点显隐 / 折叠全部 */}
              <div className="fw-side-tools">
                <button className="fw-new-doc" title="新建笔记" onClick={() => void openNewDoc()}><Icon name="notepad" size={16} /></button>
                <button className="fw-new-folder" title="新建文件夹" onClick={() => openCreateFolder(isFolderSelected ? selected : null)}><Icon name="folderplus" size={16} /></button>
                <button title={sortMode === 'name' ? '当前按名称排序，点按改为按更新时间' : '当前按更新时间排序，点按改为按名称'}
                  onClick={() => setSortMode((prev) => prev === 'name' ? 'updated' : 'name')}><Icon name="sort" size={16} /></button>
                <button className={showDocNodes ? 'active' : ''} title={showDocNodes ? '隐藏文档节点' : '显示文档节点'}
                  onClick={() => setShowDocNodes((prev) => !prev)}><Icon name="panels" size={16} /></button>
                <button title="折叠全部文件夹" onClick={() => setExpanded(new Set())}><Icon name="collapse" size={16} /></button>
              </div>
              <button className="fw-side-toggle" onClick={toggleSidebar} title={sidebarOpen ? '收起文件栏' : '展开文件栏'}>
                <Icon name={sidebarOpen ? 'back' : 'chevron'} size={15} />
              </button>
            </div>
            <div className="fw-side-search">
              <Icon name="search" size={14} />
              <input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="搜索文档…" aria-label="搜索文档" />
              {keyword && <button title="清空" onClick={() => setKeyword('')}><Icon name="x" size={13} /></button>}
            </div>
            <Link className="fw-side-online-practice" to="/question-bank" title="进入在线题库">
              <Icon name="play" size={15} /> 在线题库 <Icon name="chevron" size={13} />
            </Link>
            <div className="fw-tree">
              {keyword.trim() ? (
                <>
                  <div className="fw-tree-section">搜索结果 · {searchResults.length}</div>
                  {searchResults.length === 0
                    ? <div className="fw-tree-empty">没有匹配的文档</div>
                    : searchResults.map((doc) => renderDocRow(doc, 0))}
                </>
              ) : (
                <>
                  <div className={`fw-root-row${selected === ALL_DOCS_ID ? ' active' : ''}`}>
                    <button onClick={() => setSelected(ALL_DOCS_ID)}><Icon name="book" size={14} /> <span>全部文档</span></button>
                    <span className="fw-count">{docs.length}</span>
                  </div>
                  <div className={`fw-root-row${selected === UNCATEGORIZED_ID ? ' active' : ''}`}>
                    <button onClick={() => setSelected(UNCATEGORIZED_ID)}><Icon name="folder" size={14} /> <span>未分类</span></button>
                    <span className="fw-count">{uncategorizedCount}</span>
                    <span className="fw-row-ops">
                      <button title="在未分类中新建文档" onClick={() => void openNewDoc(null)}><Icon name="file" size={12} /></button>
                    </span>
                  </div>
                  {selected === UNCATEGORIZED_ID && showDocNodes && <div className="fw-tree-section">未分类文档</div>}
                  {selected === UNCATEGORIZED_ID
                    ? (showDocNodes ? sortDocs(docs.filter((doc) => !doc.folderId || !folderById.has(doc.folderId))).map((doc) => renderDocRow(doc, 0)) : null)
                    : (
                      <>
                        <div className="fw-tree-section">文件夹</div>
                        {tree.map((folder) => renderFolder(folder, 0))}
                        {!loading && tree.length === 0 && <div className="fw-tree-empty">还没有文件夹，点击上方 + 新建</div>}
                      </>
                    )}
                </>
              )}
            </div>
            <div className="fw-side-foot">
              <span className="small light">{docs.length} 篇文档 · {folders.length} 个文件夹</span>
            </div>
          </>
        )}
      </aside>

      {sidebarOpen && <div className="fw-side-backdrop" onClick={toggleSidebar} aria-hidden="true" />}
      {!sidebarOpen && (
        <button className="fw-side-restore" onClick={toggleSidebar} title="展开文件栏"><Icon name="chevron" size={14} /></button>
      )}

      <main className={`fw-main${activeDoc?.kind === 'file' && activeDoc.fileData ? ' flat-file' : ''}`}>
        {isMobile && (
          <div className="fw-mobile-bar">
            <button className="fw-mobile-list-btn" onClick={toggleSidebar} aria-label="打开文档列表" title="打开文档列表">
              <Icon name="list" size={19} />
            </button>
          </div>
        )}
        {error && <div className="error-banner">{error}</div>}
        <DocWorkspace
          docId={activeDocId}
          docs={docs}
          folders={folders}
          onDocSaved={onDocSaved}
          onDocDeleted={onDocDeleted}
          onOpenDoc={openDoc}
          onNewDoc={() => void openNewDoc()}
        />
      </main>

      {folderDialog && (
        <Modal title={folderDialog.mode === 'rename' ? '重命名文件夹' : '新建文件夹'} onClose={() => setFolderDialog(null)}
          footer={<>
            <button className="btn" onClick={() => setFolderDialog(null)}>取消</button>
            <button className="btn btn-primary" onClick={() => void handleFolderSubmit()}>{folderDialog.mode === 'rename' ? '保存' : '创建'}</button>
          </>}>
          <div className="form-field" style={{ marginBottom: 0 }}>
            <label className="form-label">文件夹名称</label>
            <input className="input" value={folderNameInput} onChange={(e) => { setFolderNameInput(e.target.value); setFolderError(null) }} autoFocus
              onKeyDown={(e) => { if (e.key === 'Enter') void handleFolderSubmit() }} />
          </div>
          <p className="small muted" style={{ margin: '8px 0 0' }}>
            {folderDialog.mode === 'rename' ? '所在位置：' : '创建位置：'}<strong>{parentLabel}</strong>
          </p>
          {folderError && <p className="error-text" style={{ marginBottom: 0 }}>{folderError}</p>}
        </Modal>
      )}

      {renamingDoc && (
        <Modal title="重命名 / 移动文档" onClose={() => setRenamingDoc(null)}
          footer={<>
            <button className="btn" onClick={() => setRenamingDoc(null)}>取消</button>
            <button className="btn btn-primary" onClick={() => void handleRenameDoc()}>保存</button>
          </>}>
          <input className="input" value={renameValue} onChange={(e) => setRenameValue(e.target.value)} autoFocus />
          <div className="form-field" style={{ marginTop: 14 }}>
            <label className="form-label">移动到文件夹</label>
            <select className="select" value={moveTarget} onChange={(e) => setMoveTarget(e.target.value)}>
              <option value={UNCATEGORIZED_ID}>未分类</option>
              {folders.map((folder) => <option key={folder.id} value={folder.id}>{folderPath(folder.id, folders)}</option>)}
            </select>
          </div>
        </Modal>
      )}

      {deletingDoc && (
        <ConfirmDialog
          message={`确定删除文档「${deletingDoc.title || deletingDoc.fileName || '未命名'}」吗？此操作不可撤销。`}
          onCancel={() => setDeletingDoc(null)}
          onConfirm={() => void handleDeleteDoc()}
        />
      )}

      {folderDeleting && (
        <ConfirmDialog
          message={`确定删除文件夹「${folderDeleting.name}」及其所有子文件夹吗？其中 ${subtreeCounts.get(folderDeleting.id) ?? 0} 篇文档会移入「未分类」，不会被删除。`}
          onCancel={() => setFolderDeleting(null)}
          onConfirm={() => void handleDeleteFolder()}
        />
      )}

      {movingFolder && (
        <Modal title={`移动文件夹「${movingFolder.name}」`} onClose={() => setMovingFolder(null)}
          footer={<>
            <button className="btn" onClick={() => setMovingFolder(null)}>取消</button>
            <button className="btn btn-primary" onClick={() => void handleMoveFolder()}>移动到此处</button>
          </>}>
          <div className="form-field" style={{ marginBottom: 0 }}>
            <label className="form-label">目标位置</label>
            <select className="select" value={moveFolderTarget} onChange={(e) => setMoveFolderTarget(e.target.value)}>
              <option value="">根目录</option>
              {folders.filter((f) => f.id !== movingFolder.id && !descendantFolderIds(movingFolder.id, folders).includes(f.id))
                .map((f) => <option key={f.id} value={f.id}>{folderPath(f.id, folders)}</option>)}
            </select>
          </div>
        </Modal>
      )}

      {/* 右键菜单只保留文件浏览与文档操作：去掉白板/副本/范围查找/收藏等无效入口 */}
      {treeMenu && (menuFolder || menuDoc) && (
        <div className="fw-tree-menu" style={{ left: treeMenu.left, top: treeMenu.top }}
          onClick={(event) => event.stopPropagation()} onContextMenu={(event) => event.preventDefault()}>
          <button data-menu-item="new-note" onClick={() => { setTreeMenu(null); void openNewDoc(menuFolder?.id ?? menuDoc?.folderId ?? null) }}>
            <Icon name="notepad" size={14} /> 新建笔记
          </button>
          <button data-menu-item="new-folder" onClick={() => { setTreeMenu(null); openCreateFolder(menuFolder?.id ?? menuDoc?.folderId ?? null) }}>
            <Icon name="folderplus" size={14} /> 新建文件夹
          </button>
          {menuFolder && (
            <button data-menu-item="upload" onClick={() => startFolderUpload(menuFolder.id)}>
              <Icon name="upload" size={14} /> 上传本地文件
            </button>
          )}
          {menuFolder && (
            <button data-menu-item="move-folder" onClick={() => {
              setMovingFolder(menuFolder)
              setMoveFolderTarget(normalizeParentId(menuFolder.parentId) ?? '')
              setTreeMenu(null)
            }}><Icon name="folder" size={14} /> 将文件夹移动到…</button>
          )}
          <div className="fw-menu-sep" />
          <button data-menu-item="copy-path" onClick={() => void copyPath(menuFolder
            ? folderPath(menuFolder.id, folders)
            : `${folderPath(menuDoc?.folderId, folders)} / ${menuDoc?.title || menuDoc?.fileName || '未命名'}`)}>
            <Icon name="link" size={14} /> 复制路径 <Icon name="chevron" size={12} className="fw-menu-arrow" />
          </button>
          <button data-menu-item="copy-link" onClick={() => void copyPath(menuFolder
            ? menuFolder.name
            : `[${menuDoc?.title || menuDoc?.fileName || '未命名'}](${window.location.origin}${window.location.pathname}#/knowledge?doc=${menuDoc?.id})`)}>
            <Icon name="copy" size={14} /> 复制 Markdown 链接
          </button>
          {menuDoc && (
            <button data-menu-item="download" onClick={() => downloadDoc(menuDoc)}>
              <Icon name="download" size={14} /> 下载
            </button>
          )}
          <div className="fw-menu-sep" />
          <button data-menu-item="rename" onClick={() => {
            setTreeMenu(null)
            if (menuFolder) openRenameFolder(menuFolder)
            else if (menuDoc) openRenameDoc(menuDoc)
          }}><Icon name="edit" size={14} /> 重命名</button>
          <button data-menu-item="delete" className="danger" onClick={() => {
            setTreeMenu(null)
            if (menuFolder) setFolderDeleting(menuFolder)
            else if (menuDoc) setDeletingDoc(menuDoc)
          }}><Icon name="trash" size={14} /> 删除</button>
        </div>
      )}

      {toast && <div className="fw-toast" role="status">{toast}</div>}
    </div>
  )
}
