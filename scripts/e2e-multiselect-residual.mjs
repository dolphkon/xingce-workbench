// 跨段选区残留 + 剪贴板格式一致性 + 换行段距回归。
// 覆盖 4 个根因：① 抑制计数永久残留（WebView 不补发 selectionchange）→ 高亮/工具栏清不掉；
// ② clearCrossSelection 不清工具栏 → 高亮没了工具条还悬着；③ 右键菜单 Esc 取消后锁+选区残留；
// ④ 跨段复制只写 text/plain → 加粗/斜体等格式丢失；⑤ 粘贴的 p/div margin 造成段距忽大忽小。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const DOC = 'e2e-multiselect-residual'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

// 模拟 WorkBuddy WebView：无 CSS Custom Highlight API，走覆盖层路径
await page.addInitScript(() => { try { delete window.Highlight; delete window.CSS.highlights } catch {} })
await page.addInitScript(({ id }) => {
  if (sessionStorage.getItem('e2e-msr')) return
  sessionStorage.setItem('e2e-msr', '1')
  const now = Date.now()
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id, title: 'multiselect residual E2E', content: '', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now,
    blocks: [
      { id: 'b1', type: 'text', html: '<b>粗体段落一</b>普通文字甲乙', text: '粗体段落一普通文字甲乙' },
      { id: 'b2', type: 'text', html: '<i>斜体段落二</i>丙丁戊己', text: '斜体段落二丙丁戊己' },
      { id: 'b3', type: 'text', html: '目标段落庚辛壬癸', text: '目标段落庚辛壬癸' },
    ],
  }]))
  localStorage.setItem('xingce-kb-selected', id)
}, { id: DOC })

await page.goto(`${BASE}#/knowledge?doc=${DOC}`)
await page.waitForSelector('.kb-be-editor')
await page.waitForTimeout(300)

const state = () => page.evaluate(() => ({
  marks: document.querySelectorAll('.kb-cross-mark').length,
  overlays: document.querySelectorAll('.kb-cross-overlay').length,
  toolbar: Boolean(document.querySelector('.kb-be-toolbar')),
}))
const box = async (id, off) => await page.evaluate(({ id, off }) => {
  const el = document.querySelector(`.kb-be-block[data-block-id="${id}"] .kb-be-content`)
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let node, seen = 0
  while ((node = walker.nextNode())) {
    const len = node.textContent.length
    if (seen + len >= off) {
      const r = document.createRange(); r.setStart(node, off - seen); r.collapse(true)
      const rect = r.getClientRects()[0] || el.getBoundingClientRect()
      return { x: rect.left, y: rect.top + rect.height / 2 }
    }
    seen += len
  }
  const rect = el.getBoundingClientRect(); return { x: rect.left, y: rect.top + rect.height / 2 }
}, { id, off })
const drag = async (from, to) => {
  const a = await box(from[0], from[1]), b = await box(to[0], to[1])
  await page.mouse.move(a.x, a.y); await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 25 }); await page.mouse.up()
  await page.waitForTimeout(100)
}
const reset = async () => { await page.reload(); await page.waitForSelector('.kb-be-editor'); await page.waitForTimeout(250) }
const r = {}

// ① 拖选 → 点块外：高亮和工具栏都清掉（点击产生的 selectionchange 不再被陈旧抑制吞掉）
await drag(['b1', 1], ['b2', 6])
r.afterDrag = await state()
await page.mouse.click(20, 700)
await page.waitForTimeout(150)
r.afterOutside = await state()
r.outsideClearOk = r.afterDrag.marks > 0 && r.afterOutside.marks === 0 && r.afterOutside.overlays === 0 && !r.afterOutside.toolbar

// ② 全选 → 点块外：工具栏不残留
await reset()
await drag(['b1', 1], ['b2', 6])
await page.keyboard.press('Meta+a')
await page.waitForTimeout(120)
r.afterAll = await state()
await page.mouse.click(20, 700)
await page.waitForTimeout(150)
r.afterAllOutside = await state()
r.allToolbarOk = r.afterAll.toolbar && !r.afterAllOutside.toolbar && r.afterAllOutside.marks === 0

// ③ 拖选 → 右键 → Esc 取消（不点别处）→ 锁超时后选区与工具栏都收回
await reset()
await drag(['b1', 1], ['b2', 6])
const p = await box('b2', 4)
await page.mouse.click(p.x, p.y, { button: 'right' })
await page.waitForTimeout(100)
r.afterRightClick = await state()
await page.keyboard.press('Escape')
await page.waitForTimeout(1900)
r.afterEsc = await state()
r.escClearOk = r.afterRightClick.marks > 0 && r.afterEsc.marks === 0 && r.afterEsc.overlays === 0 && !r.afterEsc.toolbar

// ④ 跨段复制同时写 text/plain 与 text/html（格式保留），HTML 带标记
await reset()
await drag(['b1', 1], ['b2', 6])
await page.evaluate(() => {
  window.__clipHtml = null
  document.addEventListener('copy', (e) => { window.__clipHtml = e.clipboardData?.getData('text/html') }, false)
})
await page.keyboard.press('Meta+c')
await page.waitForTimeout(100)
r.clipHtml = await page.evaluate(() => window.__clipHtml || '')
r.copyFormatOk = /<b>/.test(r.clipHtml) && /<i>/.test(r.clipHtml) && /data-kb-cross/.test(r.clipHtml)

// ⑤ 换行/段距稳定：块内嵌套 p/div 被 CSS 归零 margin、行高继承（检查实际计算值）
r.typography = await page.evaluate(() => {
  const host = document.querySelector('.kb-be-content')
  const probe = document.createElement('p')
  probe.textContent = 'x'
  host.appendChild(probe)
  const cs = getComputedStyle(probe)
  const hostCs = getComputedStyle(host)
  const out = { pMargin: cs.marginTop, pLineHeight: cs.lineHeight, hostLineHeight: hostCs.lineHeight }
  probe.remove()
  return out
})
r.typographyOk = r.typography.pMargin === '0px' && r.typography.pLineHeight === r.typography.hostLineHeight

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const ok = errors.length === 0 && r.outsideClearOk && r.allToolbarOk && r.escClearOk && r.copyFormatOk && r.typographyOk
console.log(ok ? 'E2E PASS' : 'E2E FAIL')
process.exit(ok ? 0 : 1)
