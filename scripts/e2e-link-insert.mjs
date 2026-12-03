// 超链接插入回归：跨块选区 / Cmd+A 全选 / 已有链接改地址 / 部分替换链接文字
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const B = '.kb-be-editor [contenteditable]'
const DOC = 'e2e-link-insert'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const r = {}
const errors = []

async function fresh() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await ctx.addInitScript(({ id }) => {
    const now = Date.now()
    localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
      id, title: '链接插入 E2E', content: '', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now,
      blocks: [
        { id: 'b1', type: 'text', html: '第一段 ALPHA BRAVO', text: '第一段 ALPHA BRAVO' },
        { id: 'b2', type: 'text', html: '第二段 CHARLIE DELTA', text: '第二段 CHARLIE DELTA' },
        { id: 'b3', type: 'text', html: '前缀 <a href="https://old.com" target="_blank" rel="noreferrer">旧链接</a> 后缀', text: '前缀 旧链接 后缀' },
        { id: 'b4', type: 'text', html: 'CCC 普通', text: 'CCC 普通' },
      ],
    }]))
    localStorage.setItem('xingce-kb-selected', id)
  }, { id: DOC })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(`${BASE}#/knowledge?doc=${DOC}`)
  await page.waitForSelector(B, { timeout: 10000 })
  await page.waitForTimeout(250)
  return { page, ctx }
}
const read = (page) => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((el) => el.innerHTML), B)
const point = (page, index, atEnd) => page.evaluate(({ sel, index, atEnd }) => {
  const el = document.querySelectorAll(sel)[index]
  const walker = document.createTreeWalker(el, 4)
  let node = walker.nextNode()
  while (node && !node.textContent.trim()) node = walker.nextNode()
  const len = node.textContent.length
  const range = document.createRange()
  range.setStart(node, atEnd ? len - 1 : 0)
  range.setEnd(node, atEnd ? len : 1)
  const rect = range.getBoundingClientRect()
  return { x: Math.round(atEnd ? rect.right - 1 : rect.left + 1), y: Math.round(rect.top + rect.height / 2) }
}, { sel: B, index, atEnd })
const drag = async (page, from, to) => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 14 })
  await page.mouse.up()
  await page.waitForTimeout(200)
}
const insertLink = async (page, href, label) => {
  await page.keyboard.press('Meta+k')
  await page.waitForTimeout(180)
  const n = await page.locator('.kb-be-popover input').count()
  if (!n) return false
  await page.locator('.kb-be-popover input').first().fill(href)
  if (label && n > 1) await page.locator('.kb-be-popover input').nth(1).fill(label)
  await page.locator('.kb-be-popover input').first().press('Enter')
  await page.waitForTimeout(260)
  return true
}
const linked = (html, href, text) => html.includes(`href="${href}"`) && html.includes(`>${text}</a>`)
const noEmptyAnchor = (html) => !/<a[^>]*><\/a>/.test(html)

// 1) 跨块拖选：两段文字都变成链接，不能只插到末尾块
{
  const { page, ctx } = await fresh()
  await drag(page, await point(page, 0, false), await point(page, 1, true))
  r.crossOpened = await insertLink(page, 'https://test.com/cross')
  r.crossBlocks = (await read(page)).slice(0, 2)
  r.crossOk = linked(r.crossBlocks[0], 'https://test.com/cross', '第一段 ALPHA BRAVO')
    && linked(r.crossBlocks[1], 'https://test.com/cross', '第二段 CHARLIE DELTA')
    && r.crossBlocks.every(noEmptyAnchor)
  await ctx.close()
}

// 2) Cmd+A 全选：所有块都变成链接
{
  const { page, ctx } = await fresh()
  await page.locator(B).first().click()
  await page.keyboard.press('Meta+a')
  await page.waitForTimeout(220)
  r.allOpened = await insertLink(page, 'https://test.com/all')
  r.allBlocks = await read(page)
  r.allOk = r.allBlocks.length === 4
    && r.allBlocks.every((html) => html.includes('href="https://test.com/all"') && noEmptyAnchor(html))
  await ctx.close()
}

// 3) 光标落在已有链接内部 → 整个链接被替换，不留空壳
{
  const { page, ctx } = await fresh()
  const anchor = page.locator(`${B} a`).first()
  const box = await anchor.boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(150)
  r.existingOpened = await insertLink(page, 'https://test.com/new', '新文字')
  r.existingBlock = (await read(page))[2]
  r.existingOk = r.existingBlock === '前缀 <a href="https://test.com/new" target="_blank" rel="noreferrer">新文字</a> 后缀'
    && (await page.locator(`${B} a`).count()) === 1
  await ctx.close()
}

// 4) 部分选中链接文字 → 原文字保留，旧链接不留空壳
{
  const { page, ctx } = await fresh()
  const anchor = page.locator(`${B} a`).first()
  const box = await anchor.boundingBox()
  await page.mouse.move(box.x + 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(150)
  r.partialOpened = await insertLink(page, 'https://test.com/partial')
  r.partialBlock = (await read(page))[2]
  r.partialOk = r.partialBlock === '前缀 <a href="https://test.com/partial" target="_blank" rel="noreferrer">旧链接</a> 后缀'
    && (await page.locator(`${B} a`).count()) === 1
  await ctx.close()
}

// 5) 点「插入」按钮（非 Enter）：选中文字 + 弹层按钮提交
{
  const { page, ctx } = await fresh()
  await page.locator(B).first().click()
  await page.keyboard.press('Home')
  await page.keyboard.down('Shift'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.up('Shift')
  await page.keyboard.press('Meta+k')
  await page.waitForTimeout(150)
  r.buttonOpened = await page.locator('.kb-be-popover input').count() > 0
  if (r.buttonOpened) {
    await page.locator('.kb-be-popover input').first().fill('https://button.com')
    await page.locator('.kb-be-popover button.btn-primary').click()
    await page.waitForTimeout(250)
  }
  r.buttonBlock = (await read(page))[0]
  r.buttonOk = linked(r.buttonBlock, 'https://button.com', '第一')
    && (await page.locator('.kb-be-popover').count()) === 0
  await ctx.close()
}

// 6) React state 与输入框 DOM 不同步（WebView 里 onChange 滞后）：直接改 input.value 后点按钮仍应插入
{
  const { page, ctx } = await fresh()
  await page.locator(B).first().click()
  await page.keyboard.press('Home')
  await page.keyboard.down('Shift'); await page.keyboard.press('ArrowRight'); await page.keyboard.up('Shift')
  await page.keyboard.press('Meta+k')
  await page.waitForTimeout(150)
  r.domOpened = await page.locator('.kb-be-popover input').count() > 0
  if (r.domOpened) {
    // 绕过 React onChange，模拟 state 仍是空串但 DOM 有值的场景
    await page.locator('.kb-be-popover input').first().evaluate((el) => { el.value = 'https://dom-fallback.com' })
    await page.locator('.kb-be-popover button.btn-primary').click()
    await page.waitForTimeout(250)
  }
  r.domBlock = (await read(page))[0]
  r.domOk = linked(r.domBlock, 'https://dom-fallback.com', '第')
  await ctx.close()
}

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const ok = errors.length === 0
  && r.crossOpened && r.crossOk && r.allOpened && r.allOk
  && r.existingOpened && r.existingOk && r.partialOpened && r.partialOk
  && r.buttonOpened && r.buttonOk && r.domOpened && r.domOk
console.log(ok ? '\nE2E PASS: 超链接跨块/全选/已有链接替换/按钮提交/DOM 兜底全部生效，无空壳残留' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)
