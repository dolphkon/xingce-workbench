/**
 * E2E：验证答题界面「渲染层选项清洗」兜底。
 * 场景：迁移标记已是 v3（数据层不再重跑），但用户本地 Papers 快照里
 * 第25题选项被吞空格、第45题D选项串入模块标题——这正是用户截图的状态。
 * 期望：答题界面 DOM 显示的选项仍是干净的（渲染层实时清洗）。
 */
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const errors = []
page.on('dialog', async (d) => { await d.accept() })
page.on('pageerror', (e) => {
  const msg = String(e)
  if (/tesseract|worker\.min\.js|importScripts/i.test(msg)) return
  errors.push(msg)
})

const heading = '三.数量关系：在这部分试题中，每道题呈现一段表述数字关系的文字，要求你迅速、准确地计算出答案。'

await page.goto(BASE)
await page.evaluate(() => {
  for (const k of ['bank', 'papers', 'practiceRecords']) {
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
await page.getByRole('button', { name: /确认入库/ }).evaluate((el) => el.click())
await page.waitForTimeout(2500)
// 推送全部套卷到前台
const pushBtns = page.locator('button', { hasText: /推送到前台/ })
const pushCount = await pushBtns.count()
for (let i = 0; i < pushCount; i++) {
  await page.locator('button', { hasText: /推送到前台/ }).first().click().catch(() => {})
  await page.waitForTimeout(150)
}

// 污染 Papers 快照：25题吞空格、45题D串标题；并把迁移标记写成 v3 已完成
const polluted = await page.evaluate((headingText) => {
  const done = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error) })
  return (async () => {
    const db = await done(indexedDB.open('xingce-workbench', 6))
    const tx = db.transaction('papers', 'readwrite')
    const store = tx.objectStore('papers')
    const all = await done(store.getAll())
    let q25 = false, q45 = false
    for (const p of all) {
      let changed = false
      for (const q of (p.questions || [])) {
        if (q.no === 25 && (q.options || []).some((o) => o.includes('束手无策'))) {
          q.options = q.options.map((o) => o.replace(/\s+/g, ''))
          q25 = true; changed = true
        }
        if (q.no === 45 && (q.title || '').includes('科学技术发展')) {
          if (q.options && q.options[3]) { q.options[3] = q.options[3] + headingText; q45 = true; changed = true }
        }
      }
      if (changed) store.put(p)
    }
    await new Promise((res) => { tx.oncomplete = () => res() })
    localStorage.setItem('xingce-option-text-repair-version', 'v3-partial-pollution-rerender-20261209')
    return { q25, q45, paperCount: all.length }
  })()
}, heading)

// 进入 2022 套卷答题
await page.goto(BASE + '#/online-practice')
await page.waitForSelector('.qb-category-tabs', { timeout: 8000 })
await page.locator('.op-home-quick-real').click()
await page.waitForSelector('.qb-list-page', { timeout: 8000 })
await page.locator('.qb-list-item', { hasText: '2022' }).first().click()
await page.waitForSelector('.pe-topbar', { timeout: 8000 })
await page.waitForTimeout(500)

// 读取 DOM 中第25题 / 第45题的选项文本（按题干文本定位，贴合用户截图识别方式）
const dom = await page.evaluate(() => {
  const findByStem = (kw) => {
    for (const card of document.querySelectorAll('.pe-question')) {
      const text = card.textContent || ''
      if (text.includes(kw)) {
        return Array.from(card.querySelectorAll('.pe-option')).map((el) => el.textContent.trim())
      }
    }
    return null
  }
  return {
    q25: findByStem('年轻人应该更好地认识自己'),
    q45: findByStem('科学技术发展也呈现出明显的大科学'),
    cardCount: document.querySelectorAll('.pe-question').length,
  }
})

const q25clean = Boolean(dom.q25 && dom.q25[0] === 'A努力 束手无策')
const q45clean = Boolean(dom.q45 && !dom.q45[3].includes('数量关系') && dom.q45[3] === 'D⑥②①④③⑤')
const r = { polluted, dom25: dom.q25, dom45: dom.q45, q25clean, q45clean, errors }
console.log(JSON.stringify(r, null, 2))
const pass = polluted.q25 && polluted.q45 && q25clean && q45clean && errors.length === 0
console.log(pass ? 'E2E PASS' : 'E2E FAIL')
await browser.close()
process.exit(pass ? 0 : 1)
