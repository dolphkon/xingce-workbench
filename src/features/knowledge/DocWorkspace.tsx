/** 单页工作台右侧的文档编辑区：块编辑器核心，保留自动保存、文件阅读与删除。 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ConfirmDialog, Icon } from '../../components/ui'
import { put, readCachedById, remove } from '../../lib/db'
import { blocksToMarkdown, markdownToBlocks } from '../../lib/blocks'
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
  docId, docs,
  onDocSaved, onDocDeleted, onOpenDoc, onNewDoc,
}: DocWorkspaceProps) {
  const [doc, setDoc] = useState<KnowledgeDoc | null>(() => (docId ? readCachedById('docs', docId) ?? null : null))
  const [blocks, setBlocks] = useState<DocBlock[]>(() => {
    const cached = docId ? readCachedById('docs', docId) : undefined
    return cached?.blocks?.length ? cached.blocks : markdownToBlocks(cached?.content ?? '')
  })
  const [confirmDelete, setConfirmDelete] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  // 保存门控：只有真实编辑（正文块/标题变更）才写库并刷新 updatedAt。
  // 仅打开/查看文档不落盘，避免本地旧版用新时间戳在同步仲裁中压制云端新版。
  const dirtyRef = useRef(false)
  const loadedUpdatedAtRef = useRef(0)

  const isFileDoc = doc?.kind === 'file' && Boolean(doc.fileData)
  const refDocs = useMemo(() => docs.filter((item) => item.id !== doc?.id && item.kind !== 'file'), [docs, doc?.id])
  const fileDocs = useMemo(() => docs.filter((item) => item.kind === 'file' && Boolean(item.fileData)), [docs])

  // 仅在切换文档时重建本地状态，列表刷新不应打断正在书写的内容
  useEffect(() => {
    if (!docId) {
      setDoc(null)
      setBlocks([])
      dirtyRef.current = false
      loadedUpdatedAtRef.current = 0
      return
    }
    const cached = readCachedById('docs', docId)
    if (!cached) { setDoc(null); dirtyRef.current = false; return }
    dirtyRef.current = false
    loadedUpdatedAtRef.current = Number(cached.updatedAt ?? 0)
    setDoc(cached)
    setBlocks(cached.blocks?.length ? cached.blocks : markdownToBlocks(cached.content))
  }, [docId])

  // 云端同步落地后（或另一设备写入），若本地无未保存编辑，用最新版本刷新正在查看的文档。
  // docs 来自 useCollection，同步事件与保存后 refresh 都会更新它；有未保存编辑时不打断书写。
  useEffect(() => {
    if (!docId || dirtyRef.current) return
    const fresh = docs.find((d) => d.id === docId)
    if (!fresh) return
    const incoming = Number(fresh.updatedAt ?? 0)
    if (incoming <= loadedUpdatedAtRef.current) return
    loadedUpdatedAtRef.current = incoming
    setDoc(fresh)
    setBlocks(fresh.blocks?.length ? fresh.blocks : markdownToBlocks(fresh.content))
  }, [docs, docId])

  const saveNow = useCallback(async () => {
    if (!doc || !docId || !dirtyRef.current) return
    dirtyRef.current = false
    // 单调时间戳：确保本次本地编辑始终晚于已加载版本（含云端其它设备的时间），
    // 避免设备时钟偏差导致刚写的笔记在仲裁中输给远端旧版。
    const now = Math.max(Date.now(), loadedUpdatedAtRef.current + 1)
    // 保留原有标签，不因页面简化而丢失
    const saved = { ...doc, blocks, content: blocksToMarkdown(blocks), updatedAt: now }
    await put('docs', saved)
    loadedUpdatedAtRef.current = now
    onDocSaved?.()
  }, [doc, docId, blocks, onDocSaved])

  // 手机端从正文切回列表时可能不足 800ms，切换前用上一次渲染的 saveNow 立即落盘。
  const saveNowRef = useRef(saveNow)
  useEffect(() => { saveNowRef.current = saveNow }, [saveNow])
  useEffect(() => () => { void saveNowRef.current() }, [docId])
  // 稳定回调引用：记忆化的 BlockItem 不会因父级重渲染而拿到陈旧的保存闭包
  const handleNavigateDoc = useCallback((id: string) => {
    void saveNowRef.current()
    onOpenDoc?.(id)
  }, [onOpenDoc])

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

  const update = (patch: Partial<KnowledgeDoc>) => {
    dirtyRef.current = true
    setDoc((prev) => (prev ? { ...prev, ...patch } : prev))
  }

  const editor = (
    <BlockEditor
      blocks={blocks}
      docs={refDocs}
      fileDocs={fileDocs}
      onChangeBlocks={(next) => {
        dirtyRef.current = true
        setBlocks(next)
        // 输入期间不做全量 blocksToMarkdown：每字符 O(N) 序列化是长文档打字卡顿的主因之一；
        // content 仅在 800ms 防抖落盘（saveNow）时按最终 blocks 计算一次。
        setDoc((prev) => (prev ? { ...prev, blocks: next } : prev))
      }}
      onNavigateDoc={handleNavigateDoc}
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

  return (
    <>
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
            <div className="fw-doc-canvas">
              {/* 仿 Typora：标题作为正文首行居中显示；面包屑/保存状态/快捷键提示不再占据版面。
                  删除与在线文档入口保留在标题行右侧，仅悬停时显现。 */}
              <div className="fw-doc-title-wrap">
                <input className="fw-doc-title" value={doc.title}
                  onChange={(e) => update({ title: e.target.value })}
                  placeholder="无标题" spellCheck={false} aria-label="文档标题" />
                <div className="fw-doc-actions">
                  {doc.tencentUrl && (
                    <a className="fw-action" href={doc.tencentUrl} target="_blank" rel="noreferrer" title="打开腾讯文档"><Icon name="link" size={15} /> 腾讯文档</a>
                  )}
                  <button className="fw-action danger" onClick={() => setConfirmDelete(true)} title="删除文档"><Icon name="trash" size={15} /></button>
                </div>
              </div>
              {editor}
            </div>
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
