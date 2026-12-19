// E2E：解析显示时公式图按正文字号缩放，图内文字与正文比例协调（根治图比正文大 2-3 倍）
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const ID = 'e2e-analysis-scale-1'
// 320×80 宽公式图：原始高度 80px，图内文字占比大
const pngBuf = await readFile(new URL('./fixtures/formula-wide.png', import.meta.url))
const IMG_SRC = 'data:image/png;base64,' + pngBuf.toString('base64')
const STEM = '解析公式图字号协调E2E题'
const ANALYSIS_HTML = `<p>根据公式可知功率=<span class="rt-image" contenteditable="false"><img src="${IMG_SRC}" alt="公式图片" width="320" style="width:320px" data-w="320"><span class="rt-handle"></span><span class="rt-remove">×</span></span>，继续推导如下。</p>`

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
const page = await context.newPage()
const errors = []
page.on('pageerror', (e) => { if (!/tesseract|worker\.min\.js/i.test(String(e))) errors.push(String(e)) })

await page.goto(BASE + '#/mistakes', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(700)
await page.evaluate(({ id, stem, html }) => {
  const mistake = {
    id, title: stem, type: '数量关系', options: ['A', 'B', 'C', 'D'], answer: 'B',
    analysis: '根据公式可知功率=[图]，继续推导如下。', analysisHtml: html,
    notes: '', tags: [], images: [], reviewCount: 0, correctCount: 0,
    createdAt: 1000, updatedAt: 2000,
  }
  localStorage.setItem('xingce-cache-v1-mistakes', JSON.stringify([mistake]))
}, { id: ID, stem: STEM, html: ANALYSIS_HTML })
// reload 让 stateOf 重新从 localStorage 读取种子数据
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(600)
await page.goto(BASE + '#/mistakes/' + ID, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(900)
// 详情默认是做题模式（解析隐藏）：单选题需选择选项后才揭示解析区
const optionB = page.locator('.option-item').filter({ hasText: 'B' }).first()
if (await optionB.count()) { await optionB.click(); await page.waitForTimeout(300) }
const reveal = page.getByRole('button', { name: /对答案/ }).first()
if (await reveal.count()) { await reveal.click(); await page.waitForTimeout(300) }

const block = page.locator('.analysis-block').first()
await block.waitFor({ state: 'visible', timeout: 8000 })
const m = await block.evaluate((el) => {
  const img = el.querySelector('img')
  if (!img) return null
  const ir = img.getBoundingClientRect()
  const cs = getComputedStyle(el)
  const fontSize = parseFloat(cs.fontSize)
  const lineHeight = parseFloat(cs.lineHeight) || fontSize * 1.75
  // 正文文字 rect：取包含文字的文本节点
  let textRect = null
  for (const n of el.querySelectorAll('p')) {
    for (const c of Array.from(n.childNodes)) {
      if (c.nodeType === 3 && (c.textContent || '').trim()) {
        const rg = document.createRange()
        rg.selectNodeContents(c)
        textRect = rg.getBoundingClientRect()
        break
      }
    }
    if (textRect) break
  }
  return {
    imgHeight: ir.height, imgWidth: ir.width,
    fontSize, lineHeight,
    textHeight: textRect?.height ?? null,
    naturalHeight: img.naturalHeight, naturalWidth: img.naturalWidth,
    hasWidthAttr: img.hasAttribute('width'), hasStyle: img.getAttribute('style'),
    html: el.innerHTML.slice(0, 400),
  }
})
assert.ok(m, '解析区须渲染公式图')
assert.ok(m.naturalHeight === 80, `测试图原始高度应为 80px，实际 ${m.naturalHeight}`)
// 核心断言：渲染高度远小于原始 80px，且绑定正文字号约 2.4em（允许解析 CSS 舍入）
assert.ok(m.imgHeight < 40, `公式图须按字号缩放(约2.4em)，不得按原始80px渲染，实际 ${m.imgHeight.toFixed(1)}px`)
assert.ok(m.imgHeight <= m.fontSize * 2.6, `公式图高度须<=2.6倍正文字号，实际 ${m.imgHeight.toFixed(1)}px vs 字号 ${m.fontSize}px`)
assert.ok(m.imgHeight >= m.fontSize * 2.1, `公式图高度须>=2.1倍正文字号(保证公式图内文字可读)，实际 ${m.imgHeight.toFixed(1)}px`)
assert.ok(m.imgWidth > 0 && m.imgWidth < m.naturalWidth, `公式图宽度须按比例缩小，实际 ${m.imgWidth.toFixed(1)}px vs 原图 ${m.naturalWidth}px`)
// richHtmlForPreview 已剥离固定尺寸
assert.ok(!m.hasWidthAttr && !m.hasStyle, '预览图须无 width/style 固定尺寸，交由 CSS em 控制')
assert.deepEqual(errors, [], `不应有 JS 报错：${errors.join('; ')}`)
console.log('E2E 解析公式图字号协调：PASS')
console.log(JSON.stringify(m, null, 2))
await browser.close()
