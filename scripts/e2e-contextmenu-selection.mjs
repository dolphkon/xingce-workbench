// 右键菜单跨段复制/剪切/粘贴 + 选区颜色统一 + 页边距/大纲排版回归。
// 覆盖 3 个根因：① 右键弹出系统菜单时 selectionchange/blur 擦掉跨段选区，菜单复制/剪切/粘贴失效；
// ② 原生 ::selection 深蓝与自定义高亮浅蓝叠加，跨行选区深浅不一；③ 大纲过窄换行过多、页边距过宽。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const DOC = 'e2e-contextmenu-selection'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

await page.addInitScript(({ id }) => {
  if (sessionStorage.getItem('e2e-cm-seeded')) return
  sessionStorage.setItem('e2e-cm-seeded', '1')
  const now = Date.now()
  const long = '新时代是在新的历史条件下继续夺取中国特色社会主义伟大胜利的时代，这是很长的一段文字用来跨行换行。'
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id, title: 'contextmenu selection E2E', content: '', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now,
    blocks: [
      { id: 'h1', type: 'h1', html: '知识3 习近平新时代中国特色社会主义思想的核心要义', text: '知识3 习近平新时代中国特色社会主义思想的核心要义' },
      { id: 'h2', type: 'h2', html: '1、中国特色社会主义进入新时代的内涵', text: '1、中国特色社会主义进入新时代的内涵' },
      { id: 'b1', type: 'text', html: '段落一甲乙丙丁戊己庚辛', text: '段落一甲乙丙丁戊己庚辛' },
      { id: 'b2', type: 'text', html: long, text: long },
      { id: 'b3', type: 'text', html: '段落三午未申酉戌亥天地', text: '段落三午未申酉戌亥天地' },
    ],
  }]))
  localStorage.setItem('xingce-kb-selected', id)
}, { id: DOC })

await page.goto(`${BASE}#/knowledge?doc=${DOC}`)
await page.waitForSelector('.kb-be-editor')
await page.waitForTimeout(300)

const content = (id) => page.locator(`.kb-be-block[data-block-id="${id}"] .kb-be-content`)
const bodyTexts = () => page.evaluate(() => ['b1', 'b2', 'b3'].map((id) => document.querySelector(`.kb-be-block[data-block-id="${id}"] .kb-be-content`)?.innerText ?? ''))
const box = async (id, off) => await page.evaluate(({ id, off }) => {
  const el = document.querySelector(`.kb-be-block[data-block-id="${id}"] .kb-be-content`)
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let node, seen = 0
  while ((node = walker.nextNode())) {
    const len = node.textContent.length
    if (seen + len >= off) {
      const r = document.createRange(); r.setStart(node, off - seen); r.collapse(true)
      const rect = r.getClientRects()[0] || el.getBoundingClientRect()
      return { x: rect.left, y: rect.top + rect.height / 2 }
    }
    seen += len
  }
  const rect = el.getBoundingClientRect()
  return { x: rect.left, y: rect.top + rect.height / 2 }
}, { id, off })
const drag = async (fromId, fromOff, toId, toOff) => {
  const a = await box(fromId, fromOff), b = await box(toId, toOff)
  await page.mouse.move(a.x, a.y); await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 30 }); await page.mouse.up()
  await page.waitForTimeout(150)
}
const rightClickInSelection = async () => {
  const p = await box('b2', 4)
  await page.mouse.click(p.x, p.y, { button: 'right' })
  await page.waitForTimeout(80)
}
const hookClip = () => page.evaluate(() => {
  window.__clip = null
  document.addEventListener('copy', (e) => { window.__clip = e.clipboardData?.getData('text/plain') }, false)
  document.addEventListener('cut', (e) => { window.__clip = e.clipboardData?.getData('text/plain') }, false)
})
const fireClip = (type, data) => page.evaluate(({ type, data }) => {
  const dt = new DataTransfer()
  if (data) dt.setData('text/plain', data)
  document.dispatchEvent(new ClipboardEvent(type, { bubbles: true, cancelable: true, clipboardData: dt }))
}, { type, data })
const highlightSize = () => page.evaluate(() => CSS.highlights?.get('kb-cross-selection')?.size ?? 0)

const r = {}
const reset = async () => { await page.reload(); await page.waitForSelector('.kb-be-editor'); await page.waitForTimeout(250); await hookClip() }

// ① 右键复制：跨段选区保持，菜单复制拿到完整跨段文本
await reset()
await drag('b1', 3, 'b3', 6)
await rightClickInSelection()
r.holdAfterRightClick = await highlightSize() > 0
await fireClip('copy')
r.copyText = await page.evaluate(() => window.__clip)
r.copyOk = r.holdAfterRightClick && r.copyText?.includes('甲乙丙丁') && r.copyText?.includes('新时代') && r.copyText?.includes('段落三午未申')

// ② 右键剪切：跨段内容删除，光标回到起点
await reset()
await drag('b1', 3, 'b3', 6)
await rightClickInSelection()
await fireClip('cut')
await page.waitForTimeout(80)
const afterCut = await bodyTexts()
r.afterCut = afterCut
r.cutText = await page.evaluate(() => window.__clip)
r.cutOk = r.cutText?.includes('甲乙丙丁') && afterCut[0] === '段落一' && afterCut[1] === '' && afterCut[2].endsWith('天地')

// ③ 右键粘贴：有跨段选区时粘贴替换选区，落在起点
await reset()
await drag('b1', 3, 'b3', 6)
await rightClickInSelection()
await fireClip('paste', '粘贴文本')
await page.waitForTimeout(120)
const afterPaste = await bodyTexts()
r.afterPaste = afterPaste
r.pasteOk = afterPaste[0] === '段落一粘贴文本' && afterPaste[1] === '' && afterPaste[2].endsWith('天地')

// ④ 选区颜色统一：原生 ::selection 与自定义高亮同色
r.selectionCSS = await page.evaluate(() => {
  const rules = []
  for (const sheet of document.styleSheets) {
    try { for (const rule of sheet.cssRules) {
      if (rule.selectorText?.includes('::selection') && rule.selectorText?.includes('kb-be-editor')) rules.push(rule.cssText)
    } } catch {}
  }
  return rules
})
r.colorOk = r.selectionCSS.length >= 1 && r.selectionCSS[0].includes('rgba(47, 124, 246')

// ⑤ 页边距与大纲排版
await page.reload(); await page.waitForSelector('.fw-doc-outline'); await page.waitForTimeout(200)
r.layout = await page.evaluate(() => {
  const scroll = document.querySelector('.fw-doc-scroll')
  const canvas = document.querySelector('.fw-doc-canvas')
  const outline = document.querySelector('.fw-doc-outline')
  const items = Array.from(document.querySelectorAll('.fw-outline-text'))
  return {
    scrollPaddingLeft: parseFloat(getComputedStyle(scroll).paddingLeft),
    canvasWidth: Math.round(canvas.getBoundingClientRect().width),
    outlineWidth: Math.round(outline.getBoundingClientRect().width),
    maxLines: Math.max(...items.map((t) => Math.round(t.scrollHeight / parseFloat(getComputedStyle(t).lineHeight)))),
  }
})
// FlowUs 大纲复刻：窄面板 244px + 单行省略（maxLines = 1）
r.layoutOk = r.layout.scrollPaddingLeft <= 32 && r.layout.outlineWidth >= 240 && r.layout.maxLines <= 1

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const ok = errors.length === 0 && r.copyOk && r.cutOk && r.pasteOk && r.colorOk && r.layoutOk
console.log(ok ? 'E2E PASS: 右键菜单跨段复制/剪切/粘贴 + 选区颜色统一 + 页边距/大纲排版全部正确' : 'E2E FAIL')
process.exit(ok ? 0 : 1)
