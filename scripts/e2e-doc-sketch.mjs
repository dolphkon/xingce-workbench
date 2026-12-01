// 文档手写草稿：阅读态零画布 / 手写态无草稿框且 PDF 正文撑满纸张 / 正文可批注 /
// Word 笔迹即时显示与持久化 / 切换无残留 / 工具栏固定
import { chromium } from 'playwright-core'
import JSZip from 'jszip'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

/** 生成最小单页 PDF（白底 + 一行文字），避免依赖外部 fixture */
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

/** 生成最小 DOCX（多段文字），用于 Word 手写笔迹即时性/持久化回归 */
async function makeDocx() {
  const paragraphs = Array.from({ length: 24 }, (_, i) =>
    `<w:p><w:r><w:t>${String(i + 1).padStart(2, '0')}. Word line for handwriting regression</w:t></w:r></w:p>`).join('')
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs}<w:sectPr/></w:body></w:document>`
  const zip = new JSZip()
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`)
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`)
  zip.file('word/document.xml', documentXml)
  const buf = await zip.generateAsync({ type: 'nodebuffer' })
  return 'data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,' + buf.toString('base64')
}

const pdfData = makePdf()
const docxData = await makeDocx()
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => {
  // PDF data URL 的 iframe 内访问 localStorage 会被浏览器拒绝，与业务无关
  const text = String(e)
  if (!text.includes('localStorage') && !text.includes('data:')) errors.push(text)
})
await page.addInitScript(({ fileData, docxData }) => {
  // 只注入一次：reload 后要保留刚写入的笔迹，不能被种子数据覆盖。
  // PDF data URL 的 iframe 内访问 sessionStorage 会抛 SecurityError，直接跳过。
  try {
    if (sessionStorage.getItem('e2e-sketch-seeded')) return
    sessionStorage.setItem('e2e-sketch-seeded', '1')
  } catch { return }
  const base = { content: '', category: '', tags: [], kind: 'file', createdAt: Date.now(), updatedAt: Date.now() }
  const docs = [
    { ...base, id: 'e2e-draft-doc', title: 'draft.pdf', fileName: 'draft.pdf', fileType: 'application/pdf', fileData },
    { ...base, id: 'e2e-draft-doc2', title: 'draft2.pdf', fileName: 'draft2.pdf', fileType: 'application/pdf', fileData },
    { ...base, id: 'e2e-word-doc', title: 'draft.docx', fileName: 'draft.docx', fileType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', fileData: docxData },
  ]
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify(docs))
  localStorage.setItem('xingce-kb-selected', 'e2e-draft-doc')
}, { fileData: pdfData, docxData })

const r = {}
const canvasStats = (root = '.fr-paper > .ds-layer canvas') => page.evaluate((sel) => {
  const canvas = document.querySelector(sel)
  if (!canvas) return { cw: 0, ch: 0, nonEmpty: 0 }
  const ctx = canvas.getContext('2d')
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
  let nonEmpty = 0
  for (let i = 3; i < data.length; i += 4) if (data[i] > 0) nonEmpty += 1
  return { cw: canvas.width, ch: canvas.height, nonEmpty }
}, root)
const strokeCount = (key) => page.evaluate((docKey) => {
  const raw = localStorage.getItem(`xingce-docsketch-v2-${docKey}`)
  return raw ? JSON.parse(raw).strokes.length : 0
}, key)
const enterSketch = async () => {
  await page.locator('.fr-tool-text', { hasText: '手写草稿' }).first().click()
  await page.waitForSelector('.fr-paper > .ds-layer', { timeout: 6000 })
  await page.waitForTimeout(250)
}
const exitSketch = async () => {
  await page.locator('.fr-tool-text', { hasText: '退出手写' }).first().click()
  await page.waitForTimeout(150)
}
const drawAt = async (box, fromX, fromY, toX, toY, wait = 120) => {
  await page.mouse.move(box.x + fromX, box.y + fromY)
  await page.mouse.down()
  await page.mouse.move(box.x + toX, box.y + toY, { steps: 10 })
  await page.mouse.up()
  if (wait) await page.waitForTimeout(wait)
}

await page.goto(BASE + '#/knowledge?doc=e2e-draft-doc')
await page.waitForSelector('.fr-embedded .fr-frame', { timeout: 12000 })
await page.waitForTimeout(300)

// 1) 普通阅读：无草稿画布/工具栏，正文 iframe 可立即操作
r.readMode = await page.evaluate(() => ({
  note: document.querySelectorAll('.fr-draft-note').length,
  layer: document.querySelectorAll('.ds-layer').length,
  tools: document.querySelectorAll('.ds-tools').length,
  framePe: getComputedStyle(document.querySelector('.fr-frame')).pointerEvents,
  // 防回退：父级 height:auto 会让 iframe height:100% 塔缩成默认 150px，PDF 只露出一条
  frameH: Math.round(document.querySelector('.fr-frame').getBoundingClientRect().height),
}))

// 2) 进入手写：草稿笔记框不再渲染，画布挂 .fr-paper 覆盖整张纸，PDF iframe 撑满纸张
await enterSketch()
r.note = await page.evaluate(() => {
  const paper = document.querySelector('.fr-paper')
  const scroll = document.querySelector('.fr-scroll')
  const frame = document.querySelector('.fr-frame')
  const layer = paper.querySelector(':scope > .ds-layer')
  const lr = layer.getBoundingClientRect()
  const pr = paper.getBoundingClientRect()
  const fr = frame.getBoundingClientRect()
  const hit = document.elementFromPoint(fr.x + fr.width / 2, fr.y + Math.min(60, fr.height / 2))
  return {
    note: document.querySelectorAll('.fr-draft-note').length,
    scrollBg: getComputedStyle(scroll).backgroundColor,
    layerOnPaper: layer.parentElement === paper,
    layerMatchesPaper: Math.abs(lr.width - pr.width) < 4 && Math.abs(lr.height - pr.height) < 4,
    frameFillsPaper: fr.height >= pr.height - 4,
    framePe: getComputedStyle(frame).pointerEvents,
    hitAtFrame: hit ? `${hit.tagName}.${hit.className}`.slice(0, 60) : null,
  }
})
r.tools = await page.evaluate(() => {
  const tools = document.querySelector('.ds-tools')
  const paper = document.querySelector('.fr-paper')
  const bar = document.querySelector('.fr-bar')
  const box = tools.getBoundingClientRect()
  return {
    position: getComputedStyle(tools).position,
    box: { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width) },
    barBottom: Math.round(bar.getBoundingClientRect().bottom),
    paperRight: Math.round(paper.getBoundingClientRect().right),
    rightGap: Math.round(window.innerWidth - box.right),
    viewportWidth: window.innerWidth,
  }
})
await page.locator('.fr-scroll').evaluate((el) => { el.scrollTop = 260 })
await page.waitForTimeout(120)
r.toolsAfterScrollY = await page.locator('.ds-tools').evaluate((el) => Math.round(el.getBoundingClientRect().y))

// 2b) 手写态「浏览」：画布让出指针事件，PDF 正文可滚轮滚动；再点「书写」恢复落笔
await page.locator('.ds-tools button[aria-label="浏览 / 滚动文档"]').click()
await page.waitForTimeout(180)
r.browsing = await page.evaluate(() => {
  const frame = document.querySelector('.fr-frame')
  const r = frame.getBoundingClientRect()
  const hit = document.elementFromPoint(r.x + r.width / 2, r.y + Math.min(80, r.height / 2))
  return {
    framePe: getComputedStyle(frame).pointerEvents,
    layerPe: getComputedStyle(document.querySelector('.ds-layer')).pointerEvents,
    hitAtFrame: hit ? `${hit.tagName}.${hit.className}`.slice(0, 60) : null,
  }
})
const shotBefore = (await page.locator('.fr-scroll').screenshot()).toString('base64')
await page.mouse.move(700, 420)
await page.mouse.wheel(0, 500)
await page.waitForTimeout(400)
const shotAfter = (await page.locator('.fr-scroll').screenshot()).toString('base64')
r.wheelChanged = shotBefore !== shotAfter
await page.locator('.ds-tools button[aria-label="返回书写"]').click()
await page.waitForTimeout(180)
r.backToPen = await page.evaluate(() => ({
  framePe: getComputedStyle(document.querySelector('.fr-frame')).pointerEvents,
  layerPe: getComputedStyle(document.querySelector('.ds-layer')).pointerEvents,
}))

// 3) 核心回归：在 PDF 正文区域画一笔必须落盘且即时显示
await page.locator('.fr-scroll').evaluate((el) => { el.scrollTop = 0 })
await page.waitForTimeout(120)
const frameBox = await page.locator('.fr-frame').boundingBox()
r.strokesBefore = await strokeCount('e2e-draft-doc')
await drawAt(frameBox, 120, 50, 260, 80)
r.strokesAfterFrame = await strokeCount('e2e-draft-doc')
r.drawnImmediately = (await canvasStats()).nonEmpty

// 3b) 窗口 resize 后继续落笔
await page.setViewportSize({ width: 1050, height: 695 })
await page.waitForTimeout(300)
const frameBox2 = await page.locator('.fr-frame').boundingBox()
await drawAt(frameBox2, 200, 60, 320, 90)
r.strokesAfterResize = await strokeCount('e2e-draft-doc')
await page.setViewportSize({ width: 1440, height: 900 })
await page.waitForTimeout(300)

// 4) 切换文档：自动退出手写、无画布/工具栏残留，新文档笔迹独立
await page.goto(BASE + '#/knowledge?doc=e2e-draft-doc2')
await page.waitForTimeout(500)
r.switched = await page.evaluate(() => ({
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

// 6) Word：连续落笔即时可见、在画布外松手不丢笔、退出再进/刷新后笔迹仍在
await page.goto(BASE + '#/knowledge?doc=e2e-word-doc')
await page.waitForSelector('.fr-office-docx', { timeout: 20000 })
await page.waitForTimeout(600)
await enterSketch()
const wordPaper = await page.locator('.fr-paper').boundingBox()
r.wordBefore = await strokeCount('e2e-word-doc')
await drawAt(wordPaper, 120, 80, 260, 95)
r.wordAfterFirst = await strokeCount('e2e-word-doc')
r.wordDrawnImmediately = (await canvasStats()).nonEmpty
await drawAt(wordPaper, 120, 120, 260, 135)
r.wordAfterSecond = await strokeCount('e2e-word-doc')
// 指针在画布外释放：window 级兜底必须收笔落盘
await page.mouse.move(wordPaper.x + 120, wordPaper.y + 170)
await page.mouse.down()
await page.mouse.move(wordPaper.x + 260, wordPaper.y + 180, { steps: 8 })
await page.mouse.move(8, 8, { steps: 4 })
await page.mouse.up()
await page.waitForTimeout(150)
r.wordAfterOutsideUp = await strokeCount('e2e-word-doc')
await exitSketch()
await enterSketch()
r.wordReentered = await canvasStats()
await page.reload()
await page.waitForSelector('.fr-office-docx', { timeout: 20000 })
await page.waitForTimeout(400)
await enterSketch()
r.wordAfterReload = await canvasStats()

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const ok = errors.length === 0
  && r.readMode.note === 0 && r.readMode.layer === 0 && r.readMode.tools === 0 && r.readMode.framePe === 'auto'
  && r.readMode.frameH >= 400
  && r.note.note === 0 && r.note.layerOnPaper && r.note.layerMatchesPaper && r.note.frameFillsPaper
  && r.note.framePe === 'none' && String(r.note.hitAtFrame).startsWith('CANVAS')
  && r.tools.position === 'fixed' && r.tools.box.y >= r.tools.barBottom
  && r.tools.rightGap <= 30 && r.tools.box.x > r.tools.paperRight
  && r.toolsAfterScrollY === r.tools.box.y
  && r.browsing.framePe === 'auto' && r.browsing.layerPe === 'none' && String(r.browsing.hitAtFrame).startsWith('IFRAME')
  && r.wheelChanged === true
  && r.backToPen.framePe === 'none' && r.backToPen.layerPe === 'auto'
  && r.strokesBefore === 0 && r.strokesAfterFrame === 1 && r.strokesAfterResize === 2 && r.drawnImmediately > 0
  && r.switched.layer === 0 && r.switched.tools === 0 && r.switched.framePe === 'auto'
  && r.switchedBlank.nonEmpty === 0
  && r.afterReloadIdle.note === 0 && r.afterReloadIdle.layer === 0
  && r.reloaded.cw > 300 && r.reloaded.nonEmpty > 0
  && r.wordBefore === 0 && r.wordAfterFirst === 1 && r.wordAfterSecond === 2 && r.wordAfterOutsideUp === 3
  && r.wordDrawnImmediately > 0 && r.wordReentered.nonEmpty > 0 && r.wordAfterReload.nonEmpty > 0
console.log(ok ? '\nE2E PASS: 阅读态零画布/无草稿框正文撑满/正文可批注/Word笔迹即时持久化 验证通过' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)
