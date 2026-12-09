/**
 * E2E：验证本轮四类修复在「题库管理」界面的真实渲染：
 *  ①资料分析材料按自然段分段；②选项内链/AI提示语不泄漏；③题干专属图在分栏里可见；④材料图撑满左栏。
 */
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const errors = []
page.on('dialog', async (d) => { await d.accept() })
page.on('pageerror', (e) => {
  const msg = String(e)
  if (/tesseract|worker\.min\.js|importScripts/i.test(msg)) return
  errors.push(msg)
})

// 干净环境
await page.goto(BASE)
await page.evaluate(() => {
  for (const k of ['bank', 'papers']) {
    localStorage.removeItem(`xingce-cache-v1-${k}`)
    localStorage.removeItem(`xingce-deleted-v1-${k}`)
  }
  localStorage.removeItem('xingce-bank-seed-version')
  localStorage.removeItem('xingce-option-text-repair-version')
})
await page.goto(BASE + '#/question-bank')
await page.waitForSelector('.page-title', { timeout: 8000 })
await page.getByRole('button', { name: /载入官方题库/ }).first().click()
await page.waitForTimeout(800)
await page.evaluate(() => {
  const btn = Array.from(document.querySelectorAll('button')).find((b) => /确认入库/.test(b.textContent || ''))
  btn?.click()
})
await page.waitForTimeout(2800)

const r = {}
const openSet = async (year) => {
  const items = page.locator('.qb-set-item')
  const n = await items.count()
  for (let i = 0; i < n; i++) {
    const t = (await items.nth(i).textContent()) || ''
    if (t.includes(year)) { await items.nth(i).locator('.qb-set-main').click(); return true }
  }
  return false
}
const openDataTab = async () => {
  const tabs = page.locator('.qb-module-tab')
  const n = await tabs.count()
  for (let i = 0; i < n; i++) {
    const t = (await tabs.nth(i).textContent()) || ''
    if (t.includes('资料分析')) { await tabs.nth(i).click(); return true }
  }
  return false
}
const gotoQuestion = async (no) => {
  return page.evaluate((target) => {
    const rows = Array.from(document.querySelectorAll('.bank-shared-stem, .bank-item'))
    const row = rows.find((el) => new RegExp(`第\\s*${target}\\s*题`).test(el.textContent || ''))
    if (row) { row.scrollIntoView({ block: 'center' }); return true }
    return false
  }, no)
}

// === 2022 云南卷：材料分段 + 材料图放大 ===
r.set2022 = await openSet('2022年云南')
await page.waitForTimeout(300)
r.tab2022 = await openDataTab()
await page.waitForTimeout(400)
r.materialParagraphs = await page.evaluate(() => {
  const pane = document.querySelector('.bank-shared-material')
  return pane ? pane.querySelectorAll('.bank-item-material p').length : 0
})
r.materialImage = await page.evaluate(() => {
  const pane = document.querySelector('.bank-shared-material')
  const img = pane?.querySelector('.bank-shared-material-images img')
  if (!img) return { present: false }
  const pb = pane.getBoundingClientRect(), ib = img.getBoundingClientRect()
  return { present: true, ok: img.complete && img.naturalWidth > 0, ratio: ib.width / Math.max(1, pb.width - 32) }
})

// === 2023 云南卷：第97题选项应为文字「见上图X」，不应泄漏内链源码 ===
r.set2023 = await openSet('2023年云南')
await page.waitForTimeout(300)
await openDataTab()
await page.waitForTimeout(400)
r.q97 = await page.evaluate(() => {
  const rows = Array.from(document.querySelectorAll('.bank-shared-stem'))
  const row = rows.find((el) => /第\s*97\s*题/.test(el.textContent || ''))
  if (!row) return { found: false }
  const opts = Array.from(row.querySelectorAll('.bank-option-text')).map((el) => el.textContent || '')
  return { found: true, opts }
})
r.q97NoWikiLeak = r.q97.found && r.q97.opts.every((o) => !o.includes('![[') && !o.includes('p25_'))

// === 2024 云南卷：第45题 D 项不应串入「计算出答案」 ===
r.set2024 = await openSet('2024年云南')
await page.waitForTimeout(300)
// 切回「全部」tab 清除资料分析筛选，再用搜索框定位第45题（避免分页导致找不到）
await page.evaluate(() => {
  const tabs = Array.from(document.querySelectorAll('.qb-module-tab'))
  tabs.find((b) => /^全部/.test(b.textContent || ''))?.click()
})
await page.waitForTimeout(200)
await page.fill('.qb-inline-search input', '透物见人')
await page.waitForTimeout(500)
r.q45 = await page.evaluate(() => {
  const rows = Array.from(document.querySelectorAll('.bank-item'))
  const row = rows.find((el) => /第\s*45\s*题/.test(el.textContent || ''))
  if (!row) return { found: false, rowCount: rows.length, sample: rows.map((r) => (r.textContent || '').slice(0, 40)) }
  const opts = Array.from(row.querySelectorAll('.bank-option-text')).map((el) => el.textContent || '')
  return { found: true, opts }
})
r.q45NoPromptLeak = r.q45.found && r.q45.opts.every((o) => !o.includes('计算出答案'))

// === 2025 云南卷：第100/104/110 题题干专属图应可见 ===
r.set2025 = await openSet('2025年云南')
await page.waitForTimeout(300)
await page.fill('.qb-inline-search input', '')
await page.waitForTimeout(300)
await openDataTab()
await page.waitForTimeout(400)
for (const no of [100, 104, 110]) {
  await gotoQuestion(no)
}
r.stemImages = await page.evaluate(() => {
  const out = {}
  for (const no of [100, 104, 110]) {
    const rows = Array.from(document.querySelectorAll('.bank-shared-stem'))
    const row = rows.find((el) => new RegExp(`第\\s*${no}\\s*题`).test(el.textContent || ''))
    const imgs = row ? Array.from(row.querySelectorAll('.bank-stem-images img')) : []
    out[no] = {
      found: Boolean(row),
      count: imgs.length,
      ok: imgs.length > 0 && imgs.every((im) => im.complete && im.naturalWidth > 0),
      ratio: imgs.length && row ? imgs[0].getBoundingClientRect().width / Math.max(1, row.getBoundingClientRect().width - 28) : 0,
    }
  }
  return out
})

r.errors = errors
console.log(JSON.stringify(r, null, 2))
const pass = r.materialParagraphs >= 2
  && r.materialImage?.present && r.materialImage.ok && r.materialImage.ratio > 0.6
  && r.q97NoWikiLeak && r.q45NoPromptLeak
  && [100, 104, 110].every((n) => r.stemImages[n].ok && r.stemImages[n].ratio > 0.5)
  && errors.length === 0
console.log(pass ? 'E2E PASS' : 'E2E FAIL')
await browser.close()
process.exit(pass ? 0 : 1)
