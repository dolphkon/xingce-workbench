// 清除格式：一次点击剥离全部行内样式并把标题/列表/引用还原为正文段落（单块 + 跨块）
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const DOC = 'e2e-clear-format-all'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

await page.addInitScript(({ id }) => {
  if (sessionStorage.getItem('e2e-clear-format-all-seeded')) return
  sessionStorage.setItem('e2e-clear-format-all-seeded', '1')
  const now = Date.now()
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id, title: '清除格式 E2E', content: '', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now,
    blocks: [
      { id: 'fmt-inline', type: 'text', html: '<b>加粗</b><i>斜体</i><u>下划线</u><span style="color:#e06c75; font-size:20px">彩色大字</span>普通', text: '加粗斜体下划线彩色大字普通' },
      { id: 'fmt-h3', type: 'h3', html: '三级标题', text: '三级标题' },
      { id: 'fmt-number', type: 'number', html: '列表一', text: '列表一' },
      { id: 'fmt-bullet', type: 'bullet', html: '无序项', text: '无序项' },
      { id: 'fmt-quote', type: 'quote', html: '引用文字', text: '引用文字' },
      { id: 'cross-a', type: 'h2', html: '跨块标题', text: '跨块标题' },
      { id: 'cross-b', type: 'quote', html: '跨块引用', text: '跨块引用' },
    ],
  }]))
  localStorage.setItem('xingce-kb-selected', id)
}, { id: DOC })

await page.goto(`${BASE}#/knowledge?doc=${DOC}`)
await page.waitForSelector('.kb-be-editor')
const r = {}
const content = (id) => page.locator(`.kb-be-block[data-block-id="${id}"] .kb-be-content`)
const clear = async () => {
  await page.locator('.kb-be-toolbar button[title="清除格式"]').click()
  await page.waitForTimeout(220)
}

// 1) 单块：每种格式分别清除，正文保留
const cases = [
  ['inline', '加粗斜体下划线彩色大字普通'],
  ['h3', '三级标题'],
  ['number', '列表一'],
  ['bullet', '无序项'],
  ['quote', '引用文字'],
]
for (const [suffix, text] of cases) {
  const el = content(`fmt-${suffix}`)
  await el.click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.waitForTimeout(180)
  await clear()
  const after = await el.evaluate((node) => ({ cls: node.className, html: node.innerHTML, text: node.innerText }))
  r[suffix] = after
  r[`${suffix}Ok`] = after.cls === 'kb-be-content kb-be-content-text'
    && !/<(b|i|u|strong|em|font|span)\b|style=|color:|font-size/i.test(after.html)
    && after.text.trim() === text
}

// 2) 跨块选区：标题 + 引用同时还原为正文
const point = (id, atEnd) => page.evaluate(({ id, atEnd }) => {
  const el = document.querySelector(`.kb-be-block[data-block-id="${id}"] .kb-be-content`)
  const walker = document.createTreeWalker(el, 4)
  let node = walker.nextNode()
  while (node && !node.textContent.trim()) node = walker.nextNode()
  const len = node.textContent.length
  const range = document.createRange()
  range.setStart(node, atEnd ? len - 1 : 0)
  range.setEnd(node, atEnd ? len : 1)
  const rect = range.getBoundingClientRect()
  return { x: Math.round(atEnd ? rect.right - 1 : rect.left + 1), y: Math.round(rect.top + rect.height / 2) }
}, { id, atEnd })
const from = await point('cross-a', false)
const to = await point('cross-b', true)
await page.mouse.move(from.x, from.y)
await page.mouse.down()
await page.mouse.move(to.x, to.y, { steps: 12 })
await page.mouse.up()
await page.waitForTimeout(220)
r.crossHighlight = await page.evaluate(() => CSS.highlights?.get('kb-cross-selection')?.size ?? 0)
r.crossToolbar = await page.locator('.kb-be-toolbar').count()
if (!r.crossToolbar) {
  // 自绘跨块选区默认不显示浮动工具栏；Cmd+A 全选整篇时才会出现
  await content('cross-a').click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.waitForTimeout(220)
  r.crossToolbarAfterCmdA = await page.locator('.kb-be-toolbar').count()
  r.crossToolbar = r.crossToolbarAfterCmdA
}
if (r.crossToolbar) await clear()
const crossA = await content('cross-a').evaluate((node) => ({ cls: node.className, text: node.innerText }))
const crossB = await content('cross-b').evaluate((node) => ({ cls: node.className, text: node.innerText }))
r.crossA = crossA
r.crossB = crossB
r.crossOk = r.crossToolbar > 0 && r.crossHighlight > 0
  && crossA.cls === 'kb-be-content kb-be-content-text' && crossA.text.trim() === '跨块标题'
  && crossB.cls === 'kb-be-content kb-be-content-text' && crossB.text.trim() === '跨块引用'

// 3) 重载后仍是正文，格式不复活
await page.keyboard.press('ControlOrMeta+S')
await page.waitForTimeout(500)
await page.reload()
await page.waitForSelector('.kb-be-editor')
await page.waitForTimeout(200)
r.persisted = await Promise.all(cases.map(([suffix]) => content(`fmt-${suffix}`).evaluate((node) => node.className)))
r.persistOk = r.persisted.every((cls) => cls === 'kb-be-content kb-be-content-text')

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const ok = errors.length === 0 && cases.every(([suffix]) => r[`${suffix}Ok`]) && r.crossOk && r.persistOk
console.log(ok ? '\nE2E PASS: 清除格式剥离全部行内样式与块级样式，文字保留且跨块生效' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)
