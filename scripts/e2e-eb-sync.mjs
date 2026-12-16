// E2E：Web 错题库展示 iPad 艾宾浩斯档位 + 归档联动
// 验证：① 列表 chip 显示 D0/D7/D30 档位而非「未掌握/掌握中」 ② 已归档题不进错题库、进归档库
// ③ 无 eb 字段的历史题按掌握度推算档位（unmastered→D0、learning→D7）
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } })
const errors = []
page.on('pageerror', (e) => {
  const msg = String(e)
  if (/tesseract|worker\.min\.js|importScripts/i.test(msg)) return
  errors.push(msg)
})

const now = Date.now()
const mk = (id, title, extra) => ({
  id, title, type: '常识判断', options: ['A', 'B', 'C', 'D'], answer: 'A', userAnswer: '',
  analysis: '', tags: [], images: [], createdAt: now, updatedAt: now,
  reviewCount: 0, correctCount: 0, reviewStatus: 'unmastered', ...extra,
})
const seed = [
  mk('eb-d0', '档位D0题（iPad今日首刷）', { ebStage: 0, ebStreak: 0, ebDueIn: 0 }),
  mk('eb-d7', '档位D7题（iPad第七日）', { ebStage: 3, ebStreak: 3, ebDueIn: 2 }),
  mk('eb-d30', '档位D30题', { ebStage: 5, ebStreak: 5, ebDueIn: 9 }),
  mk('eb-arch', '已归档题（iPad六档全过）', { ebArchived: true, ebStage: 6, reviewStatus: 'mastered' }),
  mk('eb-legacy-u', '历史题无档位未掌握', {}),
  mk('eb-legacy-l', '历史题无档位掌握中', { reviewStatus: 'learning' }),
]

await page.goto(BASE)
await page.evaluate((mistakes) => {
  localStorage.setItem('xingce-cache-v1-mistakes', JSON.stringify(mistakes))
  localStorage.setItem('xingce-cache-v1-docs', '[]')
  localStorage.setItem('xingce-cache-v1-categories', '[]')
}, seed)
await page.evaluate(async (mistakes) => {
  await new Promise((resolve, reject) => {
    const req = indexedDB.open('xingce-workbench', 6)
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction(['mistakes'], 'readwrite')
      const ms = tx.objectStore('mistakes')
      ms.clear(); mistakes.forEach((m) => ms.put(m))
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onerror = () => { db.close(); reject(tx.error) }
    }
  })
}, seed)

await page.goto(BASE + '#/mistakes')
await page.waitForSelector('.list-item', { timeout: 10000 })
const r = {}

// 1. 错题库只显示 5 道活跃题（已归档题被排除）
r.listCount = await page.locator('.list-item').count()
assert.equal(r.listCount, 5, '错题库应排除已归档题，显示 5 道活跃题')

// 2. 列表 chip 显示档位而非掌握度文案
const chips = await page.locator('.item-meta .chip').allTextContents()
const chipSet = chips.map((c) => c.trim())
r.chipSet = chipSet
assert.ok(chipSet.includes('D0'), '应显示 D0 档位 chip')
assert.ok(chipSet.includes('D7'), '应显示 D7 档位 chip')
assert.ok(chipSet.includes('D30'), '应显示 D30 档位 chip')
assert.ok(!chipSet.includes('未掌握'), '不应再显示「未掌握」')
assert.ok(!chipSet.includes('掌握中'), '不应再显示「掌握中」')

// 3. 档位 chip 数量：D0 两道（eb-d0 + 历史未掌握）、D7 两道（eb-d7 + 历史掌握中）、D30 一道
r.d0Count = chipSet.filter((c) => c === 'D0').length
r.d7Count = chipSet.filter((c) => c === 'D7').length
assert.equal(r.d0Count, 2, 'D0 应为 2 道（真实档位 + 历史未掌握推算）')
assert.equal(r.d7Count, 2, 'D7 应为 2 道（真实档位 + 历史掌握中推算）')

// 4. 归档库显示已归档题，档位 chip 为「归档」
await page.goto(BASE + '#/archive')
await page.waitForSelector('.list-item', { timeout: 10000 })
r.archiveCount = await page.locator('.list-item').count()
assert.equal(r.archiveCount, 1, '归档库应显示 1 道已归档题')
const archChips = (await page.locator('.item-meta .chip').allTextContents()).map((c) => c.trim())
r.archChips = archChips
assert.ok(archChips.includes('归档'), '归档库 chip 应显示「归档」')

// 5. 无 JS 报错
r.errors = errors
assert.deepEqual(errors, [], '不应有 JS 报错')

console.log('E2E 艾宾浩斯联动：PASS')
console.log(JSON.stringify(r, null, 2))
await browser.close()
