import { useRef, useState } from 'react'
import SymbolPicker from '../../components/SymbolPicker'
import { Icon } from '../../components/ui'
import RichTextEditor from '../../components/RichTextEditor'
import { cleanBankSource } from '../../lib/bankImport'
import { mergeImagesIntoRichHtml, plainToRichText, richTextToPlain, sanitizeRichHtml, splitEditorHtml } from '../../lib/richText'
import { formatAnalysisText, formatQuestionText, uid } from '../../lib/utils'
import { BANK_CATEGORIES, BANK_MODULES, type BankCategory, type BankQuestion } from '../../types'

interface Props {
  initial?: BankQuestion
  /** 校对后直接保存，由父级同步数据 */
  onSaved: (question: BankQuestion) => void
  onCancel: () => void
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D']

/** 题库题目手动新增 / 编辑表单 */
export default function BankForm({ initial, onSaved, onCancel }: Props) {
  const [category, setCategory] = useState<BankCategory>(initial?.category ?? '单选题')
  const [module, setModule] = useState(initial?.module ?? BANK_MODULES[0])
  // 材料与题目原图合并为同一个富文本编辑区：初始化时把 images 里的原图注入编辑器，
  // 之后文字 / 图片 / 格式都在这一处统一处理；保存时再拆回 images 字段。
  const [materialHtml, setMaterialHtml] = useState(() =>
    mergeImagesIntoRichHtml(
      initial?.materialHtml || plainToRichText(formatQuestionText(initial?.material ?? '')),
      initial?.images ?? [],
    ),
  )
  const [stem, setStem] = useState(formatQuestionText(initial?.stem ?? ''))
  const [options, setOptions] = useState<string[]>(() => {
    const base = [...(initial?.options ?? [])]
    while (base.length < 4) base.push('')
    return base.slice(0, 4)
  })
  const [answer, setAnswer] = useState(initial?.answer ?? '')
  // 解析：富文本 HTML，支持直接 Ctrl/⌘+V 粘贴（或插入）图片，用图片替代公式；
  // 老数据只有纯文本 analysis，用 plainToRichText 无损转成可编辑 HTML。
  // 与错题编辑页保持同源，避免一侧有图另一侧丢失。
  const [analysisHtml, setAnalysisHtml] = useState(() => sanitizeRichHtml(
    initial?.analysisHtml || plainToRichText(formatAnalysisText(initial?.analysis ?? '')),
  ))
  const [source, setSource] = useState(() => cleanBankSource(initial?.source))
  const [error, setError] = useState('')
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
    // 单调时间戳：人工校对保存须晚于当前题目版本，避免设备时钟偏差让校对结果在
    // 同步仲裁中被云端旧版压制而丢失。
    const now = Math.max(Date.now(), Number(initial?.updatedAt ?? 0) + 1)
    // 材料与题目原图同处一个编辑器：把带控件的图片拆回 images，其余文字/排版留在 materialHtml。
    // 这样刷题页/套卷仍从 images 取原图，列表卡片也不会因 materialHtml 再渲染一遍图片。
    const split = splitEditorHtml(sanitizeRichHtml(materialHtml))
    const safeHtml = split.textHtml
    const materialText = formatQuestionText(richTextToPlain(safeHtml))
    const safeAnalysisHtml = sanitizeRichHtml(analysisHtml)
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
      analysis: richTextToPlain(safeAnalysisHtml),
      analysisHtml: safeAnalysisHtml || undefined,
      source: cleanBankSource(source.trim()) || undefined,
      images: split.images,
      createdAt: initial?.createdAt ?? now,
      updatedAt: now,
    }
    // 校对后直接保存并同步数据，不再弹窗询问是否沉淀为拆题优化规则
    onSaved(question)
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
        <label className="form-label">
          材料 / 题目原图 <span className="small light">（文字、图片、排版在此统一编辑；原图可缩放或删除，题目原图来自题库/Obsidian 同步）</span>
        </label>
        <RichTextEditor value={materialHtml} onChange={setMaterialHtml} placeholder="可粘贴文字、插入图表并拖拽调整大小" showOrderedList={false} />
      </div>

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
        <label className="form-label">解析（可选，支持粘贴/插入图片）</label>
        <div data-field="bank-analysis">
          <RichTextEditor
            value={analysisHtml}
            onChange={setAnalysisHtml}
            analysisEditor
            placeholder="解析文本，可直接 Ctrl/⌘+V 粘贴公式截图等图片"
          />
        </div>
      </div>

      <div className="form-actions">
        <button className="btn" onClick={onCancel}>取消</button>
        <button className="btn btn-primary" onClick={submit}><Icon name="save" size={16} /> {initial ? '保存修改' : '加入题库'}</button>
      </div>
    </>
  )
}
