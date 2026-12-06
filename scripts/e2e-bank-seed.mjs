// E2E：官方题库种子自动增量合并
// 复现用户场景——浏览器里存的是旧题库副本（缺 76-80 题、图形题没图），
// 应用启动后应自动从 officialBank.json 补齐，无需手点「同步官方题库」。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

// 本地种子（Node 侧读，避免 dev server 的 JSON 模块路径问题）
const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/officialBank.json'), 'utf8'))
const seedMeta = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/officialBankMeta.json'), 'utf8'))
// 旧副本：删掉四海卷 76-80 且没有任何图片（新版种子含多年份同题号的卷子，按 id 精确剔除）
const missingIds = [76, 77, 78, 79, 80].map((n) => `ob-q-20261129-${String(n).padStart(3, '0')}`)
const oldBank = seed
  .filter((q) => !missingIds.includes(q.id))
  .map((q) => ({ ...q, images: [], hasImage: false }))

const result = { errors: [], steps: {} }
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', (err) => result.errors.push(String(err).slice(0, 200)))

// 首次进入前写入旧副本，模拟「老用户浏览器里的陈旧题库」
await page.addInitScript(({ bank }) => {
  localStorage.setItem('xingce-cache-v1-bank', JSON.stringify(bank))
  localStorage.setItem('xingce-deleted-v1-bank', JSON.stringify([]))
  localStorage.removeItem('xingce-bank-seed-version')
}, { bank: oldBank })

result.steps.prepared = { seedTotal: seed.length, oldTotal: oldBank.length, seedSig: seedMeta.sig }

await page.goto(BASE, { waitUntil: 'domcontentloaded' })
await page
  .waitForFunction(
    (min) => {
      try {
        return JSON.parse(localStorage.getItem('xingce-cache-v1-bank') || '[]').length >= min
      } catch {
        return false
      }
    },
    seed.length,
    { timeout: 25000 },
  )
  .catch(() => undefined)
await page.waitForTimeout(800)

const after = await page.evaluate((missingIdsInPage) => {
  const list = JSON.parse(localStorage.getItem('xingce-cache-v1-bank') || '[]')
  return {
    total: list.length,
    backfilled: missingIdsInPage.map((id) => `${id}:${list.some((q) => q.id === id)}`),
    withImage: list.filter((q) => q.images && q.images.length).map((q) => q.id),
    version: localStorage.getItem('xingce-bank-seed-version'),
  }
}, missingIds)
result.steps.afterMerge = after

// 幂等：再次刷新不应改变版本号与题数
const firstVersion = after.version
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1800)
const secondVisit = await page.evaluate(() => {
  const list = JSON.parse(localStorage.getItem('xingce-cache-v1-bank') || '[]')
  return { total: list.length, version: localStorage.getItem('xingce-bank-seed-version') }
})
result.steps.secondVisit = secondVisit

// 墓碑契约（用户删掉的题不被种子复活）由 scripts/test-bank-seed.mjs 覆盖：
// 真实删除走 db.remove()，会同时更新内存镜像、localStorage 缓存与墓碑；
// 在浏览器里手改 localStorage 模拟删除会和应用的 listAll 后台回写抢跑，测不出真实行为。

await browser.close()

const ok = result.errors.length === 0
  && after.total === seed.length
  && after.backfilled.every((s) => s.endsWith('true'))
  && after.withImage.includes(missingIds[0]) && after.withImage.includes(missingIds[1])
  && Boolean(firstVersion)
  && secondVisit.total === seed.length
  && secondVisit.version === firstVersion

console.log(JSON.stringify({ ok, ...result }, null, 2))
if (!ok) {
  console.error('E2E FAIL: 题库种子自动合并未达预期')
  process.exit(1)
}
console.log('E2E PASS: 题库种子自动合并')
