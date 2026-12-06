import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/officialBank.json'), 'utf8'))
const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

await page.goto(BASE)
// 清空题库缓存，模拟空库
await page.evaluate(() => {
  localStorage.removeItem('xingce-cache-v1-bank')
  localStorage.removeItem('xingce-deleted-v1-bank')
})
await page.goto(BASE + '#/question-bank')
await page.waitForSelector('.page-title', { timeout: 8000 })

const results = {}
results.title = await page.locator('.page-title').textContent()
results.emptyState = await page.locator('.empty-state').count()

// 点「载入官方题库」
await page.getByRole('button', { name: /载入官方题库/ }).first().click()
await page.waitForTimeout(1200)

// 弹窗应显示可导入 130 题
const notice = await page.locator('.notice').allTextContents()
results.importNotice = notice.join(' | ').slice(0, 200)

// 确认入库
const confirmBtn = page.getByRole('button', { name: /确认入库/ })
results.confirmVisible = await confirmBtn.count()
page.once('dialog', async (d) => { results.dialog = d.message(); await d.accept() })
// noWaitAfter：540 题 + 92 张 base64 图写入耗时较长，避免 Playwright 卡在导航等待
await confirmBtn.click({ noWaitAfter: true })
await page.waitForTimeout(6000)

// 验证列表
results.bankItems = await page.locator('.bank-item').count()          // 分页每页 20
results.pageLabel = await page.locator('.bank-pagination').textContent().catch(() => '')
results.activeSetCount = await page.locator('.qb-tab-count').textContent()
results.moduleChips = await page.locator('.qb-module-tab').allTextContents()
results.firstQuestion = (await page.locator('.bank-item-stem').first().textContent() || '').slice(0, 40)
results.errors = errors

console.log(JSON.stringify(results, null, 2))

const ok = results.bankItems === 20
  && new RegExp(`新增 ${seed.length} 题`).test(results.dialog || '')
  && /共 130 题/.test(results.pageLabel || '')
  && results.moduleChips.length === 7
  && results.errors.length === 0
await browser.close()
if (!ok) {
  console.error('E2E FAIL: 官方题库导入验证未通过')
  process.exit(1)
}
console.log('E2E PASS: 官方题库导入 + 分页 + 统计验证通过')
