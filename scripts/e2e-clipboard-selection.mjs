// 单段/多段全选、选区范围、复制/粘贴/剪切、操作后光标位置 —— 真实鼠标/键盘操作回归。
// 覆盖 4 个历史根因：① 跨段选区/全选后直接打字（中文 beforeinput 路径）不替换选区；
// ② 剪贴板仅 text/html（无 text/plain）时先删选区导致内容丢失；③ Shift+点击跨段复制首尾空行；
// ④ 段内与跨段复制/粘贴/剪切后光标位置与内容正确。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const DOC = 'e2e-clipboard-selection'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

await page.addInitScript(({ id }) => {
  if (sessionStorage.getItem('e2e-clipboard-selection-seeded')) return
  sessionStorage.setItem('e2e-clipboard-selection-seeded', '1')
  const now = Date.now()
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id, title: 'clipboard selection E2E', content: '', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now,
    blocks: [
      { id: 'b1', type: 'text', html: '段落一甲乙丙丁', text: '段落一甲乙丙丁' },
      { id: 'b2', type: 'text', html: '段落二戊己庚辛', text: '段落二戊己庚辛' },
      { id: 'b3', type: 'text', html: '段落三壬癸子丑', text: '段落三壬癸子丑' },
      { id: 'b4', type: 'text', html: '段落四寅卯辰巳', text: '段落四寅卯辰巳' },
    ],
  }]))
  localStorage.setItem('xingce-kb-selected', id)
}, { id: DOC })

await page.goto(`${BASE}#/knowledge?doc=${DOC}`)
await page.waitForSelector('.kb-be-editor')
await page.waitForTimeout(250)

const content = (id) => page.locator(`.kb-be-block[data-block-id="${id}"] .kb-be-content`)
const texts = () => page.evaluate(() => Array.from(document.querySelectorAll('.kb-be-editor .kb-be-content')).map((e) => e.innerText))
const caret = () => page.evaluate(() => {
  const sel = window.getSelection(); if (!sel?.rangeCount) return null
  const r = sel.getRangeAt(0)
  const block = (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement)?.closest?.('.kb-be-block')
  return { blockId: block?.dataset?.blockId ?? null, offset: r.startOffset }
})
const clip = () => page.evaluate(() => navigator.clipboard.readText().catch(() => 'ERR'))
const reset = async () => { await page.reload(); await page.waitForSelector('.kb-be-editor'); await page.waitForTimeout(200) }
const drag = async (fromId, toId) => {
  const a = await content(fromId).boundingBox(); const b = await content(toId).boundingBox()
  await page.mouse.move(a.x + 15, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + 60, b.y + b.height / 2, { steps: 25 })
  await page.mouse.up()
  await page.waitForTimeout(180)
}
const r = {}

// ① 中文（beforeinput）全选后打字：替换全文，光标在首块
await reset()
await content('b2').click()
await page.keyboard.press('ControlOrMeta+A')
await page.waitForTimeout(150)
await page.keyboard.type('新文字')
await page.waitForTimeout(220)
r.selectAllType = { texts: await texts(), caret: await caret() }
r.selectAllTypeOk = r.selectAllType.texts[0] === '新文字'
  && r.selectAllType.texts.slice(1).every((t) => t === '')
  && r.selectAllType.caret?.blockId === 'b1'

// ①b 英文（keydown+beforeinput 双路径）跨段选区后打字：只替换一次
await reset()
await drag('b1', 'b2')
await page.keyboard.type('ABC', { delay: 20 })
await page.waitForTimeout(220)
r.dragType = { texts: await texts(), caret: await caret() }
r.dragTypeOk = r.dragType.texts[0].startsWith('段ABC')
  && !r.dragType.texts[0].includes('甲乙丙丁')
  && r.dragType.texts[1] === '戊己庚辛'

// ①c 全选后 Backspace：清空全部，光标在首块
await reset()
await content('b2').click()
await page.keyboard.press('ControlOrMeta+A')
await page.waitForTimeout(150)
await page.keyboard.press('Backspace')
await page.waitForTimeout(200)
r.selectAllBackspace = { texts: await texts(), caret: await caret() }
r.selectAllBackspaceOk = r.selectAllBackspace.texts.every((t) => t === '')
  && r.selectAllBackspace.caret?.blockId === 'b1'

// ② 仅 text/html（无 plain）跨段粘贴：内容落地，选区被替换，不丢
await reset()
await drag('b1', 'b2')
await page.evaluate(() => {
  const dt = new DataTransfer()
  dt.setData('text/html', '<b>富文本</b>')
  document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
})
await page.waitForTimeout(220)
r.htmlOnlyPaste = { texts: await texts(), caret: await caret() }
r.htmlOnlyPasteOk = r.htmlOnlyPaste.texts[0].includes('富文本')
  && !r.htmlOnlyPaste.texts[0].includes('甲乙丙丁')
  && r.htmlOnlyPaste.texts[1] === '戊己庚辛'

// ③ Shift+点击跨段复制：块间恰好一个换行，无首尾空行
await reset()
await content('b1').click()
await page.keyboard.press('Home')
const b4box = await content('b4').boundingBox()
await page.keyboard.down('Shift')
await page.mouse.click(b4box.x + 20, b4box.y + b4box.height / 2)
await page.keyboard.up('Shift')
await page.waitForTimeout(150)
await page.keyboard.press('ControlOrMeta+C')
await page.waitForTimeout(180)
r.shiftCopy = await clip()
r.shiftCopyOk = !r.shiftCopy.startsWith('\n') && !r.shiftCopy.endsWith('\n')
  && r.shiftCopy.includes('段落二戊己庚辛') && !/\n\s*\n/.test(r.shiftCopy)

// ④ 段内复制/剪切 + 光标位置
await reset()
await content('b3').click()
await page.keyboard.press('Home')
await page.keyboard.press('Shift+ArrowRight')
await page.keyboard.press('Shift+ArrowRight')
await page.keyboard.press('ControlOrMeta+C')
await page.waitForTimeout(150)
r.innerCopy = { clip: await clip(), caret: await caret() }
r.innerCopyOk = r.innerCopy.clip === '段落' && r.innerCopy.caret?.blockId === 'b3'

// ④b 跨段剪切：选区删除、剪贴板正确、光标在起点、接着打字不跳末尾
await reset()
await drag('b1', 'b2')
await page.keyboard.press('ControlOrMeta+X')
await page.waitForTimeout(220)
r.dragCut = { texts: await texts(), clip: await clip(), caret: await caret() }
await page.keyboard.type('接着写')
await page.waitForTimeout(200)
r.afterCutType = await texts()
r.dragCutOk = r.dragCut.texts[0].startsWith('段')
  && r.dragCut.clip.includes('段落二')
  && r.dragCut.caret?.blockId === 'b1'
  && r.afterCutType[0].includes('接着写')

// ④c 段内光标处粘贴：就地插入、光标在插入内容之后
await reset()
await page.evaluate(() => navigator.clipboard.writeText('XYZ'))
await content('b2').click()
await page.keyboard.press('Home')
await page.keyboard.press('ArrowRight')
await page.keyboard.press('ArrowRight')
await page.keyboard.press('ControlOrMeta+V')
await page.waitForTimeout(220)
r.innerPaste = { texts: await texts(), caret: await caret() }
r.innerPasteOk = r.innerPaste.texts[1].includes('段落XYZ二戊己庚辛')
  && r.innerPaste.caret?.blockId === 'b2'

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const ok = errors.length === 0 && r.selectAllTypeOk && r.dragTypeOk && r.selectAllBackspaceOk
  && r.htmlOnlyPasteOk && r.shiftCopyOk && r.innerCopyOk && r.dragCutOk && r.innerPasteOk
console.log(ok ? '\nE2E PASS: 单段/多段全选+复制/粘贴/剪切+光标位置全部正确' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)
