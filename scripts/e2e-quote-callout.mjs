// 引用块卡片化复刻 + 斜杠命令清除回归：/引用 创建卡片、标题/正文编辑与持久化、未选工具保留斜杠
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const DOC = 'e2e-quote-callout'
const B = '.kb-be-editor [contenteditable]'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const errors = []
const r = {}

async function fresh() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await ctx.addInitScript(({ id }) => {
    if (sessionStorage.getItem('e2e-quote-callout-seeded')) return
    sessionStorage.setItem('e2e-quote-callout-seeded', '1')
    const now = Date.now()
    localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([
      { id, title: '引用卡片 E2E', content: '', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now,
        blocks: [{ id: 'qb0', type: 'text', html: '', text: '' }] },
    ]))
    localStorage.setItem('xingce-kb-selected', id)
  }, { id: DOC })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(`${BASE}#/knowledge?doc=${DOC}`)
  await page.waitForSelector(B, { timeout: 10000 })
  await page.waitForTimeout(250)
  return { page, ctx }
}

// 1) 空白块输入 /引用 并选择工具：斜杠必须消失，生成引用卡片
{
  const { page, ctx } = await fresh()
  await page.locator(B).first().click()
  await page.keyboard.type('/引用')
  await page.waitForTimeout(200)
  await page.locator('.kb-be-slash-item', { hasText: '引用' }).click()
  await page.waitForTimeout(220)
  r.cardCount = await page.locator('.kb-be-quote-card').count()
  r.icon = await page.locator('.kb-be-quote-icon').innerText()
  r.titleEditable = await page.locator('.kb-be-quote-title').count()
  r.textAfterSelect = await page.locator(B).first().innerText()
  r.blockClass = await page.locator('.kb-be-block').first().getAttribute('class')
  await ctx.close()
}

// 2) 编辑标题与正文（含红字强调），回车从标题落到正文；重载后完整保留
{
  const { page, ctx } = await fresh()
  await page.locator(B).first().click()
  await page.keyboard.type('/引用')
  await page.waitForTimeout(180)
  await page.locator('.kb-be-slash-item', { hasText: '引用' }).click()
  await page.waitForTimeout(200)
  await page.locator('.kb-be-quote-title').fill('学习指引')
  await page.locator('.kb-be-quote-title').press('Enter')
  r.focusInBody = await page.evaluate(() => document.activeElement?.classList.contains('kb-be-content-quote'))
  await page.evaluate(() => {
    const el = document.querySelector('.kb-be-content-quote')
    if (!el) return
    el.innerHTML = '我们将2026年10月的时事热点中的重点内容进行了汇总，重点记忆<span style="color:#d93025">标红的内容</span>。'
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await page.waitForFunction(() => {
    const docs = JSON.parse(localStorage.getItem('xingce-cache-v1-docs') || '[]')
    return docs.find((d) => d.id === 'e2e-quote-callout')?.blocks?.[0]?.type === 'quote'
  }, { timeout: 8000 }).catch(() => {})
  await page.reload()
  await page.waitForSelector('.kb-be-quote-card', { timeout: 10000 })
  await page.waitForTimeout(300)
  r.savedTitle = await page.locator('.kb-be-quote-title').inputValue()
  r.savedBody = await page.locator('.kb-be-content-quote').innerText()
  r.savedRed = await page.locator('.kb-be-content-quote span[style*="color"]').count()
  r.cardBg = await page.locator('.kb-be-quote-card').evaluate((el) => getComputedStyle(el).backgroundColor)
  r.cardRadius = await page.locator('.kb-be-quote-card').evaluate((el) => getComputedStyle(el).borderRadius)
  r.bodyIndent = await page.locator('.kb-be-content-quote').evaluate((el) => getComputedStyle(el).paddingLeft)
  await ctx.close()
}

// 3) 输入 /引用 但未选择工具（按 Escape）：斜杠命令必须保留
{
  const { page, ctx } = await fresh()
  await page.locator(B).first().click()
  await page.keyboard.type('/引用')
  await page.waitForTimeout(180)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(180)
  r.slashAfterEscape = await page.locator(B).first().innerText()
  r.menuAfterEscape = await page.locator('.kb-be-slash-menu').count()
  await ctx.close()
}

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const ok = errors.length === 0
  && r.cardCount === 1 && r.icon.trim() === 'F' && r.titleEditable === 1
  && !r.textAfterSelect.includes('/') && /kb-be-quote/.test(r.blockClass || '')
  && r.focusInBody === true
  && r.savedTitle === '学习指引' && /标红的内容/.test(r.savedBody || '') && r.savedRed >= 1
  && r.cardRadius !== '0px' && r.bodyIndent === '27px'
  && r.slashAfterEscape === '/引用' && r.menuAfterEscape === 0
console.log(ok ? '\nE2E PASS: 引用卡片复刻与斜杠清除回归通过' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)
