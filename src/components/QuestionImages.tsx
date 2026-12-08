import { useState, type ReactNode } from 'react'
import ImageLightbox from './ImageLightbox'

interface Props {
  images: string[]
  altPrefix?: string
  /** detail：详情页/练习页完整大图；thumb：录入表单缩略图 */
  variant?: 'detail' | 'thumb'
  className?: string
  /** 每张图下方的自定义操作区（如 OCR / 删除按钮） */
  renderActions?: (index: number) => ReactNode
}

/**
 * 题目图片统一展示：图片按原始比例完整显示（object-fit: contain），
 * 不会再因固定高度 + cover 裁掉图形推理题两侧的 A/B/C/D 选项；点击可开灯箱看大图。
 */
export default function QuestionImages({
  images, altPrefix = '题目图片', variant = 'detail', className = '', renderActions,
}: Props) {
  const [viewing, setViewing] = useState<number | null>(null)

  // 缓存降级（localStorage lite）把图片二进制剥离成空串。空 src 在多数浏览器不触发 onError，
  // 会直接渲染 alt 文本（「共用材料 1」等占位字样）。这里在渲染前统一过滤空图，
  // 从源头杜绝裂图；IndexedDB 完整图异步返回后本组件会以非空 images 重新渲染。
  const validImages = (images ?? []).filter((src) => typeof src === 'string' && src.trim().length > 0)
  if (!validImages.length) return null

  return (
    <>
      <div className={`question-images question-images-${variant} ${className}`.trim()}>
        {validImages.map((image, index) => {
          const alt = `${altPrefix} ${index + 1}`
          return (
            <div className="question-image-item" key={`${image.slice(0, 40)}-${index}`}>
              <button type="button" className="question-image-view" onClick={() => setViewing(index)} title="点击查看大图">
                <img src={image} alt={alt} onError={(e) => {
                  // 图片数据损坏/加载失败时隐藏裂图与 alt 文本，显示友好提示。
                  const el = e.currentTarget
                  el.style.visibility = 'hidden'
                  el.parentElement?.classList.add('image-load-failed')
                }} />
                <span className="question-image-zoom">查看大图</span>
              </button>
              {renderActions && <div className="question-image-actions">{renderActions(index)}</div>}
            </div>
          )
        })}
      </div>
      {viewing !== null && validImages[viewing] && (
        <ImageLightbox src={validImages[viewing]} alt={`${altPrefix} ${viewing + 1}`} onClose={() => setViewing(null)} />
      )}
    </>
  )
}
