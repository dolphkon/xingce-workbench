import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

/** A4 宽度 595pt × 1.28 ≈ 762px，与 760px 写作宽度一致 */
const PAGE_SCALE = 1.28
/** 视口外预渲染范围：滚动时前后各预热一页，避免露出空白 */
const PRELOAD_MARGIN = 720
/** 同时最多两页渲染任务，避免一次性把主线程/worker 占满 */
const MAX_PARALLEL = 2
/** 单页 canvas 像素上限，防止高 DPR 大页吃掉显存 */
const MAX_PAGE_PIXELS = 4_000_000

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

interface PageSlot {
  el: HTMLDivElement
  pageNumber: number
  rendered: boolean
}

/**
 * PDF 逐页渲染：每一页占位槽都是文档流中的普通 div，滚动容器天然拥有完整高度；
 * 只有视口附近（含前后预加载区）的页面才真正渲染成 canvas。
 *
 * 旧实现把全部页面一次性渲染完才显示，几十页文档首屏要等数秒且占用数百 MB 显存；
 * 手写态画布又覆盖整张纸，两者叠加造成加载与书写卡顿。现在先建槽立即可滚动，
 * 再按需渲染并限制并发，卸载时取消在途任务，避免切换文档后旧页继续绘制。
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

    let pdf: PDFDocumentProxy | null = null
    let observer: IntersectionObserver | null = null
    const renderTasks = new Set<{ cancel: () => void }>()
    const slots: PageSlot[] = []
    const queue: number[] = []
    let running = 0

    /** 并发渲染队列：一页完成后再取下一页，滚动快时也不会堆积任务 */
    const pump = () => {
      if (cancelled || running >= MAX_PARALLEL || !pdf || !queue.length) return
      const index = queue.shift()
      if (index === undefined) return
      const slot = slots[index]
      if (!slot || slot.rendered || slot.el.childElementCount) { pump(); return }
      slot.rendered = true
      running += 1
      void (async () => {
        let task: RenderTask | null = null
        try {
          const page = await pdf!.getPage(slot.pageNumber)
          if (cancelled) { page.cleanup(); return }
          const viewport = page.getViewport({ scale: PAGE_SCALE })
          const dpr = Math.min(
            2,
            window.devicePixelRatio || 1,
            Math.sqrt(MAX_PAGE_PIXELS / Math.max(1, viewport.width * viewport.height)),
          )
          const canvas = document.createElement('canvas')
          canvas.className = 'fr-pdf-canvas'
          canvas.width = Math.max(1, Math.round(viewport.width * dpr))
          canvas.height = Math.max(1, Math.round(viewport.height * dpr))
          const ctx = canvas.getContext('2d')
          if (ctx) {
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
            task = page.render({ canvasContext: ctx, viewport })
            renderTasks.add(task)
            await task.promise
            if (!cancelled) slot.el.appendChild(canvas)
          }
          page.cleanup()
        } catch {
          // 单页渲染失败只回退该页，允许下次滚动重试；其余页面不受影响
          slot.rendered = false
        } finally {
          if (task) renderTasks.delete(task)
          running -= 1
          pump()
        }
      })()
    }

    const init = async () => {
      // 按需加载：pdf.js 体积较大，只在真正打开 PDF 时才下载，避免拖慢首屏
      const pdfjs = await import('pdfjs-dist')
      if (cancelled) return
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
      const loadingTask = pdfjs.getDocument({ data: data.slice(0) })
      pdf = await loadingTask.promise
      if (cancelled) { void pdf.destroy(); return }

      // 先只取每页尺寸建立占位槽：首屏立即可见、可滚动，不必等全部页面绘制完
      const dimensions: { w: number; h: number }[] = []
      for (let i = 1; i <= pdf.numPages; i += 1) {
        const page = await pdf.getPage(i)
        if (cancelled) { page.cleanup(); break }
        const viewport = page.getViewport({ scale: PAGE_SCALE })
        dimensions.push({ w: Math.round(viewport.width), h: Math.round(viewport.height) })
        page.cleanup()
      }
      if (cancelled || !dimensions.length) return

      const fragment = document.createDocumentFragment()
      dimensions.forEach((size, index) => {
        const slot = document.createElement('div')
        slot.className = 'fr-pdf-page'
        slot.dataset.page = String(index + 1)
        slot.style.width = `${size.w}px`
        slot.style.aspectRatio = `${size.w} / ${size.h}`
        slots.push({ el: slot, pageNumber: index + 1, rendered: false })
        fragment.appendChild(slot)
      })
      host.appendChild(fragment)
      setStatus('ready')

      observer = new IntersectionObserver((entries) => {
        if (!observer) return
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          const index = Number((entry.target as HTMLElement).dataset.page) - 1
          for (let i = Math.max(0, index - 1); i <= Math.min(slots.length - 1, index + 1); i += 1) {
            if (!slots[i].rendered && !queue.includes(i)) queue.push(i)
          }
          observer.unobserve(entry.target)
          pump()
        }
      }, { root: host.closest('.fr-scroll') ?? null, rootMargin: `${PRELOAD_MARGIN}px 0px` })
      slots.forEach((slot) => observer!.observe(slot.el))
    }
    init().catch(() => { if (!cancelled) setStatus('error') })

    return () => {
      cancelled = true
      observer?.disconnect()
      renderTasks.forEach((task) => { try { task.cancel() } catch { /* 任务已结束 */ } })
      renderTasks.clear()
      host.replaceChildren()
      if (pdf) void pdf.destroy()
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
