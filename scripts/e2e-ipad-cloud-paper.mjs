// E2E：iPad 云端套卷缓存恢复后——补漏题(130)、图形题回填内置图、答题卡题量可见
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const CACHE_KEY = 'xingce-ipad-cloud-papers-v1'
const TITLE = '2027年国家公务员录用考试《行测》题（行政执法卷网友回忆版）'

const ipad = readFileSync(new URL('../public/ipad-app.html', import.meta.url), 'utf8')
function jsonBlock(id) {
  const m = new RegExp(`<script[^>]*id=["']${id}["'][^>]*>([\\s\\S]*?)</script>`).exec(ipad)
  return JSON.parse(m[1])
}
const builtin = jsonBlock('realSetsData').find((s) => s.title === TITLE)

// 模拟云端卷：删第45题（漏题），图形题 76 图设空串占位
const cloudQs = builtin.questions
  .filter((q) => Number(q.no) !== 45)
  .map((q) => {
    const imgs = (q.images || []).slice()
    const matImgs = (q.materialImgs || []).slice()
    const images = Number(q.no) === 76 ? [''] : (imgs.length ? imgs : (matImgs.length ? matImgs : []))
    return {
      no: q.no, title: q.stem || q.title || '', type: q.module || '常识',
      options: (q.options || []).slice(), answer: q.answer || '', analysis: q.analysis || '',
      images, material: q.material || '', subModule: '',
    }
  })

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1194, height: 834 } })
const errors = []
page.on('pageerror', (e) => {
  const msg = String(e)
  if (/tesseract|worker\.min\.js|importScripts|analytics|xcSdk/i.test(msg)) return
  errors.push(msg)
})

await page.goto(BASE)
await page.evaluate(([key, title, qs]) => {
  localStorage.setItem(key, JSON.stringify({ questionsByTitle: { [title]: { title, questions: qs, updatedAt: Date.now() } } }))
}, [CACHE_KEY, TITLE, cloudQs])
await page.goto(BASE + 'ipad-app.html')
await page.waitForTimeout(1200)

const r = {}
// 进入题库页 → 2027 执法卷 → 打开答题
await page.evaluate(() => {
  const btns = Array.from(document.querySelectorAll('[data-go]'))
  const t = btns.find((b) => /题库|sets/.test(b.getAttribute('data-go') || ''))
  if (t) t.click()
})
await page.waitForTimeout(400)
// 切到「推荐」显示全部地区，才能看到国家卷
await page.evaluate(() => {
  const b = document.querySelector('[data-set-region="推荐"]')
  if (b) b.click()
})
await page.waitForTimeout(400)
// 找到 2027 执法卷对应的 .set-item 并点「开始刷题」
const item = page.locator('.set-item').filter({ hasText: '2027年国家公务员录用考试' }).first()
r.setItemFound = await item.count()
if (await item.count()) {
  await item.locator('.btn').click()
  await page.waitForTimeout(900)
}
r.titleText = (await page.locator('#runnerTitle').textContent().catch(() => '')) || ''
r.has130 = /130\s*题/.test(r.titleText)
// 答题卡题量徽标可见
r.sheetProgressText = (await page.locator('#sheetProgress').textContent().catch(() => '')) || ''
r.sheetProgressVisible = await page.locator('#sheetProgress').isVisible().catch(() => false)
// 渲染的题卡数与第76题图
r.qCards = await page.locator('.exam-q').count()
const q76imgs = await page.evaluate(() => {
  const cards = Array.from(document.querySelectorAll('.exam-q'))
  const card = cards.find((c) => (c.querySelector('.q-no')?.textContent || '').replace(/\D/g, '') === '76')
  return card ? card.querySelectorAll('.q-images img').length : -1
})
r.q76ImgCount = q76imgs
r.errors = errors

console.log(JSON.stringify(r, null, 2))
await browser.close()

assert.ok(r.has130, `套卷题数应恢复 130，实际标题：${r.titleText}`)
assert.ok(r.sheetProgressVisible, '答题卡题量徽标须可见')
assert.ok(/\/130$/.test(r.sheetProgressText), `答题卡应显示总题量 130，实际：${r.sheetProgressText}`)
assert.ok(r.q76ImgCount > 0, '第76题应从内置图库补回题图')
assert.equal(r.errors.length, 0, `不应有 JS 报错：${r.errors.join(' | ')}`)
console.log('E2E ipad-cloud-paper: PASS')
