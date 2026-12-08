// E2E：官方题库超 localStorage 配额时题目不能丢
// 复现用户场景——540 题含 92 张 base64 图约 7.4MB，超过 Chrome 单域约 5MB 配额。
// 修复前：persistCache 写失败静默忽略，刷新后 UI 从旧快照读到 130 题，
// 资料分析整组消失（用户反馈「线上缺资料分析，线下完整」）。
// 修复后：配额不足时降级写入「无图精简版」，题目字段完整；IndexedDB 仍是完整真源，
// listAll 合并时精简缓存不得覆盖 DB 完整图。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/officialBank.json'), 'utf8'))
const seedMeta = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/officialBankMeta.json'), 'utf8'))
const total = seed.length

const result = { errors: [], steps: {} }
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', (err) => result.errors.push(String(err).slice(0, 200)))

// 全新 page 天然隔离 localStorage / IndexedDB，无需删库
await page.goto(BASE + '#/question-bank', { waitUntil: 'domcontentloaded' })
await page.waitForSelector('.page-title', { timeout: 10000 })

// 载入官方题库
await page.getByRole('button', { name: /载入官方题库/ }).first().click()
await page.waitForTimeout(600)
page.once('dialog', async (d) => { await d.accept() })
await page.getByRole('button', { name: /确认入库/ }).click({ noWaitAfter: true })
await page.waitForSelector('.qb-set-item', { timeout: 20000 })
await page.waitForTimeout(2000)

// 1) localStorage 题目数完整（即使降级为精简版）
result.steps.storage = await page.evaluate(() => {
  const items = JSON.parse(localStorage.getItem('xingce-cache-v1-bank') || '[]')
  return {
    total: items.length,
    lite: items.filter((q) => q.cacheLite).length,
    y2025: items.filter((q) => String(q.id).includes('2025yn')).length,
    ziliao: items.filter((q) => String(q.id).includes('2025yn') && Number(q.no) >= 96).length,
  }
})

// 2) IndexedDB 真源完整
result.steps.idbTotal = await page.evaluate(() => new Promise((resolve) => {
  const q = indexedDB.open('xingce-workbench', 6)
  q.onsuccess = () => {
    try {
      const count = q.result.transaction('bank', 'readonly').objectStore('bank').count()
      count.onsuccess = () => resolve(count.result)
      count.onerror = () => resolve(0)
    } catch { resolve(0) }
  }
  q.onerror = () => resolve(0)
}))

// 3) 进入 2025 卷，资料分析题数 + 图片显示
await page.locator('.qb-set-item').filter({ hasText: '2025年云南' }).first().locator('.qb-set-main').click()
await page.waitForTimeout(1000)
result.steps.set2025 = await page.evaluate(() => ({
  tabs: [...document.querySelectorAll('.qb-module-tab')].map((x) => x.textContent.trim()),
  page: document.querySelector('.bank-pagination')?.textContent?.trim() || '',
}))
await page.locator('.qb-module-tab').filter({ hasText: '资料分析' }).first().click()
await page.waitForTimeout(800)
result.steps.ziliaoRender = await page.evaluate(() => {
  // 资料分析在题库详情现为「左材料 | 右题干」分栏：题卡是 .bank-shared-stem，
  // 共用图在 .bank-shared-material 内；单题卡片 .bank-item 兼容保留。
  const imgs = [...document.querySelectorAll('.bank-item img, .bank-shared-material img, .bank-shared-stem img')]
  return {
    items: document.querySelectorAll('.bank-item, .bank-shared-stem').length,
    groups: document.querySelectorAll('.bank-shared-group').length,
    imgs: imgs.length,
    imgOk: imgs.filter((i) => i.complete && i.naturalWidth > 0).length,
  }
})

// 4) 刷新后仍完整（精简缓存不能覆盖 DB 完整数据）
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(4000)
result.steps.afterReload = await page.evaluate(() => ({
  bankCount: JSON.parse(localStorage.getItem('xingce-cache-v1-bank') || '[]').length,
  sets: [...document.querySelectorAll('.qb-set-item .qb-set-meta')].map((x) => x.textContent.trim()),
}))

await browser.close()

const s = result.steps
const ok = result.errors.length === 0
  && s.storage.total === total
  && s.storage.y2025 === 110
  && s.storage.ziliao === 15
  && s.idbTotal === total
  && s.set2025.tabs.some((t) => /^全部 110$/.test(t))
  && s.set2025.tabs.some((t) => /^资料分析 15$/.test(t))
  && s.ziliaoRender.items === 15
  && s.ziliaoRender.groups >= 3
  && s.ziliaoRender.imgs >= 3
  && s.ziliaoRender.imgOk === s.ziliaoRender.imgs
  && s.afterReload.bankCount === total
  && s.afterReload.sets.some((t) => /共 110 题/.test(t))

console.log(JSON.stringify({ ok, seedTotal: total, seedSig: seedMeta.sig, ...result }, null, 2))
if (!ok) {
  console.error('E2E FAIL: 官方题库超配额降级缓存未达预期')
  process.exit(1)
}
console.log('E2E PASS: 官方题库超配额降级缓存 + 资料分析题完整 + 图片不丢')
