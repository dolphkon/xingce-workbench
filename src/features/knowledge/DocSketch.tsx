import { useEffect, useRef, useState } from 'react'
import { Icon } from '../../components/ui'

const PREFIX = 'xingce-docsketch-v2-'
const LEGACY_PREFIX = 'xingce-docsketch-v1-'
/** 批注只保留红色一种，避免多色切换分散注意力；旧笔迹里的黑/蓝颜色仍可正常显示 */
const COLORS = [
  { label: '红', value: '#e54545' },
]
/** 整篇文档共用一张画布时，限制 backing store 总像素，避免几十页文档占用上百 MB 显存 */
const MAX_CANVAS_PIXELS = 6_000_000
/** 超长文档允许适度降低笔迹层分辨率：笔迹是矢量坐标，缩放后依然清晰，显存更关键 */
const MIN_CANVAS_RATIO = 0.48
type Tool = 'pen' | 'eraser'
type Point = [number, number] // 归一化坐标 0-1，保证缩放/尺寸变化时笔迹跟随

interface Stroke {
  c: string      // color
  t: Tool        // tool
  w: number      // width（CSS px）
  p: Point[]     // points
  img?: string   // 旧版 PNG 底图（兼容迁移）
}
interface SketchData { v: 2; strokes: Stroke[] }

const imageCache = new Map<string, HTMLImageElement>()
function getImage(src: string, onChange: () => void): HTMLImageElement | null {
  let img = imageCache.get(src)
  if (!img) {
    img = new Image()
    img.onload = onChange
    img.src = src
    imageCache.set(src, img)
  }
  return img.complete && img.naturalWidth ? img : null
}

function loadData(key: string, legacy: string): SketchData {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw) {
      const parsed = JSON.parse(raw) as SketchData
      if (Array.isArray(parsed.strokes)) return parsed
    }
    // 兼容旧版整图 PNG：作为底图 stroke，仅加载一次
    const old = window.localStorage.getItem(legacy)
    if (old && old.startsWith('data:image')) {
      return { v: 2, strokes: [{ c: '', t: 'pen', w: 0, p: [], img: old }] }
    }
  } catch { /* 忽略读取失败 */ }
  return { v: 2, strokes: [] }
}

/**
 * 文档手写层：笔迹以「笔画点数组」存储（JSON，通常几 KB），不再对整张画布
 * toDataURL（大文档可达数 MB，是之前书写卡顿的根因）。resize 时按归一化坐标
 * 重绘，不做昂贵的图片编解码；pointermove 用 requestAnimationFrame 增量绘制。
 */
export default function DocSketch({
  sketchKey,
  active,
  onExit,
}: {
  sketchKey: string
  active: boolean
  onExit: () => void
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const strokesRef = useRef<Stroke[]>([])
  const currentRef = useRef<Stroke | null>(null)
  const drawingRef = useRef(false)
  const drawnIndexRef = useRef(0)
  const sizeRef = useRef({ w: 0, h: 0 })
  const rectRef = useRef<DOMRect | null>(null)
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null)
  /** 只有尺寸变化/撤销/清空/初次加载才需要整幅重绘；正常收笔靠增量绘制即可 */
  const fullRedrawRef = useRef(true)
  const resizeRafRef = useRef(0)
  const [tool, setTool] = useState<Tool>('pen')
  const toolRef = useRef<Tool>(tool)
  const [color, setColor] = useState(COLORS[0].value)
  const colorRef = useRef(color)
  const activeRef = useRef(active)

  const key = `${PREFIX}${sketchKey}`
  const legacyKey = `${LEGACY_PREFIX}${sketchKey}`

  useEffect(() => { toolRef.current = tool }, [tool])
  useEffect(() => { colorRef.current = color }, [color])
  useEffect(() => { activeRef.current = active }, [active])

  const save = () => {
    try {
      window.localStorage.setItem(key, JSON.stringify({ v: 2, strokes: strokesRef.current }))
    } catch { /* 忽略存储失败 */ }
  }

  /** 全量重绘：尺寸变化、撤销、清空、笔迹加载时调用 */
  const redraw = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const { w, h } = sizeRef.current
    if (!w || !h) return
    // DPR 与总像素双上限：长文档不再申请超大 canvas，滚动与落笔都保持跟手
    const dpr = window.devicePixelRatio || 1
    const ratio = Math.max(MIN_CANVAS_RATIO, Math.min(dpr, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, w * h))))
    const declaredW = Math.round(w * ratio)
    const declaredH = Math.round(h * ratio)
    if (canvas.width !== declaredW || canvas.height !== declaredH) {
      canvas.width = declaredW
      canvas.height = declaredH
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctxRef.current = ctx
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, w, h)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const stroke of strokesRef.current) paintStroke(ctx, stroke, w, h, 1)
    drawnIndexRef.current = currentRef.current?.p.length ?? 0
    fullRedrawRef.current = false
  }

  /** 绘制一段笔画；from=1 表示整笔，>1 表示只画新增点（增量绘制） */
  function paintStroke(ctx: CanvasRenderingContext2D, stroke: Stroke, w: number, h: number, from: number) {
    if (stroke.img) {
      const image = getImage(stroke.img, () => scheduleRedraw())
      if (image) {
        ctx.save()
        ctx.globalCompositeOperation = 'source-over'
        ctx.drawImage(image, 0, 0, w, h)
        ctx.restore()
      }
      return
    }
    const points = stroke.p
    if (!points.length) return
    ctx.save()
    ctx.globalCompositeOperation = stroke.t === 'eraser' ? 'destination-out' : 'source-over'
    ctx.strokeStyle = stroke.c
    ctx.fillStyle = stroke.c
    ctx.lineWidth = stroke.w
    // from 可能因 resize/撤销与未完成的绘制帧交错而越界，收敛到合法区间，避免 undefined 坐标导致整笔丢失
    const safeFrom = Math.max(1, Math.min(from, points.length))
    const start = safeFrom - 1
    ctx.beginPath()
    ctx.moveTo(points[start][0] * w, points[start][1] * h)
    for (let i = start + 1; i < points.length; i += 1) ctx.lineTo(points[i][0] * w, points[i][1] * h)
    if (points.length === 1) {
      ctx.arc(points[0][0] * w, points[0][1] * h, stroke.w / 2, 0, Math.PI * 2)
      ctx.fill()
    } else {
      ctx.stroke()
    }
    ctx.restore()
  }

  const scheduleRedraw = () => {
    if (resizeRafRef.current) return
    resizeRafRef.current = window.requestAnimationFrame(() => {
      resizeRafRef.current = 0
      redraw()
    })
  }

  // 初始化笔迹 + 尺寸监听（rAF 合并，尺寸未变则跳过）
  useEffect(() => {
    // 切换文档：笔迹、尺寸、绘制状态必须整体复位，否则上一次的绘制帧/坐标会污染新文档
    strokesRef.current = loadData(key, legacyKey).strokes
    currentRef.current = null
    drawingRef.current = false
    drawnIndexRef.current = 0
    sizeRef.current = { w: 0, h: 0 }
    rectRef.current = null
    ctxRef.current = null
    fullRedrawRef.current = true
    const wrap = wrapRef.current
    if (!wrap) return
    const resize = () => {
      const rect = wrap.getBoundingClientRect()
      const { w, h } = sizeRef.current
      if (!rect.width || !rect.height) return
      if (Math.abs(rect.width - w) < 1 && Math.abs(rect.height - h) < 1) return
      sizeRef.current = { w: rect.width, h: rect.height }
      rectRef.current = null
      fullRedrawRef.current = true
      scheduleRedraw()
    }
    resize()
    // 即使尺寸未变（StrictMode 二次挂载、笔迹重载）也要重绘一次，否则画布停在默认 300×150
    scheduleRedraw()
    const observer = new ResizeObserver(resize)
    observer.observe(wrap)
    return () => {
      observer.disconnect()
      // StrictMode / 文档切换会重跑 effect：取消后必须清零，否则下一次 resize 被误判为「已有调度」而永远不重绘，
      // 画布停在默认 300×150，笔迹存了却不显示。
      if (resizeRafRef.current) window.cancelAnimationFrame(resizeRafRef.current)
      resizeRafRef.current = 0
    }
  }, [key, legacyKey])

  /** 落笔期间复用 pointerdown 时缓存的 rect，避免 pointermove 每帧强制布局 */
  const pointOf = (canvas: HTMLCanvasElement, event: PointerEvent): Point => {
    const rect = rectRef.current ?? canvas.getBoundingClientRect()
    return [(event.clientX - rect.left) / (rect.width || 1), (event.clientY - rect.top) / (rect.height || 1)]
  }

  // pointer 事件用原生监听而非 React 合成事件：实测在 PDF iframe（跨进程层）+
  // 窗口重排场景下，真实事件已到达 canvas 但 React 的合成系统会随机跳过 dispatch
  // （表现为落笔丢失/「手写被遮挡」）。手写层本就是纯命令式绘制，原生监听更可靠。
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const down = (event: PointerEvent) => {
      if (!activeRef.current) return
      event.preventDefault()
      // pointerId 失效（如合成事件）时 capture 会抛 NotFoundError，忽略即可，不影响落笔
      try { canvas.setPointerCapture(event.pointerId) } catch { /* 忽略 */ }
      rectRef.current = canvas.getBoundingClientRect()
      const stroke: Stroke = {
        c: toolRef.current === 'eraser' ? '#000000' : colorRef.current,
        t: toolRef.current,
        w: toolRef.current === 'eraser' ? 24 : 3,
        p: [pointOf(canvas, event)],
      }
      strokesRef.current.push(stroke)
      currentRef.current = stroke
      drawnIndexRef.current = 1
      drawingRef.current = true
      const ctx = ctxRef.current ?? canvas.getContext('2d')
      if (ctx) paintStroke(ctx, stroke, sizeRef.current.w, sizeRef.current.h, 1)
    }
    const move = (event: PointerEvent) => {
      if (!activeRef.current || !drawingRef.current || !currentRef.current) return
      event.preventDefault()
      const stroke = currentRef.current
      const point = pointOf(canvas, event)
      const last = stroke.p[stroke.p.length - 1]
      // 高频指针事件里过滤亚像素抖动：笔迹视觉不变，但点数与存储体积明显下降
      if (Math.abs((point[0] - last[0]) * sizeRef.current.w) < 0.75
        && Math.abs((point[1] - last[1]) * sizeRef.current.h) < 0.75) return
      stroke.p.push(point)
      // 同步增量绘制：Word 文档正文重排/WebView throttling 下 rAF 会被延迟甚至跳过，
      // 表现为「笔迹延迟或写了一半才出现」。这里只画最后一个新增点，开销可忽略。
      const ctx = ctxRef.current ?? canvas.getContext('2d')
      if (ctx) {
        paintStroke(ctx, stroke, sizeRef.current.w, sizeRef.current.h, drawnIndexRef.current)
        drawnIndexRef.current = stroke.p.length
      }
    }
    const up = () => {
      if (!drawingRef.current) return
      drawingRef.current = false
      currentRef.current = null
      // 只有尺寸变化/撤销/清空/加载后才需要整幅重绘；正常书写时增量绘制已与笔画一致，
      // 跳过这一步可避免长文档每抬一笔就重画全部历史笔迹造成的卡顿。
      if (fullRedrawRef.current) redraw()
      save()
    }
    const onVisibility = () => { if (document.hidden) up() }
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('pointercancel', up)
    // 不用 pointerleave 结束笔画：Word 长文档里指针跨出画布边缘会被误判抬笔，导致后半笔丢失。
    // 用 window 级兜底捕获「在画布外松手 / 切走窗口」，由 setPointerCapture + 全局监听保证落盘。
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    window.addEventListener('blur', up)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      // 退出手写/切换文档时若仍在落笔，先收笔落盘再解绑，避免最后一笔丢失
      up()
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('pointercancel', up)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      window.removeEventListener('blur', up)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  const clear = () => {
    strokesRef.current = []
    currentRef.current = null
    save()
    redraw()
  }

  const undo = () => {
    strokesRef.current.pop()
    currentRef.current = null
    save()
    redraw()
  }

  const pickColor = (value: string) => { setColor(value); setTool('pen') }
  const selectTool = (next: Tool) => { setTool(next) }

  return (
    <>
      <div
        className={`ds-layer${active ? ' active' : ''}`}
        ref={wrapRef}
        data-doc-sketch={sketchKey}
        aria-hidden="true"
      >
        <canvas
          ref={canvasRef}
        />
      </div>
      {active && (
        <div className="ds-tools" onPointerDown={(event) => event.stopPropagation()}>
          <button onClick={undo} title="撤销" aria-label="撤销"><Icon name="undo" size={17} /><span>撤销</span></button>
          <button className={tool === 'pen' ? 'active' : ''} onClick={() => selectTool('pen')} title="手写" aria-label="手写"><Icon name="edit" size={17} /><span>手写</span></button>
          <button className={tool === 'eraser' ? 'active' : ''} onClick={() => selectTool('eraser')} title="擦除" aria-label="擦除"><Icon name="eraser" size={17} /><span>擦除</span></button>
          <div className="qs-color-row" role="group" aria-label="画笔颜色">
            {COLORS.map((item) => (
              <button
                key={item.value}
                className={`qs-swatch${tool === 'pen' && color === item.value ? ' active' : ''}`}
                style={{ background: item.value }}
                onClick={() => pickColor(item.value)}
                title={`${item.label}色画笔`}
                aria-label={`${item.label}色画笔`}
              />
            ))}
          </div>
          <button onClick={clear} title="清空" aria-label="清空"><Icon name="trash" size={17} /><span>清空</span></button>
          <button onClick={onExit} title="退出手写" aria-label="退出手写"><Icon name="x" size={17} /><span>退出</span></button>
        </div>
      )}
    </>
  )
}
