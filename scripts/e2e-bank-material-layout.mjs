import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const errors = []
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
})
await page.goto(BASE + '#/question-bank')
await page.waitForSelector('.page-title', { timeout: 8000 })
await page.getByRole('button', { name: /载入官方题库/ }).first().click()
await page.waitForTimeout(1000)
page.once('dialog', async (d) => { await d.accept() })
// 用 DOM click 避免 Playwright actionability 与 window.confirm 互锁
await page.evaluate(() => {
  const btn = Array.from(document.querySelectorAll('button')).find((b) => /确认入库/.test(b.textContent || ''))
  btn?.click()
})
await page.waitForTimeout(2500)

const r = {}
// 选中 2024 云南卷（其资料分析题带 materialGroupId，会分成共用材料组）
const setName = async () => {
  const items = page.locator('.qb-set-item')
  const n = await items.count()
  for (let i = 0; i < n; i++) {
    const t = (await items.nth(i).textContent()) || ''
    if (t.includes('2024年云南')) { await items.nth(i).locator('.qb-set-main').click(); return t.trim() }
  }
  return ''
}
r.yunnanSet = await setName()
await page.waitForTimeout(400)

// 切到资料分析模块 tab
const tabs = page.locator('.qb-module-tab')
const tn = await tabs.count()
for (let i = 0; i < tn; i++) {
  const t = (await tabs.nth(i).textContent()) || ''
  if (t.includes('资料分析')) { await tabs.nth(i).click(); break }
}
await page.waitForTimeout(400)

// 1. 分栏结构存在
r.groupCount = await page.locator('.bank-shared-group').count()
r.materialPane = await page.locator('.bank-shared-group .bank-shared-material').count()
r.stemsPane = await page.locator('.bank-shared-group .bank-shared-stems').count()
// 2. 左右布局：材料在左（x 小于题干区）
if (r.groupCount) {
  const box = await page.evaluate(() => {
    const g = document.querySelector('.bank-shared-group')
    const m = g?.querySelector('.bank-shared-material')
    const s = g?.querySelector('.bank-shared-stems')
    return { mx: m?.getBoundingClientRect().x || 0, sx: s?.getBoundingClientRect().x || 0,
      mw: m?.getBoundingClientRect().width || 0, sw: s?.getBoundingClientRect().width || 0,
      h: g?.getBoundingClientRect().height || 0 }
  })
  r.leftRight = box.mx < box.sx && box.mw > 100 && box.sw > 100
  r.groupBox = box
}
// 3. 材料分段：<p> 数量 > 1（2024-096/2023-096 多段材料）
r.materialParagraphs = await page.evaluate(() => {
  const ps = Array.from(document.querySelectorAll('.bank-shared-material .bank-item-material p'))
  return ps.length
})
// 3b. 材料图放大：图片实际宽度应接近左栏内容宽度（不再缩成 220px 小图）；无裂图 alt 残留
r.materialImage = await page.evaluate(() => {
  const pane = document.querySelector('.bank-shared-material')
  const img = pane?.querySelector('.bank-shared-material-images img')
  if (!img) return { present: false }
  const pb = pane.getBoundingClientRect()
  const ib = img.getBoundingClientRect()
  return {
    present: true,
    ok: img.complete && img.naturalWidth > 0,
    ratio: ib.width / Math.max(1, pb.width - 32), // 扣除左栏左右 padding 16px
    brokenAlt: img.alt.includes('共用材料') && ib.width === 0,
    failed: Boolean(img.parentElement?.classList.contains('image-load-failed')),
  }
})
// 4. 题号 tab
r.tabs = await page.locator('.bank-shared-tab').count()
// 5. 答案与解析显示
r.answerChips = await page.locator('.bank-shared-stem .chip-success').count()
r.analysisCount = await page.locator('.bank-shared-stem .bank-item-analysis').count()
// 6. 选项只读（pointer-events: none）
r.optionsReadOnly = await page.evaluate(() => {
  const el = document.querySelector('.bank-shared-stem .bank-item-options')
  return el ? getComputedStyle(el).pointerEvents === 'none' : false
})
// 7. tab 切换高亮
if (r.tabs > 1) {
  await page.locator('.bank-shared-tab').nth(1).click()
  await page.waitForTimeout(150)
  r.tabSwitchActive = await page.locator('.bank-shared-tab.active').nth(0).textContent()
}
r.errors = errors
console.log(JSON.stringify(r, null, 2))
const pass = r.groupCount > 0 && r.leftRight && r.tabs > 1 && r.answerChips > 0
  && r.analysisCount > 0 && r.optionsReadOnly && errors.length === 0
  && r.materialImage?.present && r.materialImage.ok && r.materialImage.ratio > 0.6 && !r.materialImage.brokenAlt
console.log(pass ? 'E2E PASS' : 'E2E FAIL')
await browser.close()
process.exit(pass ? 0 : 1)
