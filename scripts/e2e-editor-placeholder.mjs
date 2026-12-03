// 知识库块编辑器：空块只显示光标一行 + 空块回车支持留空行
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

const placeholder = (locator) => locator.evaluate((el) => getComputedStyle(el, '::before').content)

await page.goto(BASE)
await page.goto(BASE + '#/knowledge')
await page.waitForSelector('.fw-new-doc', { timeout: 8000 })
await page.locator('.fw-new-doc').click()
await page.waitForSelector('.kb-be-editor .kb-be-content', { timeout: 8000 })

const r = {}
const blocks = page.locator('.kb-be-editor .kb-be-block')
r.initialBlocks = await blocks.count()
await page.locator('.kb-be-content').first().click()
await page.keyboard.type('第一行内容')
await page.keyboard.press('Enter')
await page.waitForTimeout(150)
r.afterEnterBlocks = await blocks.count()
const second = blocks.nth(1).locator('.kb-be-content')
r.focusedPlaceholder = await placeholder(second)

// 在空文本块上连续回车：每按一次留一个空行，块数累加；所有空块无占位提示
// 逐次等待焦点转移（focusBlock 走 rAF），模拟真实打字节奏
for (let i = 0; i < 4; i += 1) {
  await page.keyboard.press('Enter')
  await page.waitForTimeout(80)
}
await page.waitForTimeout(150)
r.afterEmptyEnters = await blocks.count()
r.lastFocused = await blocks.last().locator('.kb-be-content').evaluate((el) => document.activeElement === el)
r.emptyPlaceholders = await page.locator('.kb-be-content:empty').evaluateAll((els) =>
  els.map((el) => getComputedStyle(el, '::before').content))

// 空文本行只保留光标：红框标记的手柄 / + / × 一律不渲染
const lastBlock = blocks.last()
await lastBlock.locator('.kb-be-content').hover()
await page.waitForTimeout(150)
r.blockOpsIdle = await page.locator('.kb-be-gutter, .kb-be-handle, .kb-be-add, .kb-be-delete').count()
r.emptyLineClass = await lastBlock.evaluate((el) => el.classList.contains('kb-be-empty-line'))

// 空块输入 / 仍能唤出工具列表，且继续输入不丢字、不打断光标
await lastBlock.locator('.kb-be-content').click()
await page.keyboard.type('/')
await page.waitForTimeout(150)
r.slashMenuOnEmpty = await page.locator('.kb-be-slash').count()
r.blockOpsWithSlash = await page.locator('.kb-be-gutter, .kb-be-handle, .kb-be-add, .kb-be-delete').count()
await page.keyboard.type('标题')
await page.waitForTimeout(150)
r.slashMenuFiltered = await page.locator('.kb-be-slash').count()
r.slashFilterNames = await page.locator('.kb-be-slash-item .kb-be-slash-name').allInnerTexts()
r.textWithSlash = await lastBlock.locator('.kb-be-content').innerText()
await page.keyboard.press('Escape')
await page.waitForTimeout(100)
r.textAfterSlashEscape = await lastBlock.locator('.kb-be-content').innerText()

// 无悬浮控件后，排序/删除改由不占用打字键位的快捷键保留
await page.locator('.kb-be-content').first().click()
await page.keyboard.press('ControlOrMeta+Alt+ArrowDown')
await page.waitForTimeout(150)
r.orderAfterMove = await page.locator('.kb-be-content').allInnerTexts()
r.movedDown = r.orderAfterMove[1] === '第一行内容'
await page.keyboard.press('ControlOrMeta+Shift+Backspace')
await page.waitForTimeout(150)
r.blocksAfterDelete = await blocks.count()

// 文档引用块场景：点击正文下方空白应聚焦末尾空块并直接输入
const tail = blocks.last().locator('.kb-be-content')
await tail.click()
// 直接清空块内容（Ctrl+A 在空块里会残留上一轮的 /标，斜杠就落到行中不再触发菜单）
await tail.evaluate((el) => { el.innerHTML = ''; el.dispatchEvent(new Event('input', { bubbles: true })) })
await page.waitForTimeout(120)
await tail.click()
await page.keyboard.type('/插入文档')
await page.waitForTimeout(200)
await page.locator('.kb-be-slash-item', { hasText: '插入文档' }).click()
await page.waitForTimeout(200)
// 「插入文档」现在打开统一附件弹窗；本用例验证空白点击，先关掉弹窗（空块会还原为文本块）
if (await page.locator('.kb-be-attach-modal').count()) {
  await page.keyboard.press('Escape')
  await page.waitForTimeout(150)
}
const editorBox = await page.locator('.kb-be-editor').boundingBox()
const blankX = editorBox.x + editorBox.width / 2
const blankY = editorBox.y + editorBox.height + 120
await page.mouse.click(blankX, blankY)
await page.keyboard.type('空白点击可输入')
await page.waitForTimeout(200)
r.blankClickText = await page.locator('.kb-be-editor').innerText()
r.blankClickActive = await page.evaluate(() => Boolean(document.activeElement?.classList.contains('kb-be-content')))
// 末尾已有正文时，再点空白应补一个新块而不是把字写进上一块
const beforeAppend = await blocks.count()
await page.mouse.click(blankX, blankY)
await page.keyboard.type('再点空白续写')
await page.waitForTimeout(200)
r.blankAppendBlocks = await blocks.count()
r.blankAppendText = await page.locator('.kb-be-editor').innerText()

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const noHints = r.emptyPlaceholders.every((c) => c === '""' || c === 'none' || c === 'normal' || c === '')
const ok = errors.length === 0
  && r.initialBlocks === 1
  && r.afterEnterBlocks === 2
  && noHints
  && r.afterEmptyEnters === 6
  && r.lastFocused === true
  && r.blockOpsIdle === 0 && r.blockOpsWithSlash === 0
  && r.emptyLineClass === true
  && r.slashMenuOnEmpty === 1 && r.slashMenuFiltered === 1
  && r.textWithSlash === '/标题' && r.textAfterSlashEscape === '/标题'
  && ['一级标题', '二级标题', '三级标题', '四级标题'].every((name) => r.slashFilterNames.includes(name))
  && r.movedDown === true && r.blocksAfterDelete === 5
  && r.blankClickText.includes('空白点击可输入') && r.blankClickActive === true
  && r.blankAppendBlocks === beforeAppend + 1 && r.blankAppendText.includes('再点空白续写')
console.log(ok ? '\nE2E PASS' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)
