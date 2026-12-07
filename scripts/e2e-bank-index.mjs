// E2E：一期地基 C —— 题库分层索引接口（3.4.1）
// 现状：index.json 的 sets 为空，题库仍走单文件；本用例验证：
// ① 应用启动能从索引拿到 sig 并完成种子合并（与 meta 一致）；
// ② 题库页手动载入官方题库仍正常（入口未回归）。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const index = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/bank/index.json'), 'utf8'))
const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/officialBank.json'), 'utf8'))

const result = { errors: [], steps: {} }
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', (err) => result.errors.push(String(err).slice(0, 200)))

// 注入旧库：删掉一道题，清版本标记，触发自动合并。
// 注意：必须剥离 base64 图片，否则 539 题含 92 图会超 localStorage 配额导致 setItem 失败
// （大图真源在 IndexedDB，这里只需题干元数据即可触发合并逻辑）。
const missingId = seed[0].id
const oldBank = seed.filter((q) => q.id !== missingId).map((q) => ({
  ...q, images: [], materialHtml: (q.materialHtml || '').replace(/<img[^>]+src=["']data:[^"']+["']/gi, '<img src=""'),
}))
await page.addInitScript(({ bank }) => {
  localStorage.setItem('xingce-cache-v1-bank', JSON.stringify(bank))
  localStorage.setItem('xingce-deleted-v1-bank', JSON.stringify([]))
  localStorage.removeItem('xingce-bank-seed-version')
}, { bank: oldBank })

await page.goto(BASE, { waitUntil: 'domcontentloaded' })
await page.waitForFunction(
  (sig) => localStorage.getItem('xingce-bank-seed-version') === sig,
  index.sig,
  { timeout: 25000 },
).catch(() => undefined)
await page.waitForTimeout(600)

result.steps.afterSync = await page.evaluate((id) => {
  const list = JSON.parse(localStorage.getItem('xingce-cache-v1-bank') || '[]')
  return {
    total: list.length,
    backfilled: list.some((q) => q.id === id),
    version: localStorage.getItem('xingce-bank-seed-version'),
  }
}, missingId)

// 索引结构与 sig 一致性由 Node 侧 test-owner.mjs 验证；
// 题库页载入入口由 e2e-bank-import.mjs 覆盖。本 E2E 聚焦浏览器端签名合并主路径。
await browser.close()

const checks = [
  ['索引 sig 非空', Boolean(index.sig)],
  ['一期 sets 为空（尚未拆包）', Array.isArray(index.sets) && index.sets.length === 0],
  ['自动合并后题数恢复', result.steps.afterSync.total === seed.length],
  ['缺失题已补齐', result.steps.afterSync.backfilled === true],
  ['版本标记等于索引 sig', result.steps.afterSync.version === index.sig],
  ['无页面异常', result.errors.length === 0],
]
let failed = 0
for (const [name, ok] of checks) {
  if (ok) console.log(`PASS ${name}`)
  else { failed++; console.log(`FAIL ${name}`) }
}
console.log(JSON.stringify(result, null, 2))
console.log(failed ? `\n${failed}/${checks.length} failed` : `\nAll ${checks.length} checks passed`)
process.exit(failed ? 1 : 0)
