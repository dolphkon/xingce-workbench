// 编辑器基础操作回归：回车拆分后的光标、块首退格/块尾删除合并、纯文本多行粘贴、
// 跨块选区粘贴、块内选区粘贴，以及空块退格/列表退格等既有行为不被破坏。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => {
  if (m.type() !== 'error') return
  const text = m.text()
  if (/Failed to load resource|ERR_CONNECTION|status of 404/.test(text)) return
  errors.push('console: ' + text)
})

const BN = '.kb-be-editor [contenteditable]'
const r = {}

const resetDoc = async (lines, title) => {
  await page.goto(BASE + '#/knowledge')
  await page.waitForSelector('.fw-new-doc', { timeout: 8000 })
  await page.locator('.fw-new-doc').click()
  await page.waitForSelector(BN, { timeout: 8000 })
  await page.locator('.fw-doc-title').fill(title)
  await page.locator(BN).first().click()
  for (const text of lines) {
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
    // 回车后焦点切换走 requestAnimationFrame，等待过短会让下一行前几个字落到上一块
    await page.waitForTimeout(120)
  }
  await page.waitForTimeout(200)
}
const texts = () => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((el) => el.textContent), BN)
const blockTypes = () => page.evaluate(() => [...document.querySelectorAll('.kb-be-editor [data-block-id]')].map((el) => el.className))
/** 按块内纯文本偏移落光标（注意不能用 Range.collapsed 判断块首/块尾） */
const setCaret = (index, offset) => page.evaluate(({ index, offset, sel }) => {
  const el = document.querySelectorAll(sel)[index]
  if (!el) return false
  el.focus()
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let node = walker.nextNode()
  let rem = offset
  while (node) {
    const len = node.textContent.length
    if (rem <= len) {
      const range = document.createRange()
      range.setStart(node, rem); range.collapse(true)
      const s = window.getSelection(); s.removeAllRanges(); s.addRange(range)
      return true
    }
    rem -= len; node = walker.nextNode()
  }
  const range = document.createRange()
  range.setStart(el, el.childNodes.length); range.collapse(true)
  const s = window.getSelection(); s.removeAllRanges(); s.addRange(range)
  return true
}, { index, offset, sel: BN })
const caret = () => page.evaluate((sel) => {
  const s = window.getSelection()
  if (!s?.rangeCount) return null
  const range = s.getRangeAt(0)
  const host = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement
  const el = host?.closest('[contenteditable]')
  let before = ''
  const walk = (parent) => {
    for (const node of Array.from(parent.childNodes)) {
      if (node === range.startContainer) {
        if (node.nodeType === 3) before += node.textContent.slice(0, range.startOffset)
        else for (const child of Array.from(node.childNodes).slice(0, range.startOffset)) before += child.textContent ?? ''
        return
      }
      if (node.nodeType === 3) { before += node.textContent ?? ''; continue }
      if (node.contains(range.startContainer)) { walk(node); return }
      before += node.textContent ?? ''
    }
  }
  // startContainer 可能是编辑容器本身（光标在块首/块尾时 setCaret(el, 0) 就是这种形态）
  if (el && range.startContainer === el) {
    for (const child of Array.from(el.childNodes).slice(0, range.startOffset)) before += child.textContent ?? ''
  } else if (el) walk(el)
  return { blockIndex: [...document.querySelectorAll(sel)].indexOf(el), offset: before.length, collapsed: s.isCollapsed }
}, BN)
const point = (index, atEnd) => page.evaluate(({ index, atEnd, sel }) => {
  const el = document.querySelectorAll(sel)[index]
  const walker = document.createTreeWalker(el, 4)
  let node = walker.nextNode()
  while (node && !node.textContent.trim()) node = walker.nextNode()
  if (!node) { const b = el.getBoundingClientRect(); return { x: Math.round(b.left + 2), y: Math.round(b.top + b.height / 2) } }
  const len = node.textContent.length
  const range = document.createRange()
  range.setStart(node, atEnd ? Math.max(0, len - 1) : 0)
  range.setEnd(node, atEnd ? len : Math.min(1, len))
  const rect = range.getBoundingClientRect()
  return { x: Math.round(atEnd ? rect.right - 1 : rect.left + 1), y: Math.round(rect.top + rect.height / 2) }
}, { index, atEnd, sel: BN })
const drag = async (from, to) => {
  await page.mouse.move(from.x, from.y); await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 14 }); await page.mouse.up()
  await page.waitForTimeout(180)
}
const writeClip = (text) => page.evaluate((t) => navigator.clipboard.writeText(t), text)
const readClip = () => page.evaluate(() => navigator.clipboard.readText().catch(() => ''))

// ── 1. 块首退格：与上一块合并，光标停在交界处，接着打字顺序正确 ──
await resetDoc(['AAA', 'BBB', 'CCC'], '块首退格合并')
await setCaret(1, 0)
await page.keyboard.press('Backspace')
await page.waitForTimeout(200)
r.mergePrevBlocks = await texts()
r.mergePrevCaret = await caret()
await page.keyboard.type('X')
await page.waitForTimeout(150)
r.mergePrevAfterTyping = await texts()

// ── 2. 块尾删除：与下一块合并 ──
await resetDoc(['AAA', 'BBB', 'CCC'], '块尾删除合并')
await setCaret(0, 3)
await page.keyboard.press('Delete')
await page.waitForTimeout(200)
r.mergeNextBlocks = await texts()
r.mergeNextCaret = await caret()

// ── 3. 块中回车：光标必须落在新块开头（tail 之前） ──
await resetDoc(['ABCDE'], '回车拆分光标')
await setCaret(0, 2)
await page.keyboard.press('Enter')
await page.waitForTimeout(200)
r.splitBlocks = await texts()
r.splitCaret = await caret()
await page.keyboard.type('XYZ')
await page.waitForTimeout(150)
r.splitAfterTyping = await texts()

// ── 4. 有选区时回车：选中文字被替换，不在新旧两块里重复 ──
await resetDoc(['AAA BBB CCC'], '选区回车替换')
await setCaret(0, 0)
await page.keyboard.down('Shift')
for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowRight')
await page.keyboard.up('Shift')
await page.keyboard.press('Enter')
await page.waitForTimeout(200)
r.enterWithSelection = await texts()

// ── 5. 多行纯文本粘贴：拆成独立块，head/tail 保留，光标落在末尾粘贴行 ──
await resetDoc(['ABCDE'], '多行粘贴拆块')
await setCaret(0, 1)
await writeClip('行1\n行2\n行3')
await page.keyboard.press('Meta+v')
await page.waitForTimeout(300)
r.pasteLinesBlocks = await texts()
r.pasteLinesCaret = await caret()
await page.keyboard.type('!')
await page.waitForTimeout(150)
r.pasteLinesAfterTyping = await texts()

// ── 6. 块内选区粘贴：替换选中文字且保留其余内容 ──
await resetDoc(['AAA BBB CCC'], '块内选区粘贴')
await setCaret(0, 0)
await page.keyboard.down('Shift')
for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowRight')
await page.keyboard.up('Shift')
await writeClip('XYZ')
await page.keyboard.press('Meta+v')
await page.waitForTimeout(250)
r.inlinePaste = await texts()

// ── 7. 跨块选区粘贴：选区内容被替换，不再插到折叠光标处 ──
await resetDoc(['AAA', 'BBB', 'CCC'], '跨块选区粘贴')
await drag(await point(0, false), await point(1, true))
r.beforeCrossPaste = await texts()
await writeClip('ONE\nTWO')
await page.keyboard.press('Meta+v')
await page.waitForTimeout(300)
r.crossPaste = await texts()

// ── 8. 跨块复制/剪切回归：剪贴板完整、高亮收回 ──
await resetDoc(['第一段 ALPHA', '第二段 BRAVO'], '跨块复制剪切')
await drag(await point(0, false), await point(1, true))
r.copyBeforeHl = await page.evaluate(() => [...(CSS.highlights?.get('kb-cross-selection') ?? [])].map((s) => s.toString()).filter(Boolean).join('\n'))
await page.keyboard.press('Meta+c')
await page.waitForTimeout(200)
r.copyClip = await readClip()
r.copyHighlight = await page.evaluate(() => CSS.highlights?.get('kb-cross-selection')?.size ?? 0)
await page.keyboard.press('Meta+x')
await page.waitForTimeout(300)
r.cutClip = await readClip()
r.cutHighlight = await page.evaluate(() => CSS.highlights?.get('kb-cross-selection')?.size ?? 0)

// ── 9. 空块退格删除（既有行为不回退） ──
await resetDoc(['AAA', ''], '空块退格')
await setCaret(1, 0)
await page.keyboard.press('Backspace')
await page.waitForTimeout(200)
r.emptyBackspace = await texts()

// ── 10. 列表块首退格退出列表（合并逻辑不得抢先） ──
await resetDoc(['1. AAA'], '列表退格')
r.listTypeBefore = (await blockTypes())[0]
await setCaret(0, 0)
await page.keyboard.press('Backspace')
await page.waitForTimeout(200)
r.listTypeAfter = (await blockTypes())[0]
r.listTextAfter = await texts()

// ── 11. 富文本粘贴不被当作纯文本拆行 ──
await resetDoc(['AAA'], '富文本粘贴分流')
await setCaret(0, 3)
r.richPastePrevented = await page.evaluate(() => {
  const el = document.activeElement
  const data = new DataTransfer()
  data.setData('text/html', '<b>粗体</b><div>第二行</div>')
  data.setData('text/plain', '粗体\n第二行')
  const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
  el.dispatchEvent(event)
  return event.defaultPrevented
})

r.errors = errors
const ok =
  r.mergePrevBlocks[0] === 'AAABBB' && r.mergePrevBlocks.length === 3
  && r.mergePrevCaret?.blockIndex === 0 && r.mergePrevCaret?.offset === 3
  && r.mergePrevAfterTyping[0] === 'AAAXBBB'
  && r.mergeNextBlocks[0] === 'AAABBB' && r.mergeNextCaret?.offset === 3
  && r.splitBlocks[0] === 'AB' && r.splitBlocks[1] === 'CDE'
  && r.splitCaret?.blockIndex === 1 && r.splitCaret?.offset === 0
  && r.splitAfterTyping[1] === 'XYZCDE'
  && r.enterWithSelection[0] === '' && r.enterWithSelection[1] === ' CCC'
  && r.pasteLinesBlocks[0] === 'A行1' && r.pasteLinesBlocks[1] === '行2' && r.pasteLinesBlocks[2] === '行3BCDE'
  && r.pasteLinesCaret?.blockIndex === 2 && r.pasteLinesCaret?.offset === 2
  && r.pasteLinesAfterTyping[2] === '行3!BCDE'
  && r.inlinePaste[0] === 'XYZ CCC'
  && r.crossPaste[0] === 'ONE' && r.crossPaste[1] === 'TWO' && r.crossPaste.some((t) => t === 'CCC')
  && r.copyClip.includes('第一段 ALPHA') && r.copyClip.includes('第二段 BRAVO') && r.copyClip === r.copyBeforeHl
  && r.copyHighlight === 0 && r.cutHighlight === 0
  && r.emptyBackspace.length === 2 && r.emptyBackspace[0] === 'AAA'
  && r.listTypeBefore.includes('number') && !r.listTypeAfter.includes('number')
  && r.listTextAfter[0] === 'AAA'
  && r.richPastePrevented === false
  && r.errors.length === 0

console.log(JSON.stringify(r, null, 2))
console.log(ok ? '\nE2E PASS: 编辑器回车/删除/复制/粘贴/剪切操作验证通过' : '\nE2E FAIL')
await browser.close()
process.exit(ok ? 0 : 1)
