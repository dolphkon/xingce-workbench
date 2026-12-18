// E2E：解析编辑器「文字 → 公式图 → 文字」内联混排，图片后可直接续写
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
const STEM = '行测内联公式混排E2E题干甲乙追及求速度'

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
// 禁用 Service Worker，避免 PWA 缓存旧 bundle 导致测不到最新代码
const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: 'block' })
const page = await context.newPage()
const errors = []
page.on('pageerror', (e) => {
  const msg = String(e)
  if (/tesseract|worker\.min\.js|importScripts/i.test(msg)) return
  errors.push(msg)
})

await page.goto(BASE + '#/mistakes', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(800)
await page.evaluate(({ stem }) => {
  const mistake = {
    id: 'e2e-inline-m1', title: stem, type: '数量关系',
    options: ['A', 'B', 'C', 'D'], answer: 'B', analysis: '',
    notes: '', tags: [], images: [], reviewCount: 0, correctCount: 0,
    createdAt: 1000, updatedAt: 2000,
  }
  localStorage.setItem('xingce-cache-v1-mistakes', JSON.stringify([mistake]))
}, { stem: STEM })
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1200)

const r = {}
// 1. 打开错题编辑弹窗，定位解析富文本编辑器
await page.locator('.list-item', { hasText: STEM.slice(0, 10) }).locator('button[title="编辑"]').click()
const editor = page.locator('.rte-analysis').first()
await editor.waitFor({ state: 'visible' })

// 2. 输入前置文字，光标留在末尾
await editor.click()
await page.keyboard.type('甲方速度')
r.beforeInsert = await editor.evaluate((el) => el.innerHTML)

// 3. 点「插入图片」→ 真实文件输入路径（验证光标快照在文件对话框场景生效）
// 先点按钮保存光标快照（setInputFiles 不会触发 click），再对同一 .rte 内的 input 设文件
const rteBox = page.locator('.rte').filter({ has: editor })
await rteBox.locator('button[title^="插入图片"]').click()
const fileInput = rteBox.locator('input[type="file"]')
await fileInput.setInputFiles({ name: 'formula.png', mimeType: 'image/png', buffer: PNG })
await page.waitForTimeout(400)
r.afterInsert = await editor.evaluate((el) => el.innerHTML)

// 4. 图片后继续输入文字——验证锚点生效
await page.keyboard.type('乙方速度')
r.afterContinue = await editor.evaluate((el) => el.innerHTML)

// 断言 DOM 顺序：文字 → 图片 → 文字
const text = await editor.evaluate((el) => el.textContent.replace(/\u200b/g, ''))
r.plainText = text
assert.ok(/甲方速度/.test(text), '前置文字须保留')
assert.ok(/乙方速度/.test(text), '图片后须能继续输入文字')

// 图片包装必须夹在两段文字之间（内联，非末尾追加）
const domOrder = await editor.evaluate((el) => {
  const kids = Array.from(el.childNodes)
  const idxTextA = kids.findIndex((n) => n.textContent?.includes('甲方速度'))
  const idxImg = kids.findIndex((n) => n.nodeType === 1 && (n).classList?.contains('rt-image'))
  const idxTextB = kids.findIndex((n) => n.textContent?.includes('乙方速度'))
  return { idxTextA, idxImg, idxTextB, count: kids.length }
})
r.domOrder = domOrder
assert.ok(domOrder.idxTextA >= 0 && domOrder.idxImg > domOrder.idxTextA && domOrder.idxTextB > domOrder.idxImg,
  `图片须内联插在两段文字之间，实际节点顺序 ${JSON.stringify(domOrder)}`)

// 无强制换行；图片包装 inline-block；零宽锚点在图片之后
assert.ok(!/<br>/.test(r.afterContinue), '图片与文字之间不得出现 <br> 强制换行')
assert.ok(/class="rt-image"/.test(r.afterContinue), '图片须带 rt-image 包装')
const anchorInfo = await editor.evaluate((el) => {
  const wrap = el.querySelector('.rt-image')
  const next = wrap?.nextSibling
  return { nextIsText: next?.nodeType === 3, text: next?.textContent ?? '', hasZeroWidth: (next?.textContent ?? '').startsWith('\u200b') }
})
r.anchor = anchorInfo
assert.ok(anchorInfo.hasZeroWidth, '图片包装后须保留零宽字符锚点，保证光标可续写')

// 5. 保存 → 纯文本副本不含零宽字符，且两段文字都在
await page.getByRole('button', { name: /保存修改/ }).click()
await page.waitForTimeout(400)
const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('xingce-cache-v1-mistakes') || '[]')[0])
r.savedAnalysis = saved?.analysis
r.savedHtml = saved?.analysisHtml
assert.ok(!/\u200b/.test(saved?.analysis || ''), '保存的纯文本不得含零宽字符')
assert.ok(/甲方速度/.test(saved?.analysis || '') && /乙方速度/.test(saved?.analysis || ''), '保存的解析须含前后两段文字')
assert.ok(/<img/.test(saved?.analysisHtml || ''), '保存的富文本须含图片')

assert.deepEqual(errors, [], `不应有 JS 报错：${errors.join('; ')}`)
console.log('E2E 解析内联公式混排：PASS')
console.log(JSON.stringify({ beforeInsert: r.beforeInsert, domOrder: r.domOrder, anchor: r.anchor, savedAnalysis: r.savedAnalysis, errors }, null, 2))
await browser.close()
