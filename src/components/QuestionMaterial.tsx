import QuestionImages from './QuestionImages'
import { richHtmlForPreview } from '../lib/richText'
import { formatQuestionText } from '../lib/utils'
import type { Mistake } from '../types'

interface Props {
  item: Mistake
  className?: string
}

/** 错题库资料分析材料：纯文本/富文本 + 共用图表，布局与在线刷题材料卡一致 */
export default function QuestionMaterial({ item, className = '' }: Props) {
  const images = item.materialImages ?? []
  if (!item.material && !item.materialHtml && !images.length) return null
  // 历史 materialHtml 可能内嵌同一批图表，图片改由 materialImages 统一展示，避免重复渲染
  const richHtml = images.length ? richHtmlForPreview(item.materialHtml ?? '').replace(/<img\b[^>]*>/gi, '') : richHtmlForPreview(item.materialHtml ?? '')
  return (
    <div className={`pe-q-material mistake-material ${className}`.trim()}>
      {item.materialHtml ? (
        <div className="pe-material-rich" dangerouslySetInnerHTML={{ __html: richHtml }} />
      ) : item.material ? (
        <div className="pe-material-text">{formatQuestionText(item.material)}</div>
      ) : null}
      {!!images.length && <QuestionImages images={images} altPrefix="材料图表" className="question-images-section" />}
    </div>
  )
}
