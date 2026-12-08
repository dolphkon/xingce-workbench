// E2E：题库套卷答案「图片识别 + AI 推导」冲突标记的人工校验闭环
// 覆盖：答案管理弹窗含图片识别页 → 冲突题显示待校验徽标 → 人工确认答案后标记清除并写回题库。
// AI 调用与真实 OCR 依赖外部引擎，合并规则由 test-answer-reconcile.mjs 单测覆盖。
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const result = { errors: [], steps: {} }
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', (err) => result.errors.push(String(err).slice(0, 200)))

await page.goto(BASE + '#/question-bank', { waitUntil: 'domcontentloaded' })
await page.waitForSelector('.page-title', { timeout: 10000 })

// 载入官方题库，得到可操作的套卷
await page.getByRole('button', { name: /载入官方题库/ }).first().click()
await page.waitForTimeout(600)
page.once('dialog', async (d) => { await d.accept() })
await page.getByRole('button', { name: /确认入库/ }).click({ noWaitAfter: true })
await page.waitForSelector('.qb-set-item', { timeout: 20000 })
await page.waitForTimeout(1500)

// 1) 答案管理弹窗提供图片识别页，并说明核对规则
await page.locator('.qb-answer-btn').first().click()
await page.waitForSelector('.am-tabs', { timeout: 10000 })
result.steps.ocrTab = await page.evaluate(() => {
  const tab = [...document.querySelectorAll('.am-tabs button')].find((b) => b.textContent.includes('图片识别'))
  return { exists: Boolean(tab), clickable: Boolean(tab && !tab.disabled) }
})
await page.locator('.am-tabs button').filter({ hasText: '图片识别' }).click()
result.steps.ruleHint = await page.evaluate(() => (document.querySelector('.am-body .am-hint')?.textContent || '').replace(/\s+/g, ''))
result.steps.derivationSummary = await page.evaluate(() => (document.querySelector('.ai-derivation-summary')?.textContent || '').replace(/\s+/g, ''))
await page.locator('.modal-footer button').filter({ hasText: '关闭' }).click()
await page.waitForTimeout(300)

// 2) 直接写入一条冲突标记，模拟「图片识别 A / AI 推导 C」的结果
await page.locator('.qb-set-item').filter({ hasText: '2022年云南' }).first().locator('.qb-set-main').click()
await page.waitForTimeout(1200)
const seeded = await page.evaluate(() => new Promise((resolve) => {
  const req = indexedDB.open('xingce-workbench', 6)
  req.onsuccess = () => {
    const db = req.result
    const tx = db.transaction('bank', 'readwrite')
    const store = tx.objectStore('bank')
    const all = store.getAll()
    all.onsuccess = () => {
      const q = all.result.find((item) => String(item.id).startsWith('ob-q-2022yn-001'))
      if (!q) return resolve(null)
      const now = Date.now()
      const review = {
        status: 'conflict', ocrAnswer: 'A', aiAnswer: 'C', aiConfidence: 'high',
        finalAnswer: 'A', reason: '图片识别答案与 AI 推导答案不一致，暂用图片识别答案，请人工校验',
        createdAt: now,
      }
      const next = { ...q, answer: 'A', answerReview: review, updatedAt: now }
      store.put(next)
      // listAll 会按 updatedAt 合并 localStorage 镜像，缓存也需同步写入
      const cacheKey = 'xingce-cache-v1-bank'
      const cached = JSON.parse(localStorage.getItem(cacheKey) || '[]')
      const idx = cached.findIndex((item) => item.id === next.id)
      if (idx >= 0) {
        cached[idx] = { ...cached[idx], answer: 'A', answerReview: review, updatedAt: now }
        localStorage.setItem(cacheKey, JSON.stringify(cached))
      }
      resolve(next.id)
    }
    all.onerror = () => resolve(null)
  }
  req.onerror = () => resolve(null)
}))
result.steps.seeded = seeded

// 3) 路由切换重新挂载题库页后显示待校验徽标（不走整页刷新，避免官方题库种子合并覆盖写入）
await page.goto(BASE + '#/', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(500)
await page.goto(BASE + '#/question-bank', { waitUntil: 'domcontentloaded' })
await page.waitForSelector('.qb-set-item', { timeout: 15000 })
await page.locator('.qb-set-item').filter({ hasText: '2022年云南' }).first().locator('.qb-set-main').click()
await page.waitForTimeout(1200)
result.steps.badge = await page.evaluate(() => ({
  count: [...document.querySelectorAll('.chip-warning')].filter((el) => el.textContent.includes('答案待校验')).length,
  verifyButtons: document.querySelectorAll('.btn-verify-answer').length,
  bankItems: document.querySelectorAll('.bank-item').length,
  firstChip: document.querySelector('.bank-item-head')?.textContent?.replace(/\s+/g, ' ') || '',
}))
result.steps.reviewEntry = await page.evaluate(() => ({
  count: document.querySelectorAll('.qb-review-btn').length,
  text: document.querySelector('.qb-review-btn')?.textContent?.replace(/\s+/g, '') || '',
}))
await page.locator('.qb-review-btn').first().click()
await page.waitForTimeout(600)
result.steps.filtered = await page.evaluate(() => ({
  items: document.querySelectorAll('.bank-item').length,
  tab: [...document.querySelectorAll('.qb-module-tab.active')].map((el) => el.textContent.replace(/\s+/g, '')).join('|'),
}))

// 3b) 答案管理直接读取拆题时 AI 推导答案，不再临时调用模型
await page.locator('.qb-set-item').filter({ hasText: '2022年云南' }).first().locator('.qb-answer-btn').click()
await page.waitForSelector('.am-tabs', { timeout: 10000 })
await page.locator('.am-tabs button').filter({ hasText: '图片识别' }).click()
await page.locator('.am-body .am-textarea').fill('1A')
await page.waitForTimeout(300)
result.steps.storedDerivation = await page.evaluate(() => {
  const row = [...document.querySelectorAll('.am-compare-row:not(.head)')].find((el) =>
    (el.querySelector('.am-compare-no')?.textContent || '').startsWith('1'))
  return {
    aiColumn: row?.children[3]?.textContent?.replace(/\s+/g, '') || '',
    resultColumn: row?.children[4]?.textContent?.replace(/\s+/g, '') || '',
  }
})
await page.locator('.modal-footer button').filter({ hasText: '关闭' }).click()
await page.waitForTimeout(300)

// 4) 人工确认答案 B，冲突标记应变为 resolved
await page.locator('.btn-verify-answer').first().click()
await page.waitForSelector('.am-verify-info', { timeout: 10000 })
result.steps.modal = await page.evaluate(() => (document.querySelector('.am-verify-info')?.textContent || '').replace(/\s+/g, ''))
await page.locator('.am-verify-info').locator('xpath=following-sibling::div[1]//input').fill('B')
await page.getByRole('button', { name: /确认答案/ }).click()
await page.waitForTimeout(1800)

result.steps.afterVerify = await page.evaluate((id) => new Promise((resolve) => {
  const req = indexedDB.open('xingce-workbench', 6)
  req.onsuccess = () => {
    const get = req.result.transaction('bank', 'readonly').objectStore('bank').get(id)
    get.onsuccess = () => {
      const q = get.result || {}
      resolve({
        badge: [...document.querySelectorAll('.chip-warning')].filter((el) => el.textContent.includes('答案待校验')).length,
        answer: q.answer,
        status: q.answerReview?.status,
        finalAnswer: q.answerReview?.finalAnswer,
      })
    }
    get.onerror = () => resolve(null)
  }
  req.onerror = () => resolve(null)
}), seeded)

await browser.close()
console.log(JSON.stringify(result, null, 2))

const s = result.steps
const ok = result.errors.length === 0
  && s.ocrTab.exists && s.ocrTab.clickable
  && /一致.*最终答案.*不一致.*AI不确定.*暂用图片识别答案.*人工校验/.test(s.ruleHint)
  && /拆题时AI推导：确定\d+题\/不确定\d+题\/未推导\d+题/.test(s.derivationSummary)
  && Boolean(seeded)
  && s.badge.count === 1 && s.badge.verifyButtons === 1
  && s.reviewEntry.count === 1 && /待校验1/.test(s.reviewEntry.text)
  && s.filtered.items === 1 && /仅看待校验/.test(s.filtered.tab)
  && s.storedDerivation.aiColumn.includes('C（不确定）')
  && /图片识别答案：A/.test(s.modal) && /拆题时AI推导答案：C/.test(s.modal)
  && s.afterVerify && s.afterVerify.badge === 0
  && s.afterVerify.answer === 'B'
  && s.afterVerify.status === 'resolved'
  && s.afterVerify.finalAnswer === 'B'

if (!ok) {
  console.error('E2E FAIL: 答案冲突人工校验闭环未通过')
  process.exit(1)
}
console.log('E2E PASS: 图片识别核对入口 + 待校验徽标 + 人工确认写回')
