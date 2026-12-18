import QuestionImages from './QuestionImages'
import { richHtmlForPreview } from '../lib/richText'
import { formatQuestionText } from '../lib/utils'
import type { Mistake } from '../types'

interface Props {
  item: Mistake
  className?: string
}

/**
 * 资料分析题的共用材料图：在线刷题（practiceSession）已把题库 images 转存为 materialImages，
 * 但从题库后台直接录入、以及历史错题仍把材料图挂在题干 images 上。此处兜底识别，
 * 保证老数据也能在题干上方看到材料，且题目卡不再重复展示同一批图。
 */
export function materialImagesOf(item: Mistake): string[] {
  const stored = item.materialImages ?? []
  if (stored.length) return stored
  return item.type === '资料分析' ? (item.images ?? []) : []
}

/** 题干专属图片：材料图已由 QuestionMaterial 展示时不再重复渲染 */
export function stemImagesOf(item: Mistake): string[] {
  if ((item.materialImages ?? []).length) return item.images ?? []
  return item.type === '资料分析' ? [] : (item.images ?? [])
}

/** 错题库资料分析材料：纯文本/富文本 + 共用图表，布局与在线刷题材料卡一致 */
export default function QuestionMaterial({ item, className = '' }: Props) {
  const images = materialImagesOf(item)
  if (!item.material && !item.materialHtml && !images.length) return null
  // 只去掉「与 materialImages 同一张」的内嵌图，避免重复；
  // 编辑时插进材料富文本的公式/图形图不在这批数组里，必须保留，否则图形推理题只剩「见上图」。
  const preview = richHtmlForPreview(item.materialHtml ?? '')
  const richHtml = images.length
    ? preview.replace(/<img\b[^>]*src=["']([^"']+)["'][^>]*>/gi, (full, src: string) => (images.includes(src) ? '' : full))
    : preview
  return (
    <div className={`pe-q-material mistake-material ${className}`.trim()}>
      {item.materialHtml ? (
        <div className="pe-material-rich" dangerouslySetInnerHTML={{ __html: richHtml }} />
      ) : item.material ? (
        <div className="pe-material-text">{formatQuestionText(item.material)}</div>
      ) : null}
      {!!images.length && <QuestionImages images={images} altPrefix="材料图表" className="pe-material-images" />}
    </div>
  )
}
