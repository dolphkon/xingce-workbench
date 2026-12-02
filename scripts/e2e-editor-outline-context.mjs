// 文档大纲层级树（加粗/折叠/···菜单）+ 右键复制粘贴走浏览器默认 + 斜杠有序列表移除
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  permissions: ['clipboard-read', 'clipboard-write'],
})
const page = await context.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

await page.addInitScript(() => {
  if (sessionStorage.getItem('e2e-outline-context-seeded')) return
  sessionStorage.setItem('e2e-outline-context-seeded', '1')
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id: 'e2e-outline-context-doc', title: '大纲与右键菜单测试', content: '', category: '', tags: [],
    kind: 'page', createdAt: Date.now(), updatedAt: Date.now(),
    blocks: [
      { id: 'h1a', type: 'h1', html: '专题一 《求是》文章', text: '专题一 《求是》文章' },
      { id: 'h2a1', type: 'h2', html: '一、《加强普惠性、基础性》', text: '一、《加强普惠性、基础性》' },
      { id: 'h2a2', type: 'h2', html: '二、《以更高标准、更实举措》', text: '二、《以更高标准、更实举措》' },
      { id: 'h1b', type: 'h1', html: '专题二 重要会议', text: '专题二 重要会议' },
      { id: 'h2b1', type: 'h2', html: '一、庆祝中华人民共和国成立', text: '一、庆祝中华人民共和国成立' },
      { id: 'h2b2', type: 'h2', html: '二、纪念中国工农红军长征', text: '二、纪念中国工农红军长征' },
      { id: 'body', type: 'text', html: '右键选中这段文字测试', text: '右键选中这段文字测试' },
    ],
  }]))
  localStorage.setItem('xingce-kb-selected', 'e2e-outline-context-doc')
})
await page.goto(BASE + '#/knowledge?doc=e2e-outline-context-doc')
await page.waitForSelector('.fw-outline-item', { timeout: 10000 })

const r = {}
const rows = () => page.locator('.fw-outline-item').count()
const caret = () => page.locator('.fw-outline-caret:not(.placeholder)').first()

// 1) 层级树：父级加粗、子级常规，只有父级有折叠三角
r.outlineRows = await rows()
r.parentWeights = await page.locator('.fw-outline-item.level-1').evaluateAll((els) => els.map((el) => getComputedStyle(el).fontWeight))
r.childWeights = await page.locator('.fw-outline-item.level-2').evaluateAll((els) => els.map((el) => getComputedStyle(el).fontWeight))
r.carets = await page.locator('.fw-outline-caret:not(.placeholder)').count()
r.activeHighlight = await page.locator('.fw-outline-item.active').count()

// 2) 三角折叠 / 展开
await caret().click()
await page.waitForTimeout(120)
r.rowsAfterCollapse = await rows()
await caret().click()
await page.waitForTimeout(120)
r.rowsAfterExpand = await rows()

// 3) 右上角 ··· 菜单：全部折叠 / 全部展开 / 复制大纲
await page.locator('.fw-outline-more').click()
await page.waitForTimeout(100)
r.moreMenu = await page.locator('.fw-outline-more-menu button').allInnerTexts()
await page.locator('.fw-outline-more-menu button', { hasText: '全部折叠' }).click()
await page.waitForTimeout(120)
r.rowsAfterCollapseAll = await rows()
await page.locator('.fw-outline-more').click()
await page.locator('.fw-outline-more-menu button', { hasText: '全部展开' }).click()
await page.waitForTimeout(120)
r.rowsAfterExpandAll = await rows()

// 4) 斜杠工具列表含「有序列表」，且筛选可直接命中
const body = page.locator('.kb-be-content').last()
await body.click()
// 该块可能残留上一段内容，斜杠只在行首触发，先清空确保光标在块首
await body.evaluate((el) => { el.innerHTML = ''; el.dispatchEvent(new Event('input', { bubbles: true })) })
await page.waitForTimeout(100)
await body.click()
await page.keyboard.type('/')
await page.waitForTimeout(120)
r.slashNames = await page.locator('.kb-be-slash-item .kb-be-slash-name').allInnerTexts()
r.hasOrderedList = r.slashNames.includes('有序列表')
await page.keyboard.press('Escape')
// 斜杠只在行首触发，这里必须先把上一轮的「/」彻底清掉，否则后续内容会带着残留
await body.evaluate((el) => { el.innerHTML = ''; el.dispatchEvent(new Event('input', { bubbles: true })) })
await page.waitForTimeout(100)
await body.click()
await page.keyboard.type('右键选中这段文字测试')
await page.waitForTimeout(120)

// 5) 右键复制粘贴走浏览器默认：不拦截 contextmenu、无自定义菜单，Ctrl/Cmd+C/V/Del 生效
const selectSome = async () => {
  // 先单击折叠旧选区，避免从已选文字上拖动触发浏览器拖放而非重新选择
  await body.click()
  const box = await body.boundingBox()
  // 正文段落顶格（无首行缩进）；起点按实际 textIndent 计算，顶格时从文字开头起选
  const indent = await body.evaluate((el) => parseFloat(getComputedStyle(el).textIndent) || 0)
  await page.mouse.move(box.x + indent + 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + indent + 120, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(80)
  return page.evaluate(() => window.getSelection()?.toString() ?? '')
}
await page.evaluate(() => {
  window.__ctxPrevented = null
  document.addEventListener('contextmenu', (event) => { window.__ctxPrevented = event.defaultPrevented }, false)
})
const rightClick = async () => {
  const box = await body.boundingBox()
  await page.mouse.click(box.x + 60, box.y + box.height / 2, { button: 'right' })
  await page.waitForTimeout(80)
}
const selected = await selectSome()
r.selected = selected
await rightClick()
r.customMenuCount = await page.locator('.kb-be-context-menu').count()
r.contextPrevented = await page.evaluate(() => window.__ctxPrevented)
// 浏览器默认复制：右键后用快捷键，剪贴板应拿到选中文字
await page.keyboard.press('ControlOrMeta+C')
await page.waitForTimeout(120)
r.clipboard = await page.evaluate(() => navigator.clipboard.readText())

// 浏览器默认删除：选中后按 Delete
await selectSome()
await page.keyboard.press('Delete')
await page.waitForTimeout(150)
r.afterDelete = await body.innerText()

// 浏览器默认粘贴：恢复完整文字 -> 写入剪贴板 -> 选中 -> Ctrl/Cmd+V 替换选中文字
await body.click()
await page.keyboard.press('ControlOrMeta+A')
await page.keyboard.press('Backspace')
await page.keyboard.type('右键选中这段文字测试')
await page.waitForTimeout(120)
await page.evaluate(() => navigator.clipboard.writeText('粘贴内容'))
const beforePaste = await body.innerText()
await selectSome()
await page.keyboard.press('ControlOrMeta+V')
// DocWorkspace 自动保存为 800ms 防抖，等落盘后再重载校验
await page.waitForTimeout(1100)
r.beforePaste = beforePaste
r.afterPaste = await body.innerText()
r.htmlClean = !/kb-be-context-menu/.test(await body.innerHTML())

// 6) 重载后内容保留
await page.reload()
await page.waitForSelector('.kb-be-content', { timeout: 10000 })
r.afterReload = await page.locator('.kb-be-content').last().innerText()

const ok = errors.length === 0
  && r.outlineRows === 6 && r.parentWeights.every((w) => Number(w) >= 600)
  && r.childWeights.every((w) => Number(w) <= 400) && r.carets === 2 && r.activeHighlight === 1
  && r.rowsAfterCollapse === 4 && r.rowsAfterExpand === 6
  && r.moreMenu.length === 3 && r.rowsAfterCollapseAll === 2 && r.rowsAfterExpandAll === 6
  && r.hasOrderedList && r.customMenuCount === 0 && r.contextPrevented === false
  && r.clipboard === selected && r.afterDelete.length < selected.length && r.afterPaste.includes('粘贴内容')
  && r.htmlClean && r.afterReload === r.afterPaste
console.log(JSON.stringify({ r, errors }, null, 2))
console.log(ok ? '\nE2E PASS' : '\nE2E FAIL')
await browser.close()
process.exit(ok ? 0 : 1)
