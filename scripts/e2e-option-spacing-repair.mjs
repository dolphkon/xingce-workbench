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
await page.waitForFunction(() => Boolean(localStorage.getItem('xingce-bank-seed-version')), { timeout: 8000 })

// 关键：模拟「旧格式 ID 用户」——把第 25 题的 ID 改成 q-2022yn-025（v1 迁移会漏修的形态），
// 并把选项污染成粘连态、答案改成用户校对值。这正是本次线上未修复的根因。
const polluted = await page.evaluate(async () => {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('xingce-workbench', 6)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  const tx = db.transaction('bank', 'readwrite')
  const store = tx.objectStore('bank')
  const q = await new Promise((resolve) => {
    const r = store.get('ob-q-2022yn-025'); r.onsuccess = () => resolve(r.result)
  })
  if (!q) return { found: false }
  store.delete('ob-q-2022yn-025')
  const old = {
    ...q,
    id: 'q-2022yn-025', // 旧格式 ID（历史 Obsidian 同步 / uid 生成）
    options: q.options.map((o) => o.replace(/\s+/g, '')),
    answer: 'C',
    analysis: '用户校对过的解析',
  }
  await new Promise((resolve) => { const r = store.put(old); r.onsuccess = () => resolve() })
  await new Promise((resolve) => { tx.oncomplete = () => resolve() })
  // 清迁移标记 + 同步 localStorage 缓存，制造「v1 已标完成但没修」的老用户状态
  localStorage.setItem('xingce-option-text-repair-version', 'v1-multiblank-spacing-20261208')
  const cache = JSON.parse(localStorage.getItem('xingce-cache-v1-bank') || '[]')
  const idx = cache.findIndex((x) => x.id === 'ob-q-2022yn-025')
  if (idx >= 0) cache.splice(idx, 1)
  cache.push({ ...old })
  localStorage.setItem('xingce-cache-v1-bank', JSON.stringify(cache))
  return { found: true, before: old.options.slice(), id: old.id }
})

// 刷新触发 autoSyncOfficialBank → v2 内容指纹迁移（应把 v1 标记覆盖为 v2 并修复）
await page.reload()
await page.waitForSelector('.page-title', { timeout: 8000 })
await page.waitForFunction(
  () => localStorage.getItem('xingce-option-text-repair-version') === 'v2-fingerprint-multiblank-20261208',
  { timeout: 8000 },
)
await page.waitForTimeout(500)

const after = await page.evaluate(async () => {
  const db = await new Promise((resolve) => {
    const req = indexedDB.open('xingce-workbench', 6)
    req.onsuccess = () => resolve(req.result)
  })
  const tx = db.transaction('bank', 'readonly')
  const q = await new Promise((resolve) => {
    const r = tx.objectStore('bank').get('q-2022yn-025'); r.onsuccess = () => resolve(r.result)
  })
  return q ? { options: q.options, answer: q.answer, analysis: q.analysis, id: q.id } : null
})

const r = {
  pollutedFound: polluted.found,
  pollutedId: polluted.id,
  before: polluted.before,
  after: after?.options,
  idKept: after?.id === 'q-2022yn-025',
  answerKept: after?.answer === 'C',
  analysisKept: after?.analysis === '用户校对过的解析',
  spacingRestored: after?.options?.[0] === '努力 束手无策',
  errors,
}
console.log(JSON.stringify(r, null, 2))
const pass = r.pollutedFound && r.spacingRestored && r.idKept && r.answerKept && r.analysisKept && errors.length === 0
console.log(pass ? 'E2E PASS' : 'E2E FAIL')
await browser.close()
process.exit(pass ? 0 : 1)
