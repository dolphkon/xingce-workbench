import { useEffect, useRef, useState } from 'react'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

/** A4 宽度 595pt × 1.28 ≈ 762px，与 760px 写作宽度一致 */
const PAGE_SCALE = 1.28

function dataUrlToArrayBuffer(dataUrl: string): ArrayBuffer | null {
  const comma = dataUrl.indexOf(',')
  if (comma < 0) return null
  const meta = dataUrl.slice(0, comma)
  const payload = dataUrl.slice(comma + 1)
  try {
    if (/;base64/i.test(meta)) {
      const binary = atob(payload.replace(/\s/g, ''))
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
      return bytes.buffer
    }
    return new TextEncoder().encode(decodeURIComponent(payload)).buffer
  } catch { return null }
}

/**
 * PDF 逐页渲染：每一页是文档流中的普通 canvas，滚动容器天然拥有完整高度。
 * 这样手写态画布覆盖其上时，滚轮与滚动条仍然顺畅，落笔也落在同一坐标系。
 * （此前用 iframe 内嵌 PDF viewer，手写态必须禁用 iframe 指针事件才能落笔，
 *  导致内外两层都滚不动，只能靠「浏览/书写」切换绕开。）
 */
export default function PdfPages({ fileData }: { fileData: string }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let cancelled = false
    host.replaceChildren()
    setStatus('loading')
    const data = dataUrlToArrayBuffer(fileData)
    if (!data) { setStatus('error'); return }

    const renderAll = async () => {
      // 按需加载：pdf.js 体积较大，只在真正打开 PDF 时才下载，避免拖慢首屏
      const pdfjs = await import('pdfjs-dist')
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
      const task = pdfjs.getDocument({ data: data.slice(0) })
      const pdf = await task.promise
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const pages: HTMLCanvasElement[] = []
      for (let i = 1; i <= pdf.numPages; i += 1) {
        if (cancelled) break
        const page = await pdf.getPage(i)
        const viewport = page.getViewport({ scale: PAGE_SCALE })
        const canvas = document.createElement('canvas')
        canvas.className = 'fr-pdf-page'
        canvas.width = Math.round(viewport.width * dpr)
        canvas.height = Math.round(viewport.height * dpr)
        canvas.style.width = `${Math.round(viewport.width)}px`
        canvas.style.height = `${Math.round(viewport.height)}px`
        const ctx = canvas.getContext('2d')
        if (!ctx) break
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        await page.render({ canvasContext: ctx, viewport }).promise
        if (cancelled) break
        pages.push(canvas)
      }
      if (!cancelled) {
        pages.forEach((canvas) => host.appendChild(canvas))
        setStatus('ready')
      }
      await pdf.destroy()
    }
    renderAll().catch(() => { if (!cancelled) setStatus('error') })

    return () => {
      cancelled = true
      host.replaceChildren()
    }
  }, [fileData])

  return (
    <div className={`fr-frame fr-pdf-pages ${status}`}>
      <div className="fr-pdf-canvas-host" ref={hostRef} />
      {status === 'loading' && <div className="fr-frame-loading"><span className="fr-spinner" /> 正在加载 PDF…</div>}
      {status === 'error' && <div className="fr-error">PDF 渲染失败</div>}
    </div>
  )
}
