import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Icon, Modal } from '../../components/ui'
import {
  applyAnswerImport, exportAnswerText, parseAnswerText, type AnswerTarget,
} from '../../lib/answerBatch'
import {
  normalizeAnswer, reconcileAnswers, resolveAnswerReview, type AiAnswer,
} from '../../lib/answerReconcile'
import { recognizeImage, warmupOcr } from '../../lib/ocr'
import { deriveAnswersForSet } from '../../lib/llm'
import type { AnswerReview } from '../../types'

interface Props {
  title: string
  targets: AnswerTarget[]
  onClose: () => void
  /** 上层只负责把 id → 答案写回对应 store；reviews 为 null 表示清除该题旧的冲突标记 */
  onApply: (answers: Record<string, string>, reviews?: Record<string, AnswerReview | null>) => void | Promise<void>
}

/**
 * 批量答案管理：导入教师版答案表、导出当前答案表，或上传答案截图做
 * 「图片识别 + AI 推导」双重核对。
 *
 * 核对规则：AI 推导是一轮初步答案；一致即最终；不一致标记人工校验；
 * AI 不确定（未给出答案 / 置信度低 / 能力不可用）则直接用图片识别答案。
 */
export default function AnswerManager({ title, targets, onClose, onApply }: Props) {
  const [tab, setTab] = useState<'import' | 'export' | 'ocr'>('import')
  const [text, setText] = useState('')
  const [by, setBy] = useState<'no' | 'index'>('no')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  // 图片识别导入：上传/粘贴截图 → 真实 OCR → AI 推导 → 合并预览 → 可人工校正后导入
  const [ocrImage, setOcrImage] = useState('')
  const [ocrText, setOcrText] = useState('')
  const [ocrBusy, setOcrBusy] = useState(false)
  const [ocrNotice, setOcrNotice] = useState('')
  const [aiStatus, setAiStatus] = useState<'idle' | 'running' | 'done' | 'failed'>('idle')
  const [aiMessage, setAiMessage] = useState('')
  const [aiMap, setAiMap] = useState<Record<string, AiAnswer>>({})
  const [manualOverrides, setManualOverrides] = useState<Record<string, string>>({})
  const fileRef = useRef<HTMLInputElement>(null)

  // 图片识别页支持直接 Ctrl+V 粘贴截图；同时预热 OCR 引擎，避免首次点识别长时间等待
  useEffect(() => {
    if (tab !== 'ocr') return
    void warmupOcr().catch(() => undefined)
    const onPaste = (event: ClipboardEvent) => {
      const file = Array.from(event.clipboardData?.items ?? [])
        .find((item) => item.type.startsWith('image/'))?.getAsFile()
      if (!file) return
      event.preventDefault()
      const reader = new FileReader()
      reader.onload = () => setOcrImage(String(reader.result))
      reader.readAsDataURL(file)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [tab])

  const onImageFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => setOcrImage(String(reader.result))
    reader.readAsDataURL(file)
    event.target.value = ''
  }

  const startOcr = async () => {
    if (!ocrImage || ocrBusy) return
    setOcrBusy(true)
    setAiStatus('idle')
    setAiMessage('')
    setAiMap({})
    setManualOverrides({})
    setOcrNotice('正在识别图片中的题号与答案…')
    try {
      const raw = await recognizeImage(ocrImage, (progress, stage) => {
        setOcrNotice(`${stage || '正在识别'} ${progress}%`)
      })
      const parsed = parseAnswerText(raw)
      const recognized = parsed.pairs.map((pair) => `${pair.no}${pair.answer}`).join(' ')
      setOcrText(recognized)
      if (!parsed.pairs.length) {
        setOcrNotice('未从图片中识别出答案表，可在下方手动填写后继续')
        return
      }
      // 只推导图片答案已匹配到的题目，避免整卷 100+ 题无谓调用模型
      const matched = applyAnswerImport(targets, recognized, 'no')
      const deriveTargets = targets
        .map((target, index) => ({ target, index }))
        .filter(({ target }) => matched.answers[target.id] !== undefined)
      if (!deriveTargets.length) {
        setOcrNotice('图片答案尚未匹配到本套卷题目，请校正识别结果后重试')
        return
      }
      setOcrNotice(`图片识别匹配 ${deriveTargets.length} 题，正在 AI 推导…`)
      setAiStatus('running')
      try {
        const results = await deriveAnswersForSet(
          deriveTargets.map(({ target, index }) => ({
            key: index + 1,
            no: target.no,
            material: target.material,
            stem: target.title,
            options: target.options ?? [],
            imageNote: target.imageNote,
            hasImage: target.hasImage,
          })),
          undefined,
          (progress) => setAiMessage(progress.message),
        )
        const next: Record<string, AiAnswer> = {}
        for (const result of results) {
          const item = deriveTargets[result.key - 1]
          if (item) next[item.target.id] = { answer: result.answer, confidence: result.confidence }
        }
        setAiMap(next)
        setAiStatus('done')
        setAiMessage(results.length
          ? `AI 已推导 ${results.length} 题答案`
          : 'AI 未返回推导结果，将按图片识别答案导入')
      } catch (err) {
        setAiMap({})
        setAiStatus('failed')
        setAiMessage(`AI 推导不可用（${err instanceof Error ? err.message : '未知错误'}），将按图片识别答案导入`)
      }
      setOcrNotice('识别完成，请核对下方结果后导入')
    } catch (err) {
      setOcrNotice(`识别失败：${err instanceof Error ? err.message : '未知错误'}`)
    } finally {
      setOcrBusy(false)
    }
  }

  const ocrResult = useMemo(() => applyAnswerImport(targets, ocrText, 'no'), [targets, ocrText])
  const merged = useMemo(() => reconcileAnswers(
    targets.map((target) => ({
      id: target.id,
      ocrAnswer: ocrResult.answers[target.id] ?? '',
      ai: aiMap[target.id] ?? null,
    })),
  ), [targets, ocrResult.answers, aiMap])

  const finalAnswer = (id: string) => {
    const manual = normalizeAnswer(manualOverrides[id])
    return manual || merged.answers[id] || ''
  }

  const importOcr = async () => {
    if (!merged.stats.ocrMatched || saving) return
    const answers = { ...merged.answers }
    const reviews = { ...merged.reviews }
    for (const [id, raw] of Object.entries(manualOverrides)) {
      const value = normalizeAnswer(raw)
      if (!value) continue
      answers[id] = value
      const review = reviews[id]
      if (review?.status === 'conflict') reviews[id] = resolveAnswerReview(review, value)
    }
    setSaving(true)
    try {
      await onApply(answers, reviews)
      onClose()
    } finally {
      setSaving(false)
    }
  }

  const result = useMemo(() => applyAnswerImport(targets, text, by), [targets, text, by])
  const exportText = useMemo(() => exportAnswerText(targets), [targets])
  const numbered = targets.filter((item) => typeof item.no === 'number').length
  const answered = targets.filter((item) => item.answer.trim()).length

  const save = async () => {
    if (!result.matched.length || saving) return
    setSaving(true)
    try {
      await onApply(result.answers)
      onClose()
    } finally {
      setSaving(false)
    }
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(exportText)
      setNotice('答案表已复制到剪贴板')
    } catch {
      setNotice('复制失败，请手动选择文本复制')
    }
  }

  const download = () => {
    const blob = new Blob([exportText], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `行测题库-答案-${new Date().toISOString().slice(0, 10)}.txt`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <Modal
      title={title}
      onClose={onClose}
      wide
      footer={
        <>
          {notice && <span className="am-notice">{notice}</span>}
          <span className="am-spacer" />
          <button className="btn" onClick={onClose}>关闭</button>
          {tab === 'import' && (
            <button className="btn btn-primary" onClick={() => void save()} disabled={!result.matched.length || saving}>
              <Icon name="check" size={15} /> {saving ? '正在保存…' : `导入 ${result.matched.length} 题答案`}
            </button>
          )}
          {tab === 'ocr' && (
            <button
              className="btn btn-primary"
              onClick={() => void importOcr()}
              disabled={!merged.stats.ocrMatched || saving || ocrBusy}
            >
              <Icon name="check" size={15} />
              {saving ? '正在保存…' : `导入 ${merged.stats.ocrMatched} 题（待校验 ${merged.stats.conflicts}）`}
            </button>
          )}
        </>
      }
    >
      <div className="am-tabs">
        <button className={tab === 'import' ? 'active' : ''} onClick={() => setTab('import')}>批量导入答案</button>
        <button className={tab === 'export' ? 'active' : ''} onClick={() => setTab('export')}>导出答案表</button>
        <button className={tab === 'ocr' ? 'active' : ''} onClick={() => setTab('ocr')}>图片识别导入</button>
      </div>

      {tab === 'import' ? (
        <div className="am-body">
          <p className="am-hint">
            当前 {targets.length} 题，其中 <b>{answered}</b> 题已有答案、<b>{numbered}</b> 题带原文题号。
            支持 <code>1A 2B 3C</code>、<code>1.A 2.B</code>、每行一题，或无编号的连续字母串 <code>ABCD</code>。
          </p>
          <textarea
            className="am-textarea"
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={'粘贴答案表，例如：\n1A 2B 3C 4D 5A\n或：\n1. A\n2. B\n3. C'}
          />
          <div className="am-mode">
            <span>匹配方式：</span>
            <label><input type="radio" checked={by === 'no'} onChange={() => setBy('no')} /> 原文题号（推荐）</label>
            <label><input type="radio" checked={by === 'index'} onChange={() => setBy('index')} /> 列表序号</label>
          </div>

          <div className="am-stats">
            <span className="ok">匹配 {result.matched.length} 题</span>
            <span className="warn">未匹配 {result.unmatched.length}</span>
            <span className="warn">无法识别 {result.invalid.length}</span>
          </div>

          {Boolean(result.invalid.length) && (
            <div className="am-invalid">无法识别的内容：{result.invalid.slice(0, 8).join(' / ')}</div>
          )}
          {Boolean(result.unmatched.length) && (
            <div className="am-invalid">
              未匹配题号：{result.unmatched.slice(0, 20).map((item) => `${item.no}${item.answer}`).join(' ')}
              {result.unmatched.length > 20 ? ' …' : ''}
            </div>
          )}

          {Boolean(result.matched.length) && (
            <div className="am-preview">
              <div className="am-preview-head">导入预览（仅这些题会被更新）</div>
              {result.matched.slice(0, 12).map((item) => (
                <div className="am-preview-row" key={item.id}>
                  <span className="am-preview-no">{item.no}{item.answer}</span>
                  <span className="am-preview-title">{item.titlePreview || '（无题干）'}</span>
                </div>
              ))}
              {result.matched.length > 12 && <div className="am-preview-more">… 其余 {result.matched.length - 12} 题</div>}
            </div>
          )}
        </div>
      ) : tab === 'export' ? (
        <div className="am-body">
          <p className="am-hint">导出当前答案表，可保存到本地或粘贴到教师版答案文档；格式为「题号+答案」，用空格分隔。</p>
          <pre className="am-export">{exportText || '暂无答案，可先在左侧导入或用逐题编辑录入。'}</pre>
          <div className="am-export-actions">
            <button className="btn" onClick={() => void copy()} disabled={!exportText}><Icon name="filetext" size={15} /> 复制</button>
            <button className="btn" onClick={download} disabled={!exportText}><Icon name="download" size={15} /> 下载 .txt</button>
          </div>
        </div>
      ) : (
        <div className="am-body">
          <p className="am-hint">
            上传答案截图或直接粘贴图片，先识别题号与答案，再由 AI 独立推导初步答案核对：
            <b>一致 → 最终答案；不一致 → 标记人工校验；AI 不确定 → 直接用图片识别答案</b>。识别结果均可人工校正。
          </p>
          <label className="am-upload-zone">
            <input ref={fileRef} type="file" accept="image/*" onChange={onImageFile} hidden />
            <Icon name="image" size={24} />
            <div className="am-upload-title">{ocrImage ? '重新上传答案图片' : '点击上传答案图片'}</div>
            <div className="am-upload-sub">支持 PNG / JPG，也可直接 Ctrl+V 粘贴截图</div>
            {ocrImage && <img src={ocrImage} alt="答案截图预览" className="am-upload-preview" />}
          </label>
          <div className="am-export-actions" style={{ marginTop: 10 }}>
            <button className="btn btn-primary" onClick={() => void startOcr()} disabled={!ocrImage || ocrBusy}>
              <Icon name="sparkle" size={15} /> {ocrBusy ? '识别 / 推导中…' : '识别答案并 AI 核对'}
            </button>
          </div>
          {ocrNotice && <div className="am-notice am-ocr-notice">{ocrNotice}</div>}
          {aiMessage && (
            <div className={`am-ai-status ${aiStatus}`}>
              <Icon name={aiStatus === 'failed' ? 'alert' : 'sparkle'} size={13} /> {aiMessage}
            </div>
          )}
          {ocrText && (
            <>
              <div className="field" style={{ marginTop: 12 }}>
                <label className="form-label">图片识别结果（可人工校正）</label>
                <textarea className="am-textarea" value={ocrText} onChange={(e) => setOcrText(e.target.value)} />
              </div>
              <div className="am-stats">
                <span className="ok">一致 {merged.stats.agreed} 题</span>
                <span className="warn">待校验 {merged.stats.conflicts} 题</span>
                <span>AI 不确定 {merged.stats.aiUncertain} 题</span>
                <span className="warn">未识别 {merged.stats.skipped + ocrResult.unmatched.length + ocrResult.invalid.length}</span>
              </div>
              {Boolean(ocrResult.matched.length) && (
                <div className="am-compare">
                  <div className="am-compare-head">
                    核对结果（共 {ocrResult.matched.length} 题；「校正」列填写后视为人工校验通过）
                  </div>
                  <div className="am-compare-row head">
                    <span>题号 / 最终答案</span><span>题干</span><span>图片识别</span><span>AI 推导</span><span>结果</span><span>校正</span>
                  </div>
                  {ocrResult.matched.slice(0, 30).map((item) => {
                    const ai = aiMap[item.id]
                    const review = merged.reviews[item.id]
                    const conflict = review?.status === 'conflict'
                    return (
                      <div className={`am-compare-row${conflict ? ' conflict' : ''}`} key={item.id}>
                        <span className="am-compare-no">{item.no}{finalAnswer(item.id)}</span>
                        <span className="am-compare-title">{item.titlePreview || '（无题干）'}</span>
                        <span>{ocrResult.answers[item.id] || '—'}</span>
                        <span>{ai?.answer ? `${ai.answer}（${ai.confidence === 'high' ? '确定' : '不确定'}）` : '—'}</span>
                        <span className={conflict ? 'am-compare-pending' : 'am-compare-final'}>
                          {conflict ? '待校验' : '最终'}
                        </span>
                        <input
                          className="am-compare-edit"
                          value={manualOverrides[item.id] ?? ''}
                          onChange={(e) => setManualOverrides((prev) => ({ ...prev, [item.id]: e.target.value }))}
                          placeholder="A-D"
                          maxLength={4}
                          aria-label={`校正第 ${item.no} 题答案`}
                        />
                      </div>
                    )
                  })}
                  {ocrResult.matched.length > 30 && (
                    <div className="am-preview-more">… 其余 {ocrResult.matched.length - 30} 题按同样规则导入，可在题库列表中逐题校验</div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </Modal>
  )
}
