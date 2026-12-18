// E2E：解析编辑器「文字 → 公式图 → 文字」内联混排，图片后可直接续写
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
// 320×80 的宽扁公式图（PNG）：用于验证图片按宽高比自适应、且能紧挨在文字后同一行
const PNG = Buffer.from(
  await (await import('node:fs/promises')).readFile(new URL('./fixtures/formula-wide.png', import.meta.url)),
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

// 2. 输入前置文字（长文案把光标推到接近行尾，复现用户「充电功率=」截图场景），光标留在末尾
await editor.click()
await page.keyboard.type('根据功率均匀降低知该类题类似匀变速问题则一段时间内的充电功率等于甲方速度')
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

// 几何断言：图片须「紧挨在文字后同一行」——这是用户核心诉求（公式紧跟「=」）
const geo = await editor.evaluate((el) => {
  const wrap = el.querySelector('.rt-image')
  const img = wrap?.querySelector('img')
  if (!img) return null
  const imgRect = img.getBoundingClientRect()
  // 找到图片前紧邻的文字节点，测量其末尾位置
  const nodes = Array.from(el.childNodes)
  const imgIdx = nodes.indexOf(wrap)
  let textNode = null
  for (let i = imgIdx - 1; i >= 0; i--) {
    const n = nodes[i]
    if (n.nodeType === 3 && (n.textContent || '').trim()) { textNode = n; break }
  }
  let textRect = null
  if (textNode) {
    const rg = document.createRange()
    rg.setStart(textNode, Math.max(0, (textNode.textContent || '').length - 1))
    rg.setEnd(textNode, textNode.textContent.length)
    textRect = rg.getBoundingClientRect()
  }
  const bodyRect = el.getBoundingClientRect()
  return {
    imgTop: imgRect.top, imgBottom: imgRect.bottom, imgLeft: imgRect.left, imgWidth: imgRect.width,
    textTop: textRect?.top ?? null, textBottom: textRect?.bottom ?? null, textRight: textRect?.right ?? null,
    bodyRight: bodyRect.right,
    hasText: !!textNode,
  }
})
r.geo = geo
assert.ok(geo && geo.hasText, '须能定位图片前的文字节点以测量同行')
// 同一行判定：图片垂直中心与文字垂直中心差 < 行高（约 22px）；换行会差出一个图片高度
const imgMid = (geo.imgTop + geo.imgBottom) / 2
const textMid = (geo.textTop + geo.textBottom) / 2
assert.ok(Math.abs(imgMid - textMid) < 24,
  `图片须与前置文字同一行（紧挨文字后），实际中心差 ${Math.abs(imgMid - textMid).toFixed(1)}px`)
// 水平紧邻：图片左边缘距文字末尾 < 16px（含零宽锚点与边距），不得远隔或另起一行
const horizontalGap = geo.imgLeft - (geo.textRight ?? geo.imgLeft)
assert.ok(horizontalGap >= -4 && horizontalGap < 16,
  `图片须紧挨文字之后，实际水平间距 ${horizontalGap.toFixed(1)}px`)
// 自适应宽度：320×80 原图按目标高度 40 推得 ~160px，且必须远小于旧的固定 360px
assert.ok(geo.imgWidth > 0 && geo.imgWidth <= 320, `图片宽度须按宽高比自适应（<=原图320），实际 ${geo.imgWidth.toFixed(1)}px`)
assert.ok(geo.imgWidth < 300, `图片不得再被固定为大宽度挤到下一行，实际 ${geo.imgWidth.toFixed(1)}px`)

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
console.log(JSON.stringify({ domOrder: r.domOrder, geo: r.geo, anchor: r.anchor, savedAnalysis: r.savedAnalysis, errors }, null, 2))
await browser.close()
