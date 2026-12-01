// 文档手写草稿：PDF/pdf.js 逐页渲染 + 手写态直接滚动 + 单色工具栏 +
// Word 笔迹即时显示与持久化 / 切换无残留 / 工具栏固定
import { chromium } from 'playwright-core'
import JSZip from 'jszip'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

/** 生成 6 页 PDF（白底 + 页码），用于验证手写态滚动多页 */
function makePdf(pages = 6) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${i + 3} 0 R`).join(' ')}] /Count ${pages} >>`,
  ]
  for (let i = 0; i < pages; i += 1) {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${2 * pages + 3} 0 R >> >> /Contents ${i + 3 + pages} 0 R >>`)
  }
  for (let i = 0; i < pages; i += 1) {
    objects.push(`<< /Length 40 >>\nstream\nBT /F1 24 Tf 40 760 Td (PAGE ${i + 1}) Tj ET\nendstream`)
  }
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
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
  const text = String(e)
  if (!text.includes('localStorage') && !text.includes('data:')) errors.push(text)
})
await page.addInitScript(({ fileData, docxData, bigData }) => {
  // 只注入一次：reload 后要保留刚写入的笔迹，不能被种子数据覆盖。
  try {
    if (sessionStorage.getItem('e2e-sketch-seeded')) return
    sessionStorage.setItem('e2e-sketch-seeded', '1')
  } catch { return }
  const base = { content: '', category: '', tags: [], kind: 'file', createdAt: Date.now(), updatedAt: Date.now() }
  const docs = [
    { ...base, id: 'e2e-draft-doc', title: 'draft.pdf', fileName: 'draft.pdf', fileType: 'application/pdf', fileData },
    { ...base, id: 'e2e-draft-doc2', title: 'draft2.pdf', fileName: 'draft2.pdf', fileType: 'application/pdf', fileData },
    { ...base, id: 'e2e-big-pdf', title: 'big.pdf', fileName: 'big.pdf', fileType: 'application/pdf', fileData: bigData },
    { ...base, id: 'e2e-word-doc', title: 'draft.docx', fileName: 'draft.docx', fileType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', fileData: docxData },
  ]
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify(docs))
  localStorage.setItem('xingce-kb-selected', 'e2e-draft-doc')
}, { fileData: pdfData, docxData, bigData: makePdf(24) })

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
/** 在视口坐标落笔：滚动后不能用页面内 boundingBox（可能已滚出视口） */
const drawAtViewport = async (x, y, dx, dy, wait = 120) => {
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 10 })
  await page.mouse.up()
  if (wait) await page.waitForTimeout(wait)
}
const scrollTop = () => page.locator('.fr-scroll').evaluate((el) => Math.round(el.scrollTop))

await page.goto(BASE + '#/knowledge?doc=e2e-draft-doc')
await page.waitForSelector('.fr-embedded .fr-pdf-page', { timeout: 20000 })
await page.waitForTimeout(300)

// 1) 普通阅读：无画布/工具栏，PDF 逐页渲染且滚动容器有完整高度
r.readMode = await page.evaluate(() => {
  const scroll = document.querySelector('.fr-scroll')
  return {
    note: document.querySelectorAll('.fr-draft-note').length,
    layer: document.querySelectorAll('.ds-layer').length,
    tools: document.querySelectorAll('.ds-tools').length,
    pages: document.querySelectorAll('.fr-pdf-page').length,
    renderedPages: document.querySelectorAll('.fr-pdf-canvas').length,
    scrollable: scroll.scrollHeight > scroll.clientHeight + 200,
  }
})

// 1b) 24 页大文档：先建全部占位槽（滚动高度完整），只渲染视口附近页面，滚动后再补渲染
const bigStart = Date.now()
await page.goto(BASE + '#/knowledge?doc=e2e-big-pdf')
await page.waitForSelector('.fr-pdf-page', { timeout: 20000 })
r.bigLoadMs = Date.now() - bigStart
await page.waitForTimeout(350)
r.bigInitial = await page.evaluate(() => ({
  slots: document.querySelectorAll('.fr-pdf-page').length,
  rendered: document.querySelectorAll('.fr-pdf-canvas').length,
  scrollable: (() => { const s = document.querySelector('.fr-scroll'); return s.scrollHeight > s.clientHeight * 8 })(),
}))
await page.locator('.fr-scroll').evaluate((el) => { el.scrollTop = Math.round(el.scrollHeight / 2) })
await page.waitForTimeout(700)
r.bigAfterScroll = await page.evaluate(() => document.querySelectorAll('.fr-pdf-canvas').length)
// 24 页长文档的手写层画布也不能无限膨胀（限制 backing store 总像素）
await enterSketch()
r.bigCanvasPixels = await page.locator('.fr-paper > .ds-layer canvas').evaluate((el) => el.width * el.height)
await exitSketch()

// 2) 进入手写：草稿框不渲染、画布挂在 .fr-paper 上、工具栏固定在红框槽位
await page.goto(BASE + '#/knowledge?doc=e2e-draft-doc')
await page.waitForSelector('.fr-embedded .fr-pdf-page', { timeout: 20000 })
await page.waitForTimeout(200)
await enterSketch()
r.sketch = await page.evaluate(() => {
  const paper = document.querySelector('.fr-paper')
  const layer = paper.querySelector(':scope > .ds-layer')
  const lr = layer.getBoundingClientRect()
  const pr = paper.getBoundingClientRect()
  const tools = document.querySelector('.ds-tools')
  const bar = document.querySelector('.fr-bar')
  const box = tools.getBoundingClientRect()
  return {
    note: document.querySelectorAll('.fr-draft-note').length,
    layerOnPaper: layer.parentElement === paper,
    layerMatchesPaper: Math.abs(lr.width - pr.width) < 4 && Math.abs(lr.height - pr.height) < 4,
    paperPointerEvents: getComputedStyle(document.querySelector('.fr-pdf-pages')).pointerEvents,
    toolsPosition: getComputedStyle(tools).position,
    toolsY: Math.round(box.y),
    barBottom: Math.round(bar.getBoundingClientRect().bottom),
    rightGap: Math.round(window.innerWidth - box.right),
    toolsLeft: Math.round(box.left),
    paperRight: Math.round(pr.right),
    canvasPixels: layer.querySelector('canvas').width * layer.querySelector('canvas').height,
  }
})
r.toolsAfterScrollY = await page.locator('.ds-tools').evaluate((el) => Math.round(el.getBoundingClientRect().y))

// 2b) 工具栏只保留红色一种；浏览/书写切换按钮已移除
r.colors = await page.evaluate(() => {
  const swatches = [...document.querySelectorAll('.qs-color-row .qs-swatch')]
  return {
    count: swatches.length,
    labels: swatches.map((el) => el.getAttribute('aria-label')),
    backgrounds: swatches.map((el) => getComputedStyle(el).backgroundColor),
    browseButtons: document.querySelectorAll('.ds-tools button[aria-label*="浏览"]').length,
  }
})

// 3) 核心回归：书写态直接滚轮滚动（不需要切换浏览模式），滚动后仍可落笔
r.scrollBefore = await scrollTop()
await page.mouse.move(700, 420)
await page.mouse.wheel(0, 600)
await page.waitForTimeout(400)
r.scrollAfter = await scrollTop()
r.scrollWorks = r.scrollAfter > r.scrollBefore + 100
r.hitAfterScroll = await page.evaluate(() => {
  const hit = document.elementFromPoint(480, 300)
  return hit ? `${hit.tagName}.${String(hit.className).slice(0, 20)}` : ''
})

r.strokesBefore = await strokeCount('e2e-draft-doc')
await drawAtViewport(480, 300, 140, 25)
r.strokesAfterScrollDraw = await strokeCount('e2e-draft-doc')
r.drawnImmediately = (await canvasStats()).nonEmpty

// 3b) 滚回顶部继续落笔 + 窗口 resize 后落笔
await page.locator('.fr-scroll').evaluate((el) => { el.scrollTop = 0 })
await page.waitForTimeout(150)
await drawAtViewport(480, 300, 130, 20)
r.strokesAfterTop = await strokeCount('e2e-draft-doc')
await page.setViewportSize({ width: 1050, height: 695 })
await page.waitForTimeout(300)
await drawAtViewport(380, 280, 120, 25)
r.strokesAfterResize = await strokeCount('e2e-draft-doc')
await page.setViewportSize({ width: 1440, height: 900 })
await page.waitForTimeout(300)

// 4) 切换文档：自动退出手写、无画布/工具栏残留，新文档笔迹独立
await page.goto(BASE + '#/knowledge?doc=e2e-draft-doc2')
await page.waitForSelector('.fr-embedded .fr-pdf-page', { timeout: 20000 })
await page.waitForTimeout(400)
r.switched = await page.evaluate(() => ({
  layer: document.querySelectorAll('.ds-layer').length,
  tools: document.querySelectorAll('.ds-tools').length,
}))
await enterSketch()
r.switchedBlank = await canvasStats()

// 5) 回到原文档 + 刷新：默认不进手写；再进手写后笔迹仍在
await page.goto(BASE + '#/knowledge?doc=e2e-draft-doc')
await page.reload()
await page.waitForSelector('.fr-embedded .fr-pdf-page', { timeout: 20000 })
await page.waitForTimeout(400)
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
await drawAtViewport(wordPaper.x + 120, wordPaper.y + 80, 140, 15)
r.wordAfterFirst = await strokeCount('e2e-word-doc')
r.wordDrawnImmediately = (await canvasStats()).nonEmpty
await drawAtViewport(wordPaper.x + 120, wordPaper.y + 120, 140, 15)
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
  && r.readMode.note === 0 && r.readMode.layer === 0 && r.readMode.tools === 0
  && r.readMode.pages === 6 && r.readMode.scrollable === true
  && r.readMode.renderedPages > 0 && r.readMode.renderedPages < r.readMode.pages
  && r.bigLoadMs < 8000 && r.bigInitial.slots === 24 && r.bigInitial.scrollable === true
  && r.bigInitial.rendered > 0 && r.bigInitial.rendered < 10 && r.bigAfterScroll > r.bigInitial.rendered
  && r.bigCanvasPixels > 0 && r.bigCanvasPixels <= 6_100_000
  && r.sketch.note === 0 && r.sketch.layerOnPaper && r.sketch.layerMatchesPaper
  && r.sketch.paperPointerEvents === 'auto'
  && r.sketch.toolsPosition === 'fixed' && r.sketch.toolsY >= r.sketch.barBottom
  && r.sketch.rightGap >= 110 && r.sketch.rightGap <= 145
  && r.sketch.toolsLeft > r.sketch.paperRight && r.sketch.canvasPixels <= 6_100_000
  && r.toolsAfterScrollY === r.sketch.toolsY
  && r.colors.count === 1 && r.colors.labels[0] === '红色画笔' && r.colors.browseButtons === 0
  && r.scrollWorks === true && String(r.hitAfterScroll).startsWith('CANVAS')
  && r.strokesBefore === 0 && r.strokesAfterScrollDraw === 1 && r.drawnImmediately > 0
  && r.strokesAfterTop === 2 && r.strokesAfterResize === 3
  && r.switched.layer === 0 && r.switched.tools === 0 && r.switchedBlank.nonEmpty === 0
  && r.afterReloadIdle.note === 0 && r.afterReloadIdle.layer === 0 && r.reloaded.cw > 300 && r.reloaded.nonEmpty > 0
  && r.wordBefore === 0 && r.wordAfterFirst === 1 && r.wordAfterSecond === 2 && r.wordAfterOutsideUp === 3
  && r.wordDrawnImmediately > 0 && r.wordReentered.nonEmpty > 0 && r.wordAfterReload.nonEmpty > 0
console.log(ok ? '\nE2E PASS: PDF逐页渲染/手写态直接滚动/单色工具栏/落笔与持久化 验证通过' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)
