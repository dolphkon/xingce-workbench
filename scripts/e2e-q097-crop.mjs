/**
 * E2E：验证第97题折线选项图重切后在题库管理里完整显示（右端不再被切）。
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

// 打开 2023 云南卷 -> 资料分析 tab
const items = page.locator('.qb-set-item')
let opened = false
const n = await items.count()
for (let i = 0; i < n; i++) {
  const t = (await items.nth(i).textContent()) || ''
  if (t.includes('2023年云南')) { await items.nth(i).locator('.qb-set-main').click(); opened = true; break }
}
await page.waitForTimeout(400)
const tabs = page.locator('.qb-module-tab')
for (let i = 0; i < (await tabs.count()); i++) {
  const t = (await tabs.nth(i).textContent()) || ''
  if (t.includes('资料分析')) { await tabs.nth(i).click(); break }
}
await page.waitForTimeout(500)

const result = await page.evaluate(() => {
  const rows = Array.from(document.querySelectorAll('.bank-shared-stem, .bank-item'))
  const target = rows.find((el) => el.textContent?.includes('母婴商品消费规模增长率的变动趋势'))
  if (!target) return { found: false, rows: rows.length }
  const imgs = Array.from(target.querySelectorAll('.question-image-view img'))
  return {
    found: true,
    imgs: imgs.map((im) => ({
      complete: im.complete,
      naturalW: im.naturalWidth,
      naturalH: im.naturalHeight,
    })),
  }
})

console.log('=== q097 选项图验证 ===')
console.log(JSON.stringify(result, null, 2))
const ok = opened && result.found && result.imgs.some((im) => im.complete && im.naturalW > 300 && im.naturalH > 500)
if (!ok) console.log('❌ FAIL: 未找到完整的重切选项图（期望宽>300、高>500）')
else console.log('✅ PASS: 第97题折线选项图完整显示（宽>300，右端未被切断）')
if (errors.length) console.log('PAGE ERRORS:', errors.slice(0, 3))

await browser.close()
process.exit(ok && !errors.length ? 0 : 1)
