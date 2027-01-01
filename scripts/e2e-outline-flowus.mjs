// FlowUs 大纲视觉复刻：排版 / 缩进 / 单行省略 / 三角在选中胶囊外 / 浅灰选中底 / 交互不回归
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const DOC = 'e2e-outline-flowus'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

await page.addInitScript(({ id }) => {
  if (sessionStorage.getItem('e2e-outline-flowus-seeded')) return
  sessionStorage.setItem('e2e-outline-flowus-seeded', '1')
  const now = Date.now()
  const blocks = [
    { id: 'h1a', type: 'h1', html: '专题一 《求是》文章', text: '专题一 《求是》文章' },
    { id: 'h2a1', type: 'h2', html: '一、《求是》领导人文章《携…', text: '一、《求是》领导人文章《携…' },
    { id: 'h1b', type: 'h1', html: '专题二 重要会议讲话', text: '专题二 重要会议讲话' },
    { id: 'h2b1', type: 'h2', html: '一、领导人在广东中山考察', text: '一、领导人在广东中山考察' },
    { id: 'h2b2', type: 'h2', html: '二、领导人对进一步做好黄河…', text: '二、领导人对进一步做好黄河…' },
    { id: 'h2b3', type: 'h2', html: '三、领导人对党内法规工作作…', text: '三、领导人对党内法规工作作…' },
    { id: 'h2b4', type: 'h2', html: '四、全国老龄工作会议', text: '四、全国老龄工作会议' },
    { id: 'h2b5', type: 'h2', html: '五、亚大经合组织第三十三次…', text: '五、亚大经合组织第三十三次…' },
    { id: 'h1c', type: 'h1', html: '专题三 重要文件', text: '专题三 重要文件' },
    { id: 'h2c1', type: 'h2', html: '一、《“一老一小”服务体系建…', text: '一、《“一老一小”服务体系建…' },
    { id: 'h1d', type: 'h1', html: '专题四 其他', text: '专题四 其他' },
    { id: 'h2d1', type: 'h2', html: '一、神舟二十四号', text: '一、神舟二十四号' },
    { id: 'h1e', type: 'h1', html: 'PDF下载', text: 'PDF下载' },
  ]
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id, title: 'FlowUs 大纲视觉', content: '', category: '', tags: [],
    kind: 'page', createdAt: now, updatedAt: now, blocks,
  }]))
  localStorage.setItem('xingce-kb-selected', id)
}, { id: DOC })

await page.goto(`${BASE}#/knowledge?doc=${DOC}`)
await page.waitForSelector('.fw-doc-outline .fw-outline-item', { timeout: 10000 })
await page.waitForTimeout(250)

const r = {}
r.metrics = await page.evaluate(() => {
  const panel = document.querySelector('.fw-doc-outline')
  const active = document.querySelector('.fw-outline-item.active')
  const activeText = active?.querySelector('.fw-outline-text')
  const activeCaret = active?.querySelector('.fw-outline-caret')
  const child = document.querySelector('.fw-outline-item.level-2')
  const childText = child?.querySelector('.fw-outline-text')
  const cs = (el, pseudo) => el ? getComputedStyle(el, pseudo || null) : null
  const box = (el) => el ? el.getBoundingClientRect() : null
  return {
    panelWidth: Math.round(box(panel).width),
    fontSize: cs(panel).fontSize,
    rowHeight: Math.round(box(active).height),
    activeBg: cs(activeText).backgroundColor,
    activeRadius: cs(activeText).borderRadius,
    caretOutsidePill: cs(activeCaret) ? box(activeCaret).right <= box(activeText).left + 0.5 : true,
    caretWidth: cs(activeCaret)?.width,
    caretArrowWidth: activeCaret ? parseFloat(cs(activeCaret, '::before').borderLeftWidth)
      + parseFloat(cs(activeCaret, '::before').borderRightWidth) : 0,
    caretArrowHeight: activeCaret ? parseFloat(cs(activeCaret, '::before').borderTopWidth) : 0,
    caretArrowColor: activeCaret ? cs(activeCaret, '::before').borderTopColor : '',
    panelPadLeft: cs(panel).paddingLeft,
    caretGapFromPanel: activeCaret ? Math.round(box(activeCaret).left - box(panel).left) : 0,
    childIndent: Math.round(box(childText).left - box(activeText).left),
    whiteSpace: cs(childText).whiteSpace,
    textOverflow: cs(childText).textOverflow,
    singleLine: childText.scrollHeight <= parseFloat(cs(childText).lineHeight)
      + parseFloat(cs(childText).paddingTop) + parseFloat(cs(childText).paddingBottom) + 1,
    parentWeight: cs(document.querySelector('.fw-outline-item.level-1')).fontWeight,
    childWeight: cs(child).fontWeight,
    childColor: cs(childText).color,
    count: document.querySelectorAll('.fw-outline-item').length,
  }
})

// 点击第 2 个父级标题：选中胶囊跟随切换，无蓝色左边线
await page.locator('.fw-outline-item.level-1').nth(1).click()
await page.waitForTimeout(180)
r.activeAfterClick = await page.evaluate(() => {
  const active = document.querySelector('.fw-outline-item.active')
  return {
    text: active?.querySelector('.fw-outline-text')?.textContent,
    bg: getComputedStyle(active?.querySelector('.fw-outline-text')).backgroundColor,
    borderLeft: getComputedStyle(active).borderLeftWidth,
  }
})
// 折叠 / 展开与 ··· 菜单保留
await page.locator('.fw-outline-caret:not(.placeholder)').nth(1).click()
await page.waitForTimeout(120)
r.rowsAfterFold = await page.locator('.fw-outline-item').count()
r.foldIcon = await page.evaluate(() => {
  const c = document.querySelector('.fw-outline-caret.collapsed')
  return c ? { transform: getComputedStyle(c, '::before').transform, arrowWidth: parseFloat(getComputedStyle(c, '::before').borderLeftWidth) + parseFloat(getComputedStyle(c, '::before').borderRightWidth) } : null
})
await page.locator('.fw-outline-caret:not(.placeholder)').nth(1).click()
await page.waitForTimeout(120)
r.rowsAfterUnfold = await page.locator('.fw-outline-item').count()
await page.locator('.fw-outline-more').click()
r.moreMenu = await page.locator('.fw-outline-more-menu button').allInnerTexts()

if (process.env.OUTLINE_SHOT) {
  await page.locator('.fw-doc-outline').screenshot({ path: process.env.OUTLINE_SHOT })
}

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const ok = errors.length === 0
  && r.metrics.panelWidth === 244 && r.metrics.fontSize === '13px'
  && r.metrics.rowHeight === 28 && r.metrics.activeBg === 'rgb(240, 240, 240)'
  && r.metrics.activeRadius === '5px' && r.metrics.caretOutsidePill
  && r.metrics.caretWidth === '12px' && r.metrics.childIndent === 12
  && r.metrics.caretArrowWidth === 6 && r.metrics.caretArrowHeight === 4
  && r.metrics.caretArrowColor === 'rgb(145, 145, 142)'
  && r.metrics.panelPadLeft === '6px' && r.metrics.caretGapFromPanel <= 8
  && r.metrics.whiteSpace === 'nowrap' && r.metrics.textOverflow === 'ellipsis' && r.metrics.singleLine
  && r.metrics.parentWeight === '600' && r.metrics.childWeight === '400'
  && r.metrics.count === 13
  && r.activeAfterClick?.text === '专题二 重要会议讲话' && r.activeAfterClick.borderLeft === '0px'
  && r.rowsAfterFold === 8 && r.rowsAfterUnfold === 13
  && r.foldIcon?.arrowWidth === 6 && r.foldIcon?.transform !== 'none'
  && r.moreMenu.join('/') === '全部展开/全部折叠/复制大纲'
console.log(ok ? '\nE2E PASS: FlowUs 大纲排版/缩进/选中胶囊复刻通过' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)
