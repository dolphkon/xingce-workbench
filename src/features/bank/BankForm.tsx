import { useRef, useState } from 'react'
import SymbolPicker from '../../components/SymbolPicker'
import { Icon, Modal } from '../../components/ui'
import QuestionImages from '../../components/QuestionImages'
import RichTextEditor from '../../components/RichTextEditor'
import { cleanBankSource } from '../../lib/bankImport'
import { plainToRichText, richTextToPlain, sanitizeRichHtml } from '../../lib/richText'
import { formatQuestionText, uid } from '../../lib/utils'
import { BANK_CATEGORIES, BANK_MODULES, type BankCategory, type BankQuestion } from '../../types'

interface Props {
  initial?: BankQuestion
  /** addToStrategy：本次人工校对是否沉淀为后续拆题的优化规则 */
  onSaved: (question: BankQuestion, addToStrategy: boolean) => void
  onCancel: () => void
  /** 确认弹窗开合状态：父级据此屏蔽编辑弹层的 Esc 关闭 */
  onConfirmOpenChange?: (open: boolean) => void
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D']

/** 题库题目手动新增 / 编辑表单 */
export default function BankForm({ initial, onSaved, onCancel, onConfirmOpenChange }: Props) {
  const [category, setCategory] = useState<BankCategory>(initial?.category ?? '单选题')
  const [module, setModule] = useState(initial?.module ?? BANK_MODULES[0])
  const [materialHtml, setMaterialHtml] = useState(() =>
    initial?.materialHtml || plainToRichText(formatQuestionText(initial?.material ?? '')),
  )
  const [stem, setStem] = useState(formatQuestionText(initial?.stem ?? ''))
  const [options, setOptions] = useState<string[]>(() => {
    const base = [...(initial?.options ?? [])]
    while (base.length < 4) base.push('')
    return base.slice(0, 4)
  })
  const [answer, setAnswer] = useState(initial?.answer ?? '')
  const [analysis, setAnalysis] = useState(formatQuestionText(initial?.analysis ?? ''))
  const [source, setSource] = useState(() => cleanBankSource(initial?.source))
  // 图片字段保留（编辑已有题时不丢数据），但题库编辑页不再提供上传入口
  const images = initial?.images ?? []
  const [error, setError] = useState('')
  // 编辑题目保存后的二次确认：是否把本次改动沉淀为拆题优化规则
  const [pendingSave, setPendingSave] = useState<BankQuestion | null>(null)
  // 记录每个选项 input 的 DOM，符号选择器按当前聚焦项在光标处插入
  const optionRefs = useRef<(HTMLInputElement | null)[]>([])
  const lastFocusedOption = useRef(0)

  const insertOptionSymbol = (symbol: string) => {
    const index = lastFocusedOption.current
    const el = optionRefs.current[index]
    const current = options[index] ?? ''
    const start = el?.selectionStart ?? current.length
    const end = el?.selectionEnd ?? current.length
    const next = [...options]
    next[index] = current.slice(0, start) + symbol + current.slice(end)
    setOptions(next)
    // 恢复焦点并把光标放到插入符号之后
    requestAnimationFrame(() => {
      el?.focus()
      const caret = start + symbol.length
      el?.setSelectionRange(caret, caret)
    })
  }

  const submit = () => {
    if (!stem.trim() && !options.some(Boolean)) {
      setError('请填写题干或选项')
      return
    }
    const cleanAnswer = answer.trim().toUpperCase().replace(/[^A-D]/g, '')
    const now = Date.now()
    const safeHtml = sanitizeRichHtml(materialHtml)
    const materialText = formatQuestionText(richTextToPlain(safeHtml))
    const question: BankQuestion = {
      // 保留题库记录的原始元数据（题号、二级题型、页码、图片说明等），
      // 否则编辑后题号丢失、套卷排序与在线刷题题号都会错位。
      ...initial,
      id: initial?.id ?? uid(),
      category: cleanAnswer.length > 1 ? '多选题' : category,
      module,
      material: materialText,
      materialHtml: safeHtml || undefined,
      stem: formatQuestionText(stem),
      options: options.map((o) => formatQuestionText(o)),
      answer: cleanAnswer,
      analysis: formatQuestionText(analysis),
      source: cleanBankSource(source.trim()) || undefined,
      images,
      createdAt: initial?.createdAt ?? now,
      updatedAt: now,
    }
    // 新增题目直接入库；编辑已有题目时询问是否沉淀为拆题优化规则
    if (!initial) { onSaved(question, false); return }
    setPendingSave(question)
    onConfirmOpenChange?.(true)
  }

  const finishSave = (addToStrategy: boolean) => {
    if (!pendingSave) return
    const question = pendingSave
    setPendingSave(null)
    onConfirmOpenChange?.(false)
    onSaved(question, addToStrategy)
  }

  return (
    <>
      {error && <div className="error-banner">{error}</div>}

      <div className="form-row">
        <div className="form-field">
          <label className="form-label">类别</label>
          <select className="select" value={category} onChange={(e) => setCategory(e.target.value as BankCategory)} data-field="bank-category">
            {BANK_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div className="form-field">
          <label className="form-label">模块</label>
          <select className="select" value={module} onChange={(e) => setModule(e.target.value)} data-field="bank-module">
            {BANK_MODULES.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>
      </div>

      <div className="form-field">
        <label className="form-label">材料（资料分析图表/言语文段等，可选）</label>
        <RichTextEditor value={materialHtml} onChange={setMaterialHtml} placeholder="可粘贴文字、插入图表并拖拽调整大小" showOrderedList={false} />
      </div>

      {/* 题目原图（Obsidian 同步 / OCR 入库）：只读展示，校对保存时原样回写，不提供上传入口 */}
      {images.length > 0 && (
        <div className="form-field">
          <label className="form-label">
            题目原图 <span className="small light">（{images.length} 张，来自题库/Obsidian 同步；保存时原样保留，点击可看大图）</span>
          </label>
          <QuestionImages images={images} altPrefix={`第 ${initial?.no ?? ''} 题`} variant="thumb" className="bank-form-images" />
        </div>
      )}

      <div className="form-field">
        <label className="form-label">题干 <span className="req">*</span></label>
        <textarea className="textarea bank-form-stem" value={stem} onChange={(e) => setStem(e.target.value)} placeholder="题干文本" />
      </div>

      <div className="form-field">
        <div className="bank-form-options-head">
          <label className="form-label">选项 <span className="small light">（先点输入框，再点「符号」即可在光标处插入 1、2、3 或 ①②③ 等序号）</span></label>
          <div className="bank-form-symbols">
            <SymbolPicker onPick={insertOptionSymbol} />
          </div>
        </div>
        <div className="bank-form-options">
          {OPTION_LETTERS.map((letter, index) => (
            <div className="bank-form-option" key={letter}>
              <span className="bank-form-option-key">{letter}</span>
              <input
                ref={(el) => { optionRefs.current[index] = el }}
                className="input"
                value={options[index] ?? ''}
                onFocus={() => { lastFocusedOption.current = index }}
                onChange={(e) => { const next = [...options]; next[index] = e.target.value; setOptions(next) }}
                placeholder={`选项 ${letter}`}
              />
            </div>
          ))}
        </div>
      </div>

      <div className="form-row">
        <div className="form-field">
          <label className="form-label">正确答案</label>
          <input className="input" value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="如 A / AB（多选）" />
        </div>
        <div className="form-field">
          <label className="form-label">来源（可选）</label>
          <input className="input" value={source} onChange={(e) => setSource(e.target.value)} placeholder="如 2024 国考真题" />
        </div>
      </div>

      <div className="form-field">
        <label className="form-label">解析（可选）</label>
        <textarea className="textarea" value={analysis} onChange={(e) => setAnalysis(e.target.value)} placeholder="解析文本" />
      </div>

      <div className="form-actions">
        <button className="btn" onClick={onCancel}>取消</button>
        <button className="btn btn-primary" onClick={submit}><Icon name="save" size={16} /> {initial ? '保存修改' : '加入题库'}</button>
      </div>

      {pendingSave && (
        <Modal
          title="是否添加到拆题策略优化流程"
          onClose={() => { setPendingSave(null); onConfirmOpenChange?.(false) }}
        >
          <p className="form-hint" style={{ marginTop: 0 }}>
            本次校对改动会被记录为拆题规则：文本修正对所有题目生效，答案 / 模块 / 类别修正仅对同一道题生效。
            确认后，后续拆题会自动应用这些规则，避免同类错误再次出现。
          </p>
          <div className="form-actions">
            <button className="btn" onClick={() => finishSave(false)}>仅保存</button>
            <button className="btn btn-primary" onClick={() => finishSave(true)}><Icon name="check" size={15} /> 保存并添加</button>
          </div>
        </Modal>
      )}
    </>
  )
}
