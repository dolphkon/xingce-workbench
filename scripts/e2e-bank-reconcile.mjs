// E2E：题库跨端污染自愈——模拟「他机」被污染的本地题库，
// 启动后应自动补齐漏题/去重/归一碎片卷/回填资料分析图，且幂等。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/officialBank.json'), 'utf8'))
const seedMeta = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/officialBankMeta.json'), 'utf8'))

// 构造污染副本：
//  - 删掉 3 道有图题（漏题）
//  - 其余题图片全部清空（资料分析无图）
//  - 资料分析题 source 加污染标记（碎片卷变体）
//  - 额外塞 2 份重复题（id 不在 seed，指纹命中 seed）
const missing = seed.filter((q) => (q.images || []).some((s) => s && s.length > 10)).slice(0, 3)
const missingIds = missing.map((q) => q.id)
const SOURCE_VARIANT = '【污染碎片卷】'
const polluted = seed
  .filter((q) => !missingIds.includes(q.id))
  .map((q) => ({
    ...q,
    images: [],
    hasImage: false,
    source: q.module === '资料分析' ? `${SOURCE_VARIANT}${String(q.source || '')}` : q.source,
  }))
polluted.push({ ...seed[0], id: 'dup-pollution-a' }, { ...seed[1], id: 'dup-pollution-b' })

const sampleIds = seed
  .filter((q) => q.module === '资料分析' && (q.images || []).some((s) => s && s.length > 10))
  .slice(0, 5)
  .map((q) => q.id)

const result = { errors: [], steps: {} }
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', (err) => result.errors.push(String(err).slice(0, 200)))

// initScript 每次导航都跑，但只在首次注入污染；reload 不再重置，保证幂等验证真实。
await page.addInitScript(({ bank, sig }) => {
  if (sessionStorage.getItem('__e2e_reconcile_seeded')) return
  sessionStorage.setItem('__e2e_reconcile_seeded', '1')
  localStorage.setItem('xingce-cache-v1-bank', JSON.stringify(bank))
  localStorage.setItem('xingce-deleted-v1-bank', JSON.stringify([]))
  localStorage.setItem('xingce-bank-seed-version', sig)
  localStorage.setItem('xingce-option-text-repair-version', 'v3-partial-pollution-rerender-20261209')
  localStorage.setItem('xingce-image-backfill-version', 'v1-official-images-20261212')
  localStorage.removeItem('xingce-bank-reconcile-v1')
}, { bank: polluted, sig: seedMeta.sig })

result.steps.prepared = {
  seedTotal: seed.length, pollutedTotal: polluted.length, missingIds,
  sourceVariantSample: polluted.find((q) => q.module === '资料分析')?.source,
}

// 从 IndexedDB 读 bank 全量（图片真源，localStorage 精简版会剥离 data: 图）
async function readIdbBank() {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const req = indexedDB.open('xingce-workbench')
    req.onerror = () => reject(String(req.error))
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction('bank', 'readonly')
      const all = tx.objectStore('bank').getAll()
      all.onsuccess = () => resolve(all.result)
      all.onerror = () => reject(String(all.error))
    }
  }))
}

await page.goto(BASE, { waitUntil: 'domcontentloaded' })
// 等对账写回完成：墓碑出现两份重复题 id + 对账标记写入（标记在最后一步写）
await page.waitForFunction(
  () => {
    try {
      const deleted = JSON.parse(localStorage.getItem('xingce-deleted-v1-bank') || '[]')
      return deleted.includes('dup-pollution-a') && deleted.includes('dup-pollution-b')
        && Boolean(localStorage.getItem('xingce-bank-reconcile-v1'))
    } catch {
      return false
    }
  },
  null,
  { timeout: 30000 },
).catch(() => undefined)
await page.waitForTimeout(400)

const after = await page.evaluate(({ missingIdsInPage, variant, sampleIdsInPage }) => {
  const list = JSON.parse(localStorage.getItem('xingce-cache-v1-bank') || '[]')
  const deleted = JSON.parse(localStorage.getItem('xingce-deleted-v1-bank') || '[]')
  const byId = new Map(list.map((q) => [q.id, q]))
  return {
    total: list.length,
    missingBackfilled: missingIdsInPage.map((id) => `${id}:${byId.has(id)}`),
    pollutedVariantLeft: list.filter((q) => String(q.source || '').includes(variant)).length,
    dupDeleted: ['dup-pollution-a', 'dup-pollution-b'].map((id) => `${id}:${deleted.includes(id)}`),
    reconcileMark: localStorage.getItem('xingce-bank-reconcile-v1'),
    sampleIds: sampleIdsInPage,
  }
}, { missingIdsInPage: missingIds, variant: SOURCE_VARIANT, sampleIdsInPage: sampleIds })

const idbAfter = await readIdbBank()
const idbById = new Map(idbAfter.map((q) => [q.id, q]))
result.steps.afterReconcile = {
  ...after,
  idbTotal: idbAfter.length,
  // 从 IndexedDB 真源验证：补齐的漏题和存量资料分析题都应回填 seed 原图
  missingHaveImage: missingIds.map((id) => `${id}:${(idbById.get(id)?.images || []).some((s) => s && s.length > 10)}`),
  sampleRefilled: sampleIds.map((id) => `${id}:${(idbById.get(id)?.images || []).some((s) => s && s.length > 10)}`),
}

// 幂等：再刷新一次，题数/对账标记不变
const mark1 = after.reconcileMark
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1800)
const second = await page.evaluate(() => {
  const list = JSON.parse(localStorage.getItem('xingce-cache-v1-bank') || '[]')
  return { total: list.length, reconcileMark: localStorage.getItem('xingce-bank-reconcile-v1') }
})
result.steps.secondVisit = second

await browser.close()

const a = result.steps.afterReconcile
const ok = result.errors.length === 0
  && a.total === seed.length
  && a.missingBackfilled.every((s) => s.endsWith('true'))
  && a.missingHaveImage.every((s) => s.endsWith('true'))
  && a.sampleRefilled.every((s) => s.endsWith('true'))
  && a.pollutedVariantLeft === 0
  && a.dupDeleted.every((s) => s.endsWith('true'))
  && Boolean(mark1)
  && second.total === seed.length
  && second.reconcileMark === mark1

console.log(JSON.stringify({ ok, ...result }, null, 2))
if (!ok) {
  console.error('E2E FAIL: 题库跨端污染自愈未达预期')
  process.exit(1)
}
console.log('E2E PASS: 题库跨端污染自愈')
