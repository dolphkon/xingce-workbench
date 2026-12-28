// 连续输入性能回归：长文档打字不触发 O(标题数) 同步布局/全量重渲染，且编辑与大纲、持久化保持正确。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const DOC = 'e2e-typing-performance'
const PARAS = 80
const TYPED = '连续书写性能测试：中文输入abcdefghijklmnopqrstuvwxyz0123456789流畅度验证'
const SAMPLE = '中国特色社会主义进入新时代，是我国社会主要矛盾发生变化的反映，我国社会主要矛盾的变化是我们党作出中国特色社会主义进入新时代重大判断的依据。'
const NEW_TITLE = '更新后的二级标题'
const blocks = []
for (let i = 0; i < PARAS; i += 1) {
  const isHeading = i % 5 === 0
  const text = isHeading ? `第${i + 1}节 论述要点` : `${SAMPLE}（第${i + 1}段）`
  blocks.push({ id: `b${i + 1}`, type: isHeading ? 'h2' : 'text', html: text, text })
}
blocks.push({ id: 'blast', type: 'text', html: '', text: '' })

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const errors = []
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
const page = await ctx.newPage()
page.on('pageerror', (e) => errors.push(String(e)))
await page.addInitScript(({ id, blocks }) => {
  if (sessionStorage.getItem('e2e-typing-perf-seeded')) return
  sessionStorage.setItem('e2e-typing-perf-seeded', '1')
  const now = Date.now()
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id, title: '输入性能 E2E', content: '', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now, blocks,
  }]))
  localStorage.setItem('xingce-kb-selected', id)
}, { id: DOC, blocks })
await page.goto(`${BASE}#/knowledge?doc=${DOC}`)
await page.waitForSelector('.kb-be-editor .kb-be-content')
await page.waitForTimeout(250)

await page.evaluate(() => {
  window.__perf = { gBCR: 0, qS: 0 }
  const g = Element.prototype.getBoundingClientRect
  Element.prototype.getBoundingClientRect = function (...a) { window.__perf.gBCR += 1; return g.apply(this, a) }
  const q = Element.prototype.querySelector
  Element.prototype.querySelector = function (...a) { window.__perf.qS += 1; return q.apply(this, a) }
})
const scrollTop = () => page.evaluate(() => Math.round(document.querySelector('.fw-doc-scroll').scrollTop))
// 先把视口滚到末尾空块再开始打字，避免测试自身 focus() 触发浏览器滚动
await page.evaluate(() => {
  const s = document.querySelector('.fw-doc-scroll')
  s.scrollTop = s.scrollHeight
  document.querySelector('.kb-be-block[data-block-id="blast"] .kb-be-content').focus({ preventScroll: true })
})
await page.waitForTimeout(80)
const beforeScroll = await scrollTop()
for (const ch of TYPED) {
  await page.keyboard.insertText(ch)
  await page.waitForTimeout(3)
}
await page.waitForTimeout(120)
const met = await page.evaluate(() => window.__perf)
const afterScroll = await scrollTop()
const lastText = await page.evaluate(() => document.querySelector('.kb-be-block[data-block-id="blast"] .kb-be-content').textContent)

// 标题变更必须仍实时同步到右侧大纲（itemsRef 与稳定引用不能破坏大纲联动）
await page.evaluate(() => {
  const el = document.querySelector('.kb-be-block[data-block-id="b6"] .kb-be-content')
  el.focus()
  const range = document.createRange()
  range.selectNodeContents(el)
  const sel = window.getSelection()
  sel.removeAllRanges()
  sel.addRange(range)
})
await page.keyboard.insertText(NEW_TITLE)
await page.waitForTimeout(150)
const outlineHasNewTitle = await page.evaluate((title) =>
  [...document.querySelectorAll('.fw-outline-text')].some((el) => el.textContent === title), NEW_TITLE)

// 防抖落盘后重载，输入内容与标题变更均保留
await page.waitForTimeout(1000)
await page.reload()
await page.waitForSelector('.kb-be-editor .kb-be-content')
await page.waitForTimeout(250)
const persisted = await page.evaluate(({ typed, title }) => ({
  last: document.querySelector('.kb-be-block[data-block-id="blast"] .kb-be-content')?.textContent === typed,
  heading: document.querySelector('.kb-be-block[data-block-id="b6"] .kb-be-content')?.textContent === title,
}), { typed: TYPED, title: NEW_TITLE })

const r = {
  textOk: lastText === TYPED,
  lowLayoutQueries: met.gBCR < 300 && met.qS < 300,
  noScrollJump: Math.abs(afterScroll - beforeScroll) <= 2,
  outlineSync: outlineHasNewTitle,
  persisted: persisted.last && persisted.heading,
  beforeScroll,
  afterScroll,
  gBCR: met.gBCR,
  qS: met.qS,
  errors,
}
const checks = Object.entries(r).filter(([k]) => !['beforeScroll', 'afterScroll', 'gBCR', 'qS', 'errors'].includes(k))
const ok = checks.every(([, v]) => v === true) && r.errors.length === 0
console.log(JSON.stringify(r, null, 2))
console.log(ok ? 'PASS e2e-typing-performance' : 'FAIL e2e-typing-performance')
await browser.close()
process.exit(ok ? 0 : 1)
