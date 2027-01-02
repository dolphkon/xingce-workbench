// 跨段选中后无法取消回归（CSS.highlights 路径）：
// 点空白/侧栏/Esc/右键后取消；macOS/WebKit 迟到 selectionchange 回声不得画回高亮；
// 下一帧延迟删除不得误伤随后新建的选区。
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const DOC = 'e2e-cross-highlight-cancel'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

const SEED = [
  { id: 'b0', type: 'h2', html: '8.自我革命', text: '8.自我革命' },
  ...Array.from({ length: 10 }, (_, i) => ({
    id: `b${i + 1}`, type: 'text',
    html: `(${i + 1}) 党的自我革命是跳出历史周期率的______答案。勇于______，是中国共产党区别于其他政党的显著标志，也是我们党最大的优势、最鲜明的品格。`,
    text: `(${i + 1}) 党的自我革命是跳出历史周期率的______答案。勇于______，是中国共产党区别于其他政党的显著标志，也是我们党最大的优势、最鲜明的品格。`,
  })),
]
await page.addInitScript(({ id, blocks }) => {
  if (sessionStorage.getItem('e2e-chc')) return
  sessionStorage.setItem('e2e-chc', '1')
  const now = Date.now()
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id, title: 'cross highlight cancel E2E', content: '', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now, blocks,
  }]))
  localStorage.setItem('xingce-kb-selected', id)
}, { id: DOC, blocks: SEED })

await page.goto(`${BASE}#/knowledge?doc=${DOC}`)
await page.waitForSelector('.kb-be-editor')
await page.waitForTimeout(350)

const state = () => page.evaluate(() => {
  const sel = window.getSelection()
  return {
    keys: typeof CSS !== 'undefined' && CSS.highlights ? [...CSS.highlights.keys()] : [],
    marks: document.querySelectorAll('.kb-cross-mark').length,
    overlays: document.querySelectorAll('.kb-cross-overlay').length,
    nativeCollapsed: !sel || !sel.rangeCount || sel.isCollapsed,
    toolbar: Boolean(document.querySelector('.kb-be-toolbar')),
  }
})
const cleared = (s) => !s.keys.includes('kb-cross-selection') && s.marks === 0 && s.overlays === 0 && s.nativeCollapsed && !s.toolbar
const selected = (s) => s.keys.includes('kb-cross-selection') && s.marks === 0

const rect = (sel) => page.evaluate((s) => {
  const el = document.querySelector(s)
  if (!el) return null
  const r = el.getBoundingClientRect()
  return { x: r.left, y: r.top, w: r.width, h: r.height, bottom: r.bottom, right: r.right }
}, sel)

const drag = async (fromId, toId) => {
  const a = await rect(`.kb-be-block[data-block-id="${fromId}"] .kb-be-content`)
  const b = await rect(`.kb-be-block[data-block-id="${toId}"] .kb-be-content`)
  await page.mouse.move(a.x + 10, a.y + a.h / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + 10, b.y + b.h / 2, { steps: 30 })
  await page.mouse.up()
  await page.waitForTimeout(180)
}

const reset = async () => {
  await page.evaluate(() => {
    window.getSelection()?.removeAllRanges()
    if (typeof CSS !== 'undefined' && CSS.highlights) CSS.highlights.delete('kb-cross-selection')
  })
  await page.waitForTimeout(120)
}

const editorRect = await rect('.kb-be-editor')
const blankBelow = { x: editorRect.x + editorRect.w / 2, y: editorRect.bottom - 4 }
const blankRight = { x: (await rect('.fw-doc-scroll')).right - 24, y: (await rect('.kb-be-block[data-block-id="b0"] .kb-be-content')).y + 40 }
const r = {}

// ① 跨多段选中后点编辑器下方留白
await drag('b0', 'b10')
r.beforeBlank = await state()
assert.ok(selected(r.beforeBlank), '跨段选中后应呈现自定义高亮')
await page.mouse.click(blankBelow.x, blankBelow.y)
await page.waitForTimeout(220)
r.afterBlank = await state()
assert.ok(cleared(r.afterBlank), `点留白后高亮应完全消失：${JSON.stringify(r.afterBlank)}`)

// ② 点正文右侧空白 / 侧栏 / Esc / 右键后点空白均可取消
for (const [name, cancel] of [
  ['right', async () => page.mouse.click(blankRight.x, blankRight.y)],
  ['sidebar', async () => page.mouse.click(40, 300)],
  ['escape', async () => page.keyboard.press('Escape')],
  ['menu', async () => {
    const b0 = await rect('.kb-be-block[data-block-id="b0"] .kb-be-content')
    await page.mouse.click(b0.x + 20, b0.y + b0.h / 2, { button: 'right' })
    await page.waitForTimeout(120)
    await page.mouse.click(blankBelow.x, blankBelow.y)
  }],
]) {
  await reset()
  await drag('b0', 'b10')
  assert.ok(selected(await state()), `${name} 前置选中应成立`)
  await cancel()
  await page.waitForTimeout(220)
  const s = await state()
  assert.ok(cleared(s), `${name} 取消后高亮应消失：${JSON.stringify(s)}`)
  r[`cancel_${name}`] = true
}

// ③ macOS/WebKit 迟到 selectionchange 回声：取消后异步补发旧原生 Range，不得把高亮画回
await reset()
await drag('b0', 'b10')
await page.mouse.click(blankBelow.x, blankBelow.y)
await page.waitForTimeout(60)
await page.evaluate(() => {
  // 模拟 macOS/WebKit 异步补发取消前的跨段原生选区
  const first = document.querySelector('.kb-be-block[data-block-id="b0"] .kb-be-content')
  const last = document.querySelector('.kb-be-block[data-block-id="b10"] .kb-be-content')
  const range = document.createRange()
  range.setStart(first.firstChild ?? first, 0)
  range.setEnd(last, last.childNodes.length)
  const sel = window.getSelection()
  sel.removeAllRanges()
  sel.addRange(range)
  document.dispatchEvent(new Event('selectionchange'))
})
await page.waitForTimeout(240)
r.afterEcho = await state()
assert.ok(cleared(r.afterEcho), `迟到的 selectionchange 回声不得恢复高亮：${JSON.stringify(r.afterEcho)}`)

// ④ 回声窗口内快速重新拖选仍能正常建立新选区
await reset()
await drag('b0', 'b10')
await page.mouse.click(blankBelow.x, blankBelow.y)
await page.waitForTimeout(60)
await drag('b1', 'b8')
r.afterFastReselect = await state()
assert.ok(selected(r.afterFastReselect), `取消后立即重新拖选应生效：${JSON.stringify(r.afterFastReselect)}`)

// ⑤ 全选（Cmd+A）后点空白取消，且延迟删除不误删随后新建的全选高亮
await reset()
await page.keyboard.press('Meta+a')
await page.waitForTimeout(180)
r.afterSelectAll = await state()
assert.ok(selected(r.afterSelectAll), 'Cmd+A 应建立整篇文档高亮')
await page.mouse.click(blankBelow.x, blankBelow.y)
await page.waitForTimeout(220)
r.afterSelectAllCancel = await state()
assert.ok(cleared(r.afterSelectAllCancel), '全选后点空白应取消高亮')
await page.waitForTimeout(120)
await page.keyboard.press('Meta+a')
await page.waitForTimeout(180)
r.afterSecondSelectAll = await state()
assert.ok(selected(r.afterSecondSelectAll), '延迟删除不得误伤随后新建的全选高亮')

assert.deepEqual(errors, [], `页面运行期不应报错：${errors.join(' | ')}`)
console.log('e2e-cross-highlight-cancel PASS', JSON.stringify({
  afterBlank: r.afterBlank, afterEcho: r.afterEcho, afterSelectAllCancel: r.afterSelectAllCancel,
  fastReselect: selected(r.afterFastReselect), secondSelectAll: selected(r.afterSecondSelectAll),
}))
await browser.close()
process.exit(0)
