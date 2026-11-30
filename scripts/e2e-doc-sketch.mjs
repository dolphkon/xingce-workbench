// 文档手写草稿：画布只在草稿区/正文可交互/切换不残留 + 笔迹持久化 + 工具栏固定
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
  // 只注入一次：reload 后要保留刚写入的笔迹，不能被种子数据覆盖。
  // PDF data URL 的 iframe 内访问 sessionStorage 会抛 SecurityError，直接跳过。
  try {
    if (sessionStorage.getItem('e2e-sketch-seeded')) return
    sessionStorage.setItem('e2e-sketch-seeded', '1')
  } catch { return }
  const base = { content: '', category: '', tags: [], kind: 'file', fileName: 'draft.pdf', fileType: 'application/pdf', fileData, createdAt: Date.now(), updatedAt: Date.now() }
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([
    { ...base, id: 'e2e-draft-doc', title: '草稿笔记' },
    { ...base, id: 'e2e-draft-doc2', title: '草稿笔记二' },
  ]))
  localStorage.setItem('xingce-kb-selected', 'e2e-draft-doc')
}, { fileData: makePdf() })

const r = {}
const canvasStats = () => page.evaluate(() => {
  const canvas = document.querySelector('.fr-draft-note .ds-layer canvas')
  if (!canvas) return { cw: 0, ch: 0, nonEmpty: 0 }
  const ctx = canvas.getContext('2d')
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
  let nonEmpty = 0
  for (let i = 3; i < data.length; i += 4) if (data[i] > 0) nonEmpty += 1
  return { cw: canvas.width, ch: canvas.height, nonEmpty }
})
const enterSketch = async () => {
  await page.locator('.fr-tool-text', { hasText: '手写草稿' }).first().click()
  await page.waitForSelector('.fr-draft-note .ds-layer', { timeout: 6000 })
  await page.waitForTimeout(250)
}

await page.goto(BASE + '#/knowledge?doc=e2e-draft-doc')
await page.waitForSelector('.fr-embedded .fr-frame', { timeout: 12000 })
await page.waitForTimeout(300)

// 1) 普通阅读：无草稿区、无画布、无工具栏，正文 iframe 可立即操作
r.readMode = await page.evaluate(() => ({
  note: document.querySelectorAll('.fr-draft-note').length,
  layer: document.querySelectorAll('.ds-layer').length,
  tools: document.querySelectorAll('.ds-tools').length,
  framePe: getComputedStyle(document.querySelector('.fr-frame')).pointerEvents,
}))

// 2) 进入手写：草稿区出现，画布只挂在草稿区内部，正文 iframe 仍可交互
await enterSketch()
r.note = await page.evaluate(() => {
  const note = document.querySelector('.fr-draft-note')
  const paper = document.querySelector('.fr-paper')
  const scroll = document.querySelector('.fr-scroll')
  const layer = note.querySelector('.ds-layer')
  const lr = layer.getBoundingClientRect()
  const nr = note.getBoundingClientRect()
  return {
    insidePaper: paper.contains(note),
    height: Math.round(nr.height),
    bg: getComputedStyle(note).backgroundColor,
    bgImage: getComputedStyle(note).backgroundImage,
    scrollBg: getComputedStyle(scroll).backgroundColor,
    label: note.querySelector('.fr-draft-note-label')?.textContent.trim() ?? '',
    layerInsideNote: Boolean(layer),
    layerNotOnPaper: document.querySelectorAll('.fr-paper > .ds-layer').length === 0,
    layerMatchesNote: Math.abs(lr.width - nr.width) < 4 && Math.abs(lr.height - nr.height) < 4,
    framePe: getComputedStyle(document.querySelector('.fr-frame')).pointerEvents,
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

// 3) 在草稿区画一笔：笔迹落盘并真实绘制；画布尺寸只跟草稿区相关
await page.locator('.fr-draft-note').scrollIntoViewIfNeeded()
const noteBox = await page.locator('.fr-draft-note').boundingBox()
r.noteBox = { x: Math.round(noteBox.x), y: Math.round(noteBox.y), w: Math.round(noteBox.width), h: Math.round(noteBox.height) }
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

// 4) 切换文档：自动退出手写、无画布/工具栏残留，新文档笔迹独立
await page.goto(BASE + '#/knowledge?doc=e2e-draft-doc2')
await page.waitForTimeout(500)
r.switched = await page.evaluate(() => ({
  note: document.querySelectorAll('.fr-draft-note').length,
  layer: document.querySelectorAll('.ds-layer').length,
  tools: document.querySelectorAll('.ds-tools').length,
  framePe: getComputedStyle(document.querySelector('.fr-frame')).pointerEvents,
}))
await enterSketch()
r.switchedBlank = await canvasStats()

// 5) 回到原文档 + 刷新：默认不进手写；再进手写后笔迹仍在
await page.goto(BASE + '#/knowledge?doc=e2e-draft-doc')
await page.reload()
await page.waitForSelector('.fr-embedded .fr-frame', { timeout: 12000 })
await page.waitForTimeout(300)
r.afterReloadIdle = await page.evaluate(() => ({
  note: document.querySelectorAll('.fr-draft-note').length,
  layer: document.querySelectorAll('.ds-layer').length,
}))
await enterSketch()
r.reloaded = await canvasStats()

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const ok = errors.length === 0
  && r.readMode.note === 0 && r.readMode.layer === 0 && r.readMode.tools === 0 && r.readMode.framePe === 'auto'
  && r.note.insidePaper && r.note.height >= 200 && r.note.bg !== r.note.scrollBg && r.note.label === '草稿笔记'
  && r.note.bgImage === 'none' && r.note.layerInsideNote && r.note.layerNotOnPaper && r.note.layerMatchesNote
  && r.note.framePe === 'auto'
  && r.tools.position === 'fixed' && r.tools.box.y >= r.tools.barBottom && r.tools.box.x >= r.tools.paperRight
  && r.toolsAfterScrollY === r.tools.box.y
  && r.savedStrokes >= 1 && r.drawn.cw > 300 && r.drawn.ch < 1200 && r.drawn.nonEmpty > 0
  && r.switched.note === 0 && r.switched.layer === 0 && r.switched.tools === 0 && r.switched.framePe === 'auto'
  && r.switchedBlank.nonEmpty === 0
  && r.afterReloadIdle.note === 0 && r.afterReloadIdle.layer === 0
  && r.reloaded.cw > 300 && r.reloaded.nonEmpty > 0
console.log(ok ? '\nE2E PASS: 草稿区隔离/正文可交互/切换无残留/笔迹持久化验证通过' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)
