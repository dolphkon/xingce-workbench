// 文档手写草稿：画布尺寸/笔迹持久化 + 草稿笔记区作为文档内容 + 工具栏固定不遮挡
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

/** 生成最小单页 PDF（白色页面 + 一行文字），避免依赖外部 fixture */
function makePdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    '<< /Length 44 >>\nstream\nBT /F1 24 Tf 72 760 Td (HELLO) Tj ET\nendstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = []
  objects.forEach((body, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${body}\nendobj\n` })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  offsets.forEach((o) => { pdf += `${String(o).padStart(10, '0')} 00000 n \n` })
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return 'data:application/pdf;base64,' + Buffer.from(pdf).toString('base64')
}

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => {
  // PDF data URL 的 iframe 内访问 localStorage 会被浏览器拒绝，与业务无关
  const text = String(e)
  if (!text.includes('localStorage') && !text.includes('data:')) errors.push(text)
})
await page.addInitScript(({ fileData }) => {
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id: 'e2e-draft-doc', title: '草稿笔记', content: '', category: '', tags: [],
    kind: 'file', fileName: 'draft.pdf', fileType: 'application/pdf', fileData,
    createdAt: Date.now(), updatedAt: Date.now(),
  }]))
  localStorage.setItem('xingce-kb-selected', 'e2e-draft-doc')
}, { fileData: makePdf() })

const r = {}
const canvasStats = () => page.evaluate(() => {
  const canvas = document.querySelector('.ds-layer canvas')
  if (!canvas) return { cw: 0, ch: 0, nonEmpty: 0 }
  const ctx = canvas.getContext('2d')
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
  let nonEmpty = 0
  for (let i = 3; i < data.length; i += 4) if (data[i] > 0) nonEmpty += 1
  return { cw: canvas.width, ch: canvas.height, nonEmpty }
})

await page.goto(BASE + '#/knowledge?doc=e2e-draft-doc')
await page.waitForSelector('.ds-layer', { timeout: 12000 })
await page.waitForTimeout(300)

// 1) 普通阅读时不显示草稿笔记，不占用版面
r.noteBeforeSketch = await page.locator('.fr-draft-note').count()

// 2) 进入手写：草稿区出现且无横线，工具栏 fixed 居中偏右，不遮挡顶栏
await page.locator('.fr-tool-text', { hasText: '手写' }).first().click()
await page.waitForSelector('.ds-tools', { timeout: 5000 })
await page.waitForSelector('.fr-draft-note', { timeout: 5000 })
r.note = await page.evaluate(() => {
  const note = document.querySelector('.fr-draft-note')
  const paper = document.querySelector('.fr-paper')
  const scroll = document.querySelector('.fr-scroll')
  return {
    insidePaper: paper.contains(note),
    height: Math.round(note.getBoundingClientRect().height),
    bg: getComputedStyle(note).backgroundColor,
    bgImage: getComputedStyle(note).backgroundImage,
    scrollBg: getComputedStyle(scroll).backgroundColor,
    label: note.textContent.trim(),
  }
})
r.tools = await page.evaluate(() => {
  const tools = document.querySelector('.ds-tools')
  const paper = document.querySelector('.fr-paper')
  const bar = document.querySelector('.fr-bar')
  return {
    position: getComputedStyle(tools).position,
    box: { x: Math.round(tools.getBoundingClientRect().x), y: Math.round(tools.getBoundingClientRect().y) },
    barBottom: Math.round(bar.getBoundingClientRect().bottom),
    paperRight: Math.round(paper.getBoundingClientRect().right),
  }
})
await page.locator('.fr-scroll').evaluate((el) => { el.scrollTop = 260 })
await page.waitForTimeout(120)
r.toolsAfterScrollY = await page.locator('.ds-tools').evaluate((el) => Math.round(el.getBoundingClientRect().y))

// 3) 在草稿笔记区画一笔：笔迹保存且真实绘制到画布
await page.locator('.fr-draft-note').scrollIntoViewIfNeeded()
const noteBox = await page.locator('.fr-draft-note').boundingBox()
r.noteBox = { x: Math.round(noteBox.x), y: Math.round(noteBox.y), w: Math.round(noteBox.width), h: Math.round(noteBox.height) }
r.elementAtNote = await page.evaluate(({ x, y }) => {
  const el = document.elementFromPoint(x, y)
  const layer = document.querySelector('.ds-layer')
  const canvas = layer.querySelector('canvas')
  const lr = layer.getBoundingClientRect()
  const cr = canvas.getBoundingClientRect()
  return {
    hit: el ? `${el.tagName}.${el.className}`.slice(0, 90) : null,
    layer: { x: Math.round(lr.x), y: Math.round(lr.y), w: Math.round(lr.width), h: Math.round(lr.height), cls: layer.className, pe: getComputedStyle(layer).pointerEvents, z: getComputedStyle(layer).zIndex },
    canvas: { x: Math.round(cr.x), y: Math.round(cr.y), w: Math.round(cr.width), h: Math.round(cr.height), pe: getComputedStyle(canvas).pointerEvents },
  }
}, { x: noteBox.x + 60, y: noteBox.y + 60 })
await page.mouse.move(noteBox.x + 60, noteBox.y + 60)
await page.mouse.down()
await page.mouse.move(noteBox.x + 200, noteBox.y + 80, { steps: 10 })
await page.mouse.up()
await page.waitForTimeout(250)
r.savedStrokes = await page.evaluate(() => {
  const raw = localStorage.getItem('xingce-docsketch-v2-e2e-draft-doc')
  return raw ? JSON.parse(raw).strokes.length : 0
})
r.drawn = await canvasStats()

// 4) 刷新后草稿笔迹仍正确加载渲染
await page.reload()
await page.waitForSelector('.ds-layer', { timeout: 12000 })
await page.waitForTimeout(500)
r.reloaded = await canvasStats()

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const ok = errors.length === 0
  && r.noteBeforeSketch === 0
  && r.note.insidePaper && r.note.height >= 200 && r.note.bg !== r.note.scrollBg && r.note.label === '草稿笔记'
  && r.note.bgImage === 'none'
  && r.tools.position === 'fixed' && r.tools.box.y >= r.tools.barBottom && r.tools.box.x >= r.tools.paperRight
  && r.toolsAfterScrollY === r.tools.box.y
  && r.savedStrokes >= 1 && r.drawn.cw > 300 && r.drawn.nonEmpty > 0
  && r.reloaded.cw > 300 && r.reloaded.nonEmpty > 0
console.log(ok ? '\nE2E PASS: 草稿笔记加载渲染 + 工具栏固定验证通过' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)
