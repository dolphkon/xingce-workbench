// E2E：iPad 套卷错题（来源带「（套卷练习）」）缺图时，错题详情按题库回填题图
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const SET = '2027年国家公务员录用考试《行测》题（行政执法卷网友回忆版）'
const MID = `${SET}#76`
const STEM = '以下四组图形，除哪项外均呈现相同的规律性？'

const pngBuf = await readFile(new URL('./fixtures/formula-wide.png', import.meta.url))
const IMG = 'data:image/png;base64,' + pngBuf.toString('base64')

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
const page = await context.newPage()
const errors = []
page.on('pageerror', (e) => { if (!/tesseract|worker\.min\.js/i.test(String(e))) errors.push(String(e)) })

await page.goto(BASE + '#/mistakes', { waitUntil: 'domcontentloaded' })
await page.evaluate(({ set, mid, stem, img }) => {
  const bank = [{
    id: 'ob-q-2027gkzf-076', source: set, no: 76, module: '判断推理', category: '单选题',
    stem, options: ['见上图A', '见上图B', '见上图C', '见上图D'], answer: 'B', analysis: '正确答案：B。',
    images: [img], materialImages: [], material: '', materialHtml: '', createdAt: 1, updatedAt: 2,
  }]
  const mistake = {
    id: mid, title: stem, type: '判断推理', options: ['见上图A', '见上图B', '见上图C', '见上图D'],
    answer: 'B', analysis: '正确答案：B。', source: `${set}（套卷练习）`,
    tags: ['套卷练习'], images: [], materialImages: [], material: '', materialHtml: '',
    reviewCount: 0, correctCount: 0, createdAt: 3, updatedAt: 4,
  }
  localStorage.setItem('xingce-cache-v1-bank', JSON.stringify(bank))
  localStorage.setItem('xingce-cache-v1-mistakes', JSON.stringify([mistake]))
}, { set: SET, mid: MID, stem: STEM, img: IMG })
await page.reload({ waitUntil: 'domcontentloaded' })
await page.goto(BASE + '#/mistakes/' + encodeURIComponent(MID), { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(900)

// 等应用外壳与详情路由真正挂载；Vite dev 首次转换大 JSON 可能耗时，不计入回填耗时
await page.waitForFunction(() => !!document.body?.innerText.includes('错题详情'), null, { timeout: 60000, polling: 100 })
const started = Date.now()
await page.waitForFunction(() => {
  const el = document.querySelector('.question-images img')
  return !!el && el.naturalWidth > 0
}, null, { timeout: 15000, polling: 100 })
console.log(`回填耗时 ${Date.now() - started}ms`)
const image = page.locator('.question-images img').first()
const info = await image.evaluate((el) => ({
  src: el.getAttribute('src') || '',
  width: el.naturalWidth,
  height: el.naturalHeight,
  alt: el.getAttribute('alt'),
}))
assert.ok(info.src.startsWith('data:image/'), `应回填题库原图，实际 src=${info.src.slice(0, 40)}`)
assert.ok(info.width > 0 && info.height > 0, `回填图应真实可加载，实际 ${info.width}×${info.height}`)
assert.deepEqual(errors, [], `不应有 JS 报错：${errors.join('; ')}`)
console.log('E2E 错题缺图回填：PASS')
console.log(JSON.stringify({ ...info, src: info.src.slice(0, 40) + '…' }, null, 2))
await browser.close()
