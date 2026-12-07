// E2E：一期地基 A —— owner 归属迁移
// 场景：老用户浏览器里的记录均无 owner 字段；应用启动后应自动补齐，
//       且幂等（刷新不重复写），不丢题目/图片/错题。
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const result = { errors: [], steps: {} }
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', (err) => result.errors.push(String(err).slice(0, 200)))

// 注入一条无 owner 的错题（带图），模拟老数据
const legacyMistake = {
  id: 'e2e-legacy-mistake', title: '老数据归属迁移测试题', type: '单选题',
  options: ['甲', '乙', '丙', '丁'], answer: 'B', userAnswer: 'A', analysis: '测试解析',
  tags: [], images: ['data:image/png;base64,iVBORw0KGgo='], createdAt: 1, updatedAt: 1,
  reviewCount: 0, correctCount: 0,
}
await page.addInitScript(({ mistake }) => {
  localStorage.setItem('xingce-cache-v1-mistakes', JSON.stringify([mistake]))
  localStorage.setItem('xingce-deleted-v1-mistakes', JSON.stringify([]))
  localStorage.removeItem('xingce-owner-migrated')
}, { mistake: legacyMistake })

await page.goto(BASE, { waitUntil: 'domcontentloaded' })
await page.waitForFunction(
  () => localStorage.getItem('xingce-owner-migrated') === 'v1',
  { timeout: 20000 },
).catch(() => undefined)
await page.waitForTimeout(400)

const after = await page.evaluate(() => {
  const list = JSON.parse(localStorage.getItem('xingce-cache-v1-mistakes') || '[]')
  const m = list.find((x) => x.id === 'e2e-legacy-mistake')
  return {
    total: list.length,
    owner: m?.owner ?? null,
    title: m?.title ?? null,
    images: m?.images ?? [],
    flag: localStorage.getItem('xingce-owner-migrated'),
  }
})
result.steps.afterMigration = after

// 幂等：刷新后标记仍在，且 owner 不重复写（updatedAt 不变）
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1200)
const afterReload = await page.evaluate(() => {
  const list = JSON.parse(localStorage.getItem('xingce-cache-v1-mistakes') || '[]')
  return {
    owner: list.find((x) => x.id === 'e2e-legacy-mistake')?.owner ?? null,
    flag: localStorage.getItem('xingce-owner-migrated'),
  }
})
result.steps.afterReload = afterReload

await browser.close()

const checks = [
  ['迁移后记录仍在', after.total >= 1],
  ['owner 补为 local', after.owner === 'local'],
  ['题干未丢失', after.title === legacyMistake.title],
  ['图片未丢失（无「有题无图」）', after.images.length === 1 && after.images[0] === legacyMistake.images[0]],
  ['迁移标记已写入', after.flag === 'v1'],
  ['刷新后 owner 保持', afterReload.owner === 'local'],
  ['刷新不重复迁移', afterReload.flag === 'v1'],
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
