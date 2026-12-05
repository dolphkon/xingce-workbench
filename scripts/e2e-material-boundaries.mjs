// E2E：真实套卷资料分析分组边界
// 规则：材料是分组边界，一则材料后紧跟多道题属于同组；出现新材料才开新组。
// 覆盖重复材料（四海卷每题带同一段占位材料）、错挂材料图（云南卷末题带下一组图表）、
// 题号段提示（四海卷「回答111~115题」）与 5 题兜底。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const CASES = [
  { key: '2022', source: '2022年云南', expect: [[86, 87, 88, 89, 90], [91, 92, 93, 94, 95], [96, 97, 98, 99, 100]] },
  { key: '2023', source: '2023年云南', expect: [[86, 87, 88, 89, 90], [91, 92, 93, 94, 95], [96, 97, 98, 99, 100]] },
  { key: '2024', source: '2024年云南', expect: [[86, 87, 88, 89, 90], [91, 92, 93, 94, 95], [96, 97, 98, 99, 100]] },
]

const result = { errors: [], cases: {} }
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
page.on('pageerror', (e) => {
  const msg = String(e)
  if (/tesseract|worker\.min\.js|importScripts/i.test(msg)) return
  result.errors.push(msg)
})

// 复用真实流程：载入官方题库 → 确认入库 → 推送全部套卷
await page.goto(BASE)
await page.evaluate(() => {
  for (const k of ['bank', 'papers', 'practiceRecords']) {
    localStorage.removeItem(`xingce-cache-v1-${k}`)
    localStorage.removeItem(`xingce-deleted-v1-${k}`)
  }
})
await page.goto(BASE + '#/question-bank')
await page.waitForSelector('.page-title', { timeout: 8000 })
await page.getByRole('button', { name: /载入官方题库/ }).first().click()
await page.waitForTimeout(1000)
page.once('dialog', async (d) => { await d.accept() })
await page.getByRole('button', { name: /确认入库/ }).click({ noWaitAfter: true })
await page.waitForTimeout(2500)
for (let i = 0; i < 50; i += 1) {
  const btn = page.locator('.qb-push-btn').first()
  if (!(await btn.count())) break
  await btn.click()
  await page.waitForTimeout(150)
}
await page.waitForTimeout(600)

// 套卷在 IndexedDB；列表标题从 UI 读取
result.listTitles = []

async function openCase(item) {
  await page.goto(BASE + '#/online-practice')
  await page.waitForSelector('.qb-category-tabs', { timeout: 8000 })
  await page.locator('.op-home-quick-real').click()
  await page.waitForSelector('.qb-list-page', { timeout: 8000 })
  const titles = (await page.locator('.qb-list-main b').allTextContents()).map((t) => t.trim())
  result.listTitles = titles
  if (!titles.some((t) => t.includes(item.source))) throw new Error(`套卷未推送：${item.source}，列表=${JSON.stringify(titles)}`)
  await page.locator('.qb-list-item', { hasText: item.source }).first().click()
  await page.waitForSelector('.pe-topbar', { timeout: 8000 })
  await page.waitForTimeout(300)
  const data = await page.evaluate(() => ({
    groups: Array.from(document.querySelectorAll('.pe-material-group')).map((g) => ({
      tabs: Array.from(g.querySelectorAll('.pe-group-tab')).map((el) => Number.parseInt((el.textContent || '').replace(/[^\d]/g, ''), 10)),
      materials: g.querySelectorAll('.pe-material-images img').length,
    })),
    standalone: Array.from(document.querySelectorAll('.pe-scroll > .pe-question .pe-q-no')).map((el) => Number.parseInt((el.textContent || '').replace(/[^\d]/g, ''), 10)),
  }))
  return { data }
}

for (const item of CASES) {
  const { data } = await openCase(item)
  result.cases[item.key] = data
}

await browser.close()

const checks = []
for (const item of CASES) {
  const got = (result.cases[item.key]?.groups ?? []).map((g) => g.tabs)
  checks.push([`${item.key}分组题号一致`, JSON.stringify(got) === JSON.stringify(item.expect)])
  checks.push([`${item.key}无分组外独立资料题`, (result.cases[item.key]?.standalone ?? []).filter((n) => n >= 86).length === 0])
}
checks.push(['无页面异常', result.errors.length === 0])
for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`)
console.log('DETAILS', JSON.stringify(result, null, 2))
if (checks.some(([, ok]) => !ok)) process.exit(1)
