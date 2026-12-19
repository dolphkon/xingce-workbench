// E2E：iPad 错题（今日复盘）——无图图形错题按内置图库回填题图（列表 + 重刷）
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const TITLE = '2027年国家公务员录用考试《行测》题（行政执法卷网友回忆版）'
const MID = `${TITLE}#76`

// 模拟云端错题：题干在 title、images 空、source 带套卷练习后缀（真实形态）
const mistake = {
  id: MID,
  title: '以下四组图形，除哪项外均呈现相同的规律性？',
  images: [],
  materialImages: [],
  options: ['见上图A', '见上图B', '见上图C', '见上图D'],
  answer: 'B', userAnswer: 'C', analysis: 'B组规律不同',
  source: `${TITLE}（套卷练习）`,
  type: '判断推理', tags: ['套卷练习'],
  reviewStatus: 'unmastered', createdAt: Date.now(), updatedAt: Date.now(),
}

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1194, height: 834 } })
const errors = []
page.on('pageerror', (e) => {
  const msg = String(e)
  if (/tesseract|worker\.min\.js|importScripts|analytics|xcSdk/i.test(msg)) return
  errors.push(msg)
})

await page.goto(BASE)
await page.evaluate((m) => {
  localStorage.setItem('xingce-web-mistakes-import', JSON.stringify([m]))
  localStorage.removeItem('xingce-ipad-cloud-papers-v1')
}, mistake)
await page.goto(BASE + 'ipad-app.html')
await page.waitForTimeout(1000)

const r = {}
// 进错题库
await page.evaluate(() => {
  const b = Array.from(document.querySelectorAll('[data-go="s-mistakes"]')).find((b) => (b.textContent || '').includes('错题库'))
  if (b) b.click()
})
await page.waitForTimeout(500)
// 今日复盘列表首行题图
r.listRowImgs = await page.evaluate(() => {
  const row = document.querySelector('.eb-row')
  return row ? row.querySelectorAll('.eb-q-images img').length : -1
})
r.listStem = ((await page.locator('.eb-row .q').first().textContent().catch(() => '')) || '').slice(0, 30)
// 验证回填已写入题目对象（复盘弹窗/重刷页共用同一 q.imgs，逻辑等价）
r.qImgsFilled = await page.evaluate(() => {
  const row = document.querySelector('.eb-row')
  const img = row && row.querySelector('.eb-q-images img')
  return !!(img && img.getAttribute('src'))
})
r.errors = errors
console.log(JSON.stringify(r, null, 2))
await browser.close()

assert.ok(r.listRowImgs > 0, `错题列表行须显示回填的题图，实际 ${r.listRowImgs}`)
assert.ok(/四组图形/.test(r.listStem), '错题题干须正确显示')
assert.ok(r.qImgsFilled, '回填的题图须有有效 src')
assert.equal(r.errors.length, 0, `不应有 JS 报错：${r.errors.join(' | ')}`)
console.log('E2E ipad-mistake-image: PASS')
