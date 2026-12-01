/** 单页工作台右侧的文档编辑区：块编辑器核心，保留自动保存、文件阅读与删除。 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ConfirmDialog, Icon } from '../../components/ui'
import { put, readCachedById, remove } from '../../lib/db'
import { folderPath } from '../../lib/folders'
import { blocksToMarkdown, markdownToBlocks } from '../../lib/blocks'
import { formatDate } from '../../lib/utils'
import BlockEditor from './BlockEditor'
import DocOutline from './DocOutline'
import { FileReader } from './FileViewer'
import type { DocBlock, KnowledgeDoc, KnowledgeFolder } from '../../types'

export interface DocWorkspaceProps {
  docId?: string
  docs: KnowledgeDoc[]
  folders: KnowledgeFolder[]
  onDocSaved?: () => void
  onDocDeleted?: () => void
  onOpenDoc?: (id: string) => void
  onNewDoc?: () => void
}

export default function DocWorkspace({
  docId, docs, folders,
  onDocSaved, onDocDeleted, onOpenDoc, onNewDoc,
}: DocWorkspaceProps) {
  const [doc, setDoc] = useState<KnowledgeDoc | null>(() => (docId ? readCachedById('docs', docId) ?? null : null))
  const [blocks, setBlocks] = useState<DocBlock[]>(() => {
    const cached = docId ? readCachedById('docs', docId) : undefined
    return cached?.blocks?.length ? cached.blocks : markdownToBlocks(cached?.content ?? '')
  })
  const [savedAt, setSavedAt] = useState<number | null>(() => (docId ? readCachedById('docs', docId)?.updatedAt ?? null : null))
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)

  const isFileDoc = doc?.kind === 'file' && Boolean(doc.fileData)
  const refDocs = useMemo(() => docs.filter((item) => item.id !== doc?.id && item.kind !== 'file'), [docs, doc?.id])
  const fileDocs = useMemo(() => docs.filter((item) => item.kind === 'file' && Boolean(item.fileData)), [docs])

  // 仅在切换文档时重建本地状态，列表刷新不应打断正在书写的内容
  useEffect(() => {
    if (!docId) {
      setDoc(null)
      setBlocks([])
      setSavedAt(null)
      return
    }
    const cached = readCachedById('docs', docId)
    if (!cached) { setDoc(null); return }
    setDoc(cached)
    setBlocks(cached.blocks?.length ? cached.blocks : markdownToBlocks(cached.content))
    setSavedAt(cached.updatedAt)
  }, [docId])

  const saveNow = useCallback(async () => {
    if (!doc || !docId) return
    setSaving(true)
    try {
      const now = Date.now()
      // 文档信息面板已移除：保留原有标签，不再提供改写入口
      const saved = { ...doc, blocks, content: blocksToMarkdown(blocks), updatedAt: now }
      await put('docs', saved)
      setSavedAt(now)
      onDocSaved?.()
    } finally {
      setSaving(false)
    }
  }, [doc, docId, blocks, onDocSaved])

  useEffect(() => {
    if (!docId || !doc || isFileDoc) return
    const timer = setTimeout(() => { void saveNow() }, 800)
    return () => clearTimeout(timer)
  }, [docId, doc, blocks, isFileDoc, saveNow])

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void saveNow()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [saveNow])

  const handleDelete = async () => {
    if (!doc) return
    await remove('docs', doc.id)
    setConfirmDelete(false)
    onDocDeleted?.()
  }

  const update = (patch: Partial<KnowledgeDoc>) => setDoc((prev) => (prev ? { ...prev, ...patch } : prev))

  const editor = (
    <BlockEditor
      blocks={blocks}
      docs={refDocs}
      fileDocs={fileDocs}
      onChangeBlocks={(next) => {
        setBlocks(next)
        setDoc((prev) => (prev ? { ...prev, blocks: next, content: blocksToMarkdown(next) } : prev))
      }}
      onNavigateDoc={(id) => { void saveNow(); onOpenDoc?.(id) }}
    />
  )

  if (!docId || !doc) {
    return (
      <div className="fw-empty">
        <div className="fw-empty-icon"><Icon name="filetext" size={28} /></div>
        <h2>开始你的知识库</h2>
        <p>从文档列表选择一篇文档，或新建一个文件夹与文档。</p>
        {onNewDoc && <button className="btn btn-primary" onClick={onNewDoc}><Icon name="plus" size={15} /> 新建文档</button>}
        <div className="fw-empty-tips">输入「/」唤出块命令 · 输入 # 转标题 · - 转列表 · [] 转待办</div>
      </div>
    )
  }

  const path = doc.folderId ? folderPath(doc.folderId, folders) : '未分类'

  return (
    <>
      {/* 文件类文档直接铺满编辑区：面包屑/删除等冗余入口收敛到左侧右键菜单，
          阅读器自身工具栏保留浏览、手写与下载。 */}
      {!isFileDoc && (
        <div className="fw-doc-header">
          <div className="fw-doc-heading">
            <div className="fw-breadcrumb"><Icon name="folder" size={12} /> {path}</div>
            <input className="fw-doc-title" value={doc.title}
              onChange={(e) => update({ title: e.target.value })}
              placeholder="无标题" spellCheck={false} aria-label="文档标题" />
            <div className="fw-doc-meta">
              <span>{saving ? '保存中…' : savedAt ? `已保存 ${formatDate(savedAt)}` : '自动保存'}</span>
              <span className="fw-meta-dot" />
              <span>输入「/」唤出块命令</span>
            </div>
          </div>
          <div className="fw-doc-actions">
            {doc.tencentUrl && (
              <a className="fw-action" href={doc.tencentUrl} target="_blank" rel="noreferrer" title="打开腾讯文档"><Icon name="link" size={15} /> 腾讯文档</a>
            )}
            <button className="fw-action danger desktop-only" onClick={() => setConfirmDelete(true)} title="删除文档"><Icon name="trash" size={15} /></button>
          </div>
        </div>
      )}

      <div className="fw-doc-body">
        <div className="fw-doc-scroll" ref={scrollRef}>
          {isFileDoc ? (
            <div className="fw-doc-canvas fw-doc-canvas-file">
              <FileReader
                variant="embedded"
                fileData={doc.fileData ?? ''}
                fileName={doc.fileName || doc.title || '文件'}
                fileType={doc.fileType}
                sketchKey={doc.id}
              />
            </div>
          ) : (
            <div className="fw-doc-canvas">{editor}</div>
          )}
        </div>
        {!isFileDoc && <DocOutline blocks={blocks} scrollRootRef={scrollRef} />}
      </div>

      {confirmDelete && (
        <ConfirmDialog
          message={`确定删除文档「${doc.title || doc.fileName || '未命名'}」吗？此操作不可撤销。`}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => void handleDelete()}
        />
      )}
    </>
  )
}
