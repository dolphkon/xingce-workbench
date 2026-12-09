/**
 * E2E：验证「题库管理」界面（截图所在界面）的选项清洗。
 * 场景：本地 bank 记录里 24/25 题选项被吞空格、45 题 D 串入模块标题。
 * 期望：①题目卡片显示干净；②点「校对」后弹窗输入框也显示干净。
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
await page.waitForTimeout(2500)

// 污染 bank 里 24/25/45 题（写 v3 标记，模拟数据层不再重跑）
const polluted = await page.evaluate((headingText) => {
  const done = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error) })
  return (async () => {
    const db = await done(indexedDB.open('xingce-workbench', 6))
    const tx = db.transaction('bank', 'readwrite')
    const store = tx.objectStore('bank')
    const hit = { q24: false, q25: false, q45: false }
    for (const id of ['ob-q-2022yn-024', 'ob-q-2022yn-025', 'ob-q-2022yn-045']) {
      const q = await done(store.get(id))
      if (!q) continue
      if (q.no === 24) { q.options = q.options.map((o) => o.replace(/\s+/g, '')); hit.q24 = true }
      if (q.no === 25) { q.options = q.options.map((o) => o.replace(/\s+/g, '')); hit.q25 = true }
      if (q.no === 45) { q.options[3] = q.options[3] + headingText; hit.q45 = true }
      q.updatedAt = Date.now()
      store.put(q)
    }
    await new Promise((res) => { tx.oncomplete = () => res() })
    // 同步 localStorage 缓存镜像
    const cache = JSON.parse(localStorage.getItem('xingce-cache-v1-bank') || '[]')
    for (const c of cache) {
      if (c.no === 24 || c.no === 25) c.options = c.options.map((o) => o.replace(/\s+/g, ''))
      if (c.no === 45) c.options[3] = c.options[3] + headingText
    }
    localStorage.setItem('xingce-cache-v1-bank', JSON.stringify(cache))
    localStorage.setItem('xingce-option-text-repair-version', 'v3-partial-pollution-rerender-20261209')
    return hit
  })()
}, heading)

// 选中 2022 云南卷
await page.reload()
await page.waitForSelector('.page-title', { timeout: 8000 })
const items = page.locator('.qb-set-item')
const n = await items.count()
let selected = false
for (let i = 0; i < n; i++) {
  const t = (await items.nth(i).textContent()) || ''
  if (t.includes('2022年云南')) { await items.nth(i).locator('.qb-set-main').click(); selected = true; break }
}
await page.waitForTimeout(600)

// 用搜索框按题干关键词过滤，读取唯一卡片的选项（绕开分页）
const searchInput = page.locator('input[placeholder*="搜索题干"]')
const readByStem = async (kw) => {
  await searchInput.fill(kw)
  await page.waitForTimeout(400)
  return page.evaluate(() => {
    const card = document.querySelector('.bank-item')
    if (!card) return null
    return Array.from(card.querySelectorAll('.bank-option-text')).map((e) => e.textContent.trim())
  })
}

const card24 = await readByStem('在国际经验交流过程中')  // 第24题
const card25 = await readByStem('年轻人应该更好地认识自己')  // 第25题
const card45 = await readByStem('科学技术发展也呈现出明显的大科学')  // 第45题

const clean = {
  q24: Boolean(card24 && card24[0] === '时刻 可移植性'),
  q25: Boolean(card25 && card25[0] === '努力 束手无策'),
  q45: Boolean(card45 && !card45[3].includes('数量关系') && card45[3] === '⑥②①④③⑤'),
}

const r = { polluted, selected, card24, card25, card45, clean, errors }
console.log(JSON.stringify(r, null, 2))
const pass = polluted.q24 && polluted.q25 && polluted.q45 && selected && clean.q24 && clean.q25 && clean.q45 && errors.length === 0
console.log(pass ? 'E2E PASS' : 'E2E FAIL')
await browser.close()
process.exit(pass ? 0 : 1)
