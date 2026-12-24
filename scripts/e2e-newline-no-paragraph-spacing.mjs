// 段落排版规则：换行本身不附带段间距；保持原有内容、标题层级与换行结构不变。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const DOC = 'e2e-newline-no-paragraph-spacing'
const T1 = '（1）中国特色社会主义进入新时代，是我国社会主要矛盾发生变化的反映，我国社会主要矛盾的变化是我们党作出中国特色社会主义进入新时代重大判断的依据。'
const T2 = '（2）中国特色社会主义进入新时代，是党的根本任务发生变化的反映党的十八大后，党面临的主要任务是，实现第一个百年奋斗目标，开启实现第二个百年奋斗目标新征程。'
const T3 = '（3）中国特色社会主义进入新时代，是中国和世界关系发生变化的反映当今时代，世界进入新的动荡变革期。'
const LINES = [
  { id: 'h1', type: 'h1', html: '一级标题', text: '一级标题' },
  { id: 'h2', type: 'h2', html: '二级标题', text: '二级标题' },
  { id: 'h3', type: 'h3', html: '三级标题', text: '三级标题' },
  { id: 'h4', type: 'h4', html: '四级标题', text: '四级标题' },
  { id: 'b1', type: 'text', html: T1, text: T1 },
  { id: 'b2', type: 'text', html: T2, text: T2 },
  { id: 'b3', type: 'text', html: T3, text: T3 },
  { id: 'b4', type: 'text', html: '', text: '' },
]
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const errors = []
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const page = await ctx.newPage()
page.on('pageerror', (e) => errors.push(String(e)))
await page.addInitScript(({ id, blocks }) => {
  if (sessionStorage.getItem('e2e-newline-seeded')) return
  sessionStorage.setItem('e2e-newline-seeded', '1')
  const now = Date.now()
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id, title: '换行无段距 E2E', content: '', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now, blocks,
  }]))
  localStorage.setItem('xingce-kb-selected', id)
}, { id: DOC, blocks: LINES })
await page.goto(`${BASE}#/knowledge?doc=${DOC}`)
await page.waitForSelector('.kb-be-editor .kb-be-content')
await page.waitForTimeout(250)

const metrics = () => page.evaluate(() => {
  const px = (v) => Math.round(parseFloat(v) * 10) / 10
  const block = (id) => document.querySelector(`.kb-be-block[data-block-id="${id}"]`)
  const info = (id) => {
    const el = block(id)
    if (!el) return null
    const cs = getComputedStyle(el)
    const c = el.querySelector('.kb-be-content')
    const ccs = c ? getComputedStyle(c) : null
    const rect = el.getBoundingClientRect()
    return {
      marginTop: px(cs.marginTop), paddingTop: px(cs.paddingTop), paddingBottom: px(cs.paddingBottom),
      lineHeight: ccs ? px(ccs.lineHeight) : -1, minHeight: ccs ? px(ccs.minHeight) : -1,
      textIndent: ccs ? px(ccs.textIndent) : -1,
      top: Math.round(rect.top), bottom: Math.round(rect.bottom), height: Math.round(rect.height),
      text: c?.textContent ?? '', html: c?.innerHTML ?? '',
    }
  }
  return {
    h1: info('h1'), h2: info('h2'), h3: info('h3'), h4: info('h4'),
    b1: info('b1'), b2: info('b2'), b3: info('b3'), b4: info('b4'),
    allBlocks: [...document.querySelectorAll('.kb-be-editor .kb-be-block')].map((el) => ({
      id: el.dataset.blockId, cls: el.className, marginTop: px(getComputedStyle(el).marginTop),
      paddingTop: px(getComputedStyle(el).paddingTop), paddingBottom: px(getComputedStyle(el).paddingBottom),
    })),
    blockCount: document.querySelectorAll('.kb-be-editor .kb-be-block').length,
  }
})

const r = {}
const m0 = await metrics()
r.zeroTextSpacing = [m0.b1, m0.b2, m0.b3, m0.b4].every((b) =>
  b.marginTop === 0 && b.paddingTop === 0 && b.paddingBottom === 0 && b.textIndent === 0)
r.zeroAdjacentMargin = m0.allBlocks.filter((b) => !b.cls.includes('kb-be-h')).every((b) => b.marginTop === 0)
r.uniformLineBox = [m0.b1, m0.b2, m0.b3, m0.b4].every((b) => Math.abs(b.minHeight - b.lineHeight) <= 0.5)
r.noGapBetweenBlocks = m0.b2.top === m0.b1.bottom && m0.b3.top === m0.b2.bottom && m0.b4.top === m0.b3.bottom
r.headingHierarchy = m0.h1.marginTop === 24 && m0.h2.marginTop === 20 && m0.h3.marginTop === 16 && m0.h4.marginTop === 12
r.contentIntact = m0.b1.text === T1 && m0.b2.text === T2 && m0.b3.text === T3 && m0.b4.text === ''

// 回车换行：仅新增一个块，间距仍为零，原文不变
await page.evaluate(() => {
  const c = document.querySelector('.kb-be-block[data-block-id="b2"] .kb-be-content')
  const walker = document.createTreeWalker(c, NodeFilter.SHOW_TEXT)
  let last = null, n
  while ((n = walker.nextNode())) last = n
  const range = document.createRange()
  range.setStart(last, last.textContent.length)
  range.collapse(true)
  const sel = window.getSelection()
  sel.removeAllRanges()
  sel.addRange(range)
  c.focus()
})
await page.keyboard.press('Enter')
await page.waitForTimeout(250)
const m1 = await metrics()
const newBlock = m1.allBlocks.find((b) => !LINES.some((l) => l.id === b.id))
r.enterAddsOneBlock = m1.blockCount === m0.blockCount + 1 && Boolean(newBlock)
r.enterNoSpacing = Boolean(newBlock) && newBlock.marginTop === 0 && newBlock.paddingTop === 0 && newBlock.paddingBottom === 0
r.enterContentIntact = m1.b2.text === T2 && m1.b1.text === T1 && m1.b3.text === T3

// 软换行 <br> 的行距与块换行一致，无额外段距
await page.evaluate(() => {
  const c = document.querySelector('.kb-be-block[data-block-id="b3"] .kb-be-content')
  const walker = document.createTreeWalker(c, NodeFilter.SHOW_TEXT)
  let last = null, n
  while ((n = walker.nextNode())) last = n
  const range = document.createRange()
  range.setStart(last, Math.min(8, last.textContent.length))
  range.collapse(true)
  const sel = window.getSelection()
  sel.removeAllRanges()
  sel.addRange(range)
  c.focus()
})
await page.keyboard.press('Shift+Enter')
await page.waitForTimeout(200)
const m2 = await metrics()
r.softBreakInBlock = (m2.b3.html.includes('<br>') || m2.b3.html.includes('\n'))
  && m2.b3.marginTop === 0 && m2.b3.paddingTop === 0 && m2.b3.paddingBottom === 0
r.softBreakTextIntact = m2.b3.text.replace(/[\n\r]/g, '') === T3
r.softBreakLineStep = Math.abs(m2.b3.height / m2.b3.lineHeight - 3) < 0.2

// 空行结构保留（仍占一行行高，不叠加段距），重载不丢失
const blankLineHeight = await page.evaluate(() => {
  const el = document.querySelector('.kb-be-block[data-block-id="b4"]')
  const c = el.querySelector('.kb-be-content')
  return Math.round(el.getBoundingClientRect().height) === Math.round(parseFloat(getComputedStyle(c).lineHeight))
})
r.blankLinePreserved = blankLineHeight && m2.b4.text === ''
await page.waitForTimeout(1500)
await page.reload()
await page.waitForSelector('.kb-be-editor .kb-be-content')
await page.waitForTimeout(250)
const m3 = await metrics()
r.persisted = m3.blockCount === m1.blockCount && m3.b1.text === T1 && m3.b2.text === T2
r.errors = errors

const checks = Object.entries(r).filter(([k]) => k !== 'errors')
const ok = checks.every(([, v]) => v === true) && r.errors.length === 0
console.log(JSON.stringify(r, null, 2))
console.log(ok ? 'PASS e2e-newline-no-paragraph-spacing' : 'FAIL e2e-newline-no-paragraph-spacing')
await browser.close()
process.exit(ok ? 0 : 1)
