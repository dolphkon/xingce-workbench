// E2E：题库校对解析富文本（粘贴图片）+ 题库↔错题库解析双向同源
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

const STEM = '甲以加速度a行驶三十分钟后追上乙求乙的速度是多少'
const LONG_ANALYSIS = Array.from({ length: 14 }, (_, i) => `第${i + 1}步：设甲加速度为a，乙速度为v，按追及距离列方程并求解。`).join('\n')
const SHORT_ANALYSIS = '错题侧编辑后的最新解析：v=E乙=45a，校对完成。'
const IMG_DATA = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

// contentEditable 富文本编辑器：以 innerHTML 注入并触发 input/blur，模拟用户输入（含粘贴图片）
async function setRich(selector, html) {
  await page.locator(selector).evaluate((el, value) => {
    el.innerHTML = value
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('blur', { bubbles: true }))
  }, html)
}
async function getRich(selector) {
  return page.locator(selector).evaluate((el) => el.innerHTML)
}

await page.goto(BASE + '#/question-bank', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1200)
await page.evaluate(({ stem }) => {
  const bank = {
    id: 'e2e-b1', category: '单选题', module: '数量关系', material: '', stem,
    options: ['30', '45', '60', '75'], answer: 'B', analysis: '旧解析',
    source: '2027年国家公务员录用考试《行测》题（行政执法卷）',
    images: [], no: 42, order: 1, createdAt: 1000, updatedAt: 2000,
  }
  const mistake = {
    id: 'e2e-m1', bankId: 'e2e-b1', title: stem, type: '数量关系',
    options: ['30', '45', '60', '75'], answer: 'B', analysis: '旧解析',
    notes: '<p>复盘笔记不应被同步覆盖</p>', reviewStatus: 'mastering', tags: [],
    images: [], reviewCount: 3, correctCount: 2, createdAt: 1000, updatedAt: 2000,
  }
  localStorage.setItem('xingce-cache-v1-bank', JSON.stringify([bank]))
  localStorage.setItem('xingce-cache-v1-mistakes', JSON.stringify([mistake]))
}, { stem: STEM })
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1500)

const r = {}
// 1. 打开题库校对弹窗，解析富文本区可见且足够大
await page.locator('.btn-edit-question').first().click()
const analysisBody = page.locator('[data-field="bank-analysis"] .rte-analysis')
await analysisBody.waitFor({ state: 'visible' })
r.initialHeight = await analysisBody.evaluate((el) => el.getBoundingClientRect().height)
assert.ok(r.initialHeight >= 200, `解析富文本区初始高度应≥200px，实际 ${r.initialHeight}`)

// 2. 输入长解析后高度自动增大；同时插入一张图片（模拟粘贴公式截图）
const longHtml = LONG_ANALYSIS.split('\n').map((l) => `<div>${l}</div>`).join('')
await setRich('[data-field="bank-analysis"] .rte-analysis', longHtml + `<p><img src="${IMG_DATA}" alt="公式"></p>`)
await page.waitForTimeout(150)
r.grownHeight = await analysisBody.evaluate((el) => el.getBoundingClientRect().height)
assert.ok(r.grownHeight > r.initialHeight, `解析富文本区应随内容增高，实际 ${r.grownHeight} vs ${r.initialHeight}`)

// 3. 题库校对保存 → 同步到关联错题，解析含图，且不覆盖错题专属字段
await page.getByRole('button', { name: /保存修改/ }).click()
await page.waitForTimeout(400)
const readStore = (name) => page.evaluate((n) => JSON.parse(localStorage.getItem(`xingce-cache-v1-${n}`) || '[]'), name)
let mistakes = await readStore('mistakes')
let banks = await readStore('bank')
r.bankSaved = banks.find((x) => x.id === 'e2e-b1')
r.mistakeAfterBankSave = mistakes.find((x) => x.id === 'e2e-m1')
assert.ok(r.bankSaved?.analysisHtml?.includes('<img'), '题库解析富文本须保留内嵌图片')
assert.ok(r.bankSaved?.analysis?.includes('第1步'), '题库解析纯文本副本须保存成功')
assert.ok(r.mistakeAfterBankSave?.analysisHtml?.includes('<img'), '题库校对保存后错题须同步含图解析')
assert.equal(r.mistakeAfterBankSave?.notes, '<p>复盘笔记不应被同步覆盖</p>', '同步不得覆盖错题笔记')
assert.equal(r.mistakeAfterBankSave?.reviewStatus, 'mastering', '同步不得覆盖掌握度')

// 4. 错题编辑页打开即展示最新解析；改解析保存后同步回题库
await page.goto(BASE + '#/mistakes', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1200)
await page.locator('.list-item', { hasText: STEM.slice(0, 12) }).locator('button[title="编辑"]').click()
await page.locator('.rte-analysis').last().waitFor({ state: 'visible' })
r.mistakeFormAnalysis = await getRich('.rte-analysis')
assert.ok(r.mistakeFormAnalysis.includes('<img'), '错题编辑页须展示题库侧含图解析')
await setRich('.rte-analysis', `<div>${SHORT_ANALYSIS}</div>`)
await page.getByRole('button', { name: /保存修改/ }).click()
await page.waitForTimeout(400)
banks = await readStore('bank')
mistakes = await readStore('mistakes')
r.bankAfterMistakeSave = banks.find((x) => x.id === 'e2e-b1')
r.mistakeSavedAnalysis = mistakes.find((x) => x.id === 'e2e-m1')?.analysis
assert.equal(r.mistakeSavedAnalysis, SHORT_ANALYSIS, '错题解析须保存成功')
assert.equal(r.bankAfterMistakeSave?.analysis, SHORT_ANALYSIS, '错题保存后题库须展示同一套解析')

// 5. 回到题库校对，确认展示错题侧最新解析
await page.goto(BASE + '#/question-bank', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1200)
await page.locator('.btn-edit-question').first().click()
r.bankFormAnalysis = await getRich('[data-field="bank-analysis"] .rte-analysis')
assert.ok(r.bankFormAnalysis.includes(SHORT_ANALYSIS.slice(0, 8)), '题库校对页须展示错题侧最新解析')
assert.deepEqual(errors, [], `不应有 JS 报错：${errors.join('; ')}`)

console.log('E2E 题库解析图片 + 双向同源：PASS')
console.log({ initialHeight: r.initialHeight, grownHeight: r.grownHeight, finalAnalysis: r.bankFormAnalysis, errors })
await browser.close()
