// 文档手写草稿：阅读态零画布、手写态画布覆盖整张纸可在正文批注 + 笔迹持久化 + 切换无残留 + 工具栏固定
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
  const canvas = document.querySelector('.fr-paper > .ds-layer canvas')
  if (!canvas) return { cw: 0, ch: 0, nonEmpty: 0 }
  const ctx = canvas.getContext('2d')
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
  let nonEmpty = 0
  for (let i = 3; i < data.length; i += 4) if (data[i] > 0) nonEmpty += 1
  return { cw: canvas.width, ch: canvas.height, nonEmpty }
})
const strokeCount = () => page.evaluate(() => {
  const raw = localStorage.getItem('xingce-docsketch-v2-e2e-draft-doc')
  return raw ? JSON.parse(raw).strokes.length : 0
})
const enterSketch = async () => {
  await page.locator('.fr-tool-text', { hasText: '手写草稿' }).first().click()
  await page.waitForSelector('.fr-paper > .ds-layer', { timeout: 6000 })
  await page.waitForTimeout(250)
}
const drawAt = async (box, fromX, fromY, toX, toY) => {
  await page.mouse.move(box.x + fromX, box.y + fromY)
  await page.mouse.down()
  await page.mouse.move(box.x + toX, box.y + toY, { steps: 10 })
  await page.mouse.up()
  await page.waitForTimeout(200)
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
  // 防回退：父级 height:auto 会让 iframe height:100% 塔缩成默认 150px，PDF 只露出一条
  frameH: Math.round(document.querySelector('.fr-frame').getBoundingClientRect().height),
}))

// 2) 进入手写：草稿区出现，画布挂在 .fr-paper 上覆盖整张纸，正文区域命中画布（可批注）
await enterSketch()
r.note = await page.evaluate(() => {
  const note = document.querySelector('.fr-draft-note')
  const paper = document.querySelector('.fr-paper')
  const scroll = document.querySelector('.fr-scroll')
  const frame = document.querySelector('.fr-frame')
  const layer = paper.querySelector(':scope > .ds-layer')
  const lr = layer.getBoundingClientRect()
  const pr = paper.getBoundingClientRect()
  const fr = frame.getBoundingClientRect()
  const hit = document.elementFromPoint(fr.x + fr.width / 2, fr.y + Math.min(60, fr.height / 2))
  return {
    insidePaper: paper.contains(note),
    height: Math.round(note.getBoundingClientRect().height),
    bg: getComputedStyle(note).backgroundColor,
    bgImage: getComputedStyle(note).backgroundImage,
    scrollBg: getComputedStyle(scroll).backgroundColor,
    label: note.querySelector('.fr-draft-note-label')?.textContent.trim() ?? '',
    layerOnPaper: layer.parentElement === paper,
    layerMatchesPaper: Math.abs(lr.width - pr.width) < 4 && Math.abs(lr.height - pr.height) < 4,
    framePe: getComputedStyle(frame).pointerEvents,
    hitAtFrame: hit ? `${hit.tagName}.${hit.className}`.slice(0, 60) : null,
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

// 3) 核心回归：在 PDF 正文区域画一笔必须落盘（上一轮回归的失效点）
await page.locator('.fr-scroll').evaluate((el) => { el.scrollTop = 0 })
await page.waitForTimeout(120)
const frameBox = await page.locator('.fr-frame').boundingBox()
r.strokesBefore = await strokeCount()
await drawAt(frameBox, 120, 50, 260, 80)
r.strokesAfterFrame = await strokeCount()

// 3b) 窗口 resize 后继续落笔（回归：iframe 重排后事件丢失/React 合成事件不 dispatch）
await page.setViewportSize({ width: 1050, height: 695 })
await page.waitForTimeout(300)
const frameBox2 = await page.locator('.fr-frame').boundingBox()
await drawAt(frameBox2, 200, 60, 320, 90)
r.strokesAfterResize = await strokeCount()
await page.setViewportSize({ width: 1440, height: 900 })
await page.waitForTimeout(300)

// 4) 草稿区也能落盘
const noteBox = await page.locator('.fr-draft-note').boundingBox()
r.noteBox = { x: Math.round(noteBox.x), y: Math.round(noteBox.y), w: Math.round(noteBox.width), h: Math.round(noteBox.height) }
await drawAt(noteBox, 60, 60, 200, 80)
r.strokesAfterNote = await strokeCount()
r.drawn = await canvasStats()

// 5) 切换文档：自动退出手写、无画布/工具栏残留，新文档笔迹独立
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

// 6) 回到原文档 + 刷新：默认不进手写；再进手写后笔迹仍在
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
  && r.readMode.frameH >= 400
  && r.note.insidePaper && r.note.height >= 200 && r.note.bg !== r.note.scrollBg && r.note.label === '草稿笔记'
  && r.note.bgImage === 'none' && r.note.layerOnPaper && r.note.layerMatchesPaper
  && r.note.framePe === 'none' && String(r.note.hitAtFrame).startsWith('CANVAS')
  && r.tools.position === 'fixed' && r.tools.box.y >= r.tools.barBottom && r.tools.box.x >= r.tools.paperRight
  && r.toolsAfterScrollY === r.tools.box.y
  && r.strokesBefore === 0 && r.strokesAfterFrame === 1 && r.strokesAfterResize === 2 && r.strokesAfterNote === 3
  && r.drawn.cw > 300 && r.drawn.ch < 1200 && r.drawn.nonEmpty > 0
  && r.switched.note === 0 && r.switched.layer === 0 && r.switched.tools === 0 && r.switched.framePe === 'auto'
  && r.switchedBlank.nonEmpty === 0
  && r.afterReloadIdle.note === 0 && r.afterReloadIdle.layer === 0
  && r.reloaded.cw > 300 && r.reloaded.nonEmpty > 0
console.log(ok ? '\nE2E PASS: 阅读态零画布/正文可批注/草稿区可写/切换无残留/笔迹持久化验证通过' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)
