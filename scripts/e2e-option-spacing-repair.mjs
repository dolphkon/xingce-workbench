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
await page.waitForTimeout(1000)
await page.getByRole('button', { name: /确认入库/ }).evaluate((el) => el.click())
await page.waitForTimeout(2500)

// 等待种子版本标记写入，确保 autoSync 已跑完（避免与手动污染竞争）
await page.waitForFunction(() => Boolean(localStorage.getItem('xingce-bank-seed-version')), { timeout: 8000 })

// 手动把第 23 题的选项污染成粘连态，并把答案改成用户校对值，验证迁移只修 options
const polluted = await page.evaluate(async () => {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('xingce-workbench', 6)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  const tx = db.transaction('bank', 'readwrite')
  const store = tx.objectStore('bank')
  const q = await new Promise((resolve) => {
    const r = store.get('ob-q-2022yn-023'); r.onsuccess = () => resolve(r.result)
  })
  if (!q) return { found: false }
  q.options = q.options.map((o) => o.replace(/\s+/g, ''))
  q.answer = 'B'
  q.analysis = '用户校对过的解析'
  await new Promise((resolve) => { const r = store.put(q); r.onsuccess = () => resolve() })
  await new Promise((resolve) => { tx.oncomplete = () => resolve() })
  // 清迁移标记 + 同步 localStorage 缓存，制造「老用户」状态
  localStorage.removeItem('xingce-option-text-repair-version')
  const cache = JSON.parse(localStorage.getItem('xingce-cache-v1-bank') || '[]')
  const cq = cache.find((x) => x.id === 'ob-q-2022yn-023')
  if (cq) { cq.options = q.options; cq.answer = 'B'; cq.analysis = '用户校对过的解析' }
  localStorage.setItem('xingce-cache-v1-bank', JSON.stringify(cache))
  return { found: true, before: q.options.slice() }
})

// 刷新触发 autoSyncOfficialBank → 一次性选项修复
await page.reload()
await page.waitForSelector('.page-title', { timeout: 8000 })
await page.waitForFunction(() => Boolean(localStorage.getItem('xingce-option-text-repair-version')), { timeout: 8000 })
await page.waitForTimeout(500)

const after = await page.evaluate(async () => {
  const db = await new Promise((resolve) => {
    const req = indexedDB.open('xingce-workbench', 6)
    req.onsuccess = () => resolve(req.result)
  })
  const tx = db.transaction('bank', 'readonly')
  const q = await new Promise((resolve) => {
    const r = tx.objectStore('bank').get('ob-q-2022yn-023'); r.onsuccess = () => resolve(r.result)
  })
  return { options: q.options, answer: q.answer, analysis: q.analysis }
})

const r = {
  pollutedFound: polluted.found,
  before: polluted.before,
  after: after.options,
  answerKept: after.answer === 'B',
  analysisKept: after.analysis === '用户校对过的解析',
  spacingRestored: after.options?.[0] === '花拳绣腿 刻不容缓',
  errors,
}
console.log(JSON.stringify(r, null, 2))
const pass = r.pollutedFound && r.spacingRestored && r.answerKept && r.analysisKept && errors.length === 0
console.log(pass ? 'E2E PASS' : 'E2E FAIL')
await browser.close()
process.exit(pass ? 0 : 1)
