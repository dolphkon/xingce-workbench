// 知识库左侧文件树：工具栏/右键菜单、层级线、折叠持久化、节点选中、无行内操作图标
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(BASE + '#/knowledge')
await page.waitForSelector('.fw-new-folder', { timeout: 8000 })
const r = {}
r.toolButtons = await page.locator('.fw-side-tools > button').count()

// 1) 新建顶层文件夹
await page.locator('.fw-new-folder').click()
await page.waitForSelector('.modal-body input.input')
await page.locator('.modal-body input.input').fill('树测试目录')
await page.locator('.modal-footer .btn-primary').click()
await page.waitForSelector('.fw-folder-row[data-folder-id]', { timeout: 8000 })
const folderRow = page.locator('.fw-folder-row', { hasText: '树测试目录' }).first()
const folderId = await folderRow.getAttribute('data-folder-id')
r.folderCreated = Boolean(folderId)
r.folderSelected = await folderRow.evaluate((el) => el.classList.contains('active'))
// 选中态仅保留背景高亮，不再有蓝色左边线/蓝字
r.activeStyle = await folderRow.evaluate((el) => {
  const s = getComputedStyle(el)
  return { shadow: s.boxShadow, color: s.color }
})

// 1b) 文件夹右键菜单：保留管理项，去掉白板/副本/范围查找/收藏等无效入口
await folderRow.click({ button: 'right' })
await page.waitForSelector('.fw-tree-menu', { timeout: 4000 })
r.menuItems = await page.locator('.fw-tree-menu [data-menu-item]').evaluateAll((els) => els.map((el) => el.dataset.menuItem))
r.menuHasDatabase = await page.locator('.fw-tree-menu', { hasText: '数据库' }).count()
r.menuRemoved = await page.locator('.fw-tree-menu [data-menu-item]').evaluateAll((els) =>
  els.filter((el) => ['new-board', 'duplicate', 'find', 'favorite', 'reveal'].includes(el.dataset.menuItem || '')).map((el) => el.dataset.menuItem))
await page.keyboard.press('Escape')
await page.waitForTimeout(80)

// 2) 文件夹行内已无「新建文档 / 更多操作」，统一走右键菜单
r.folderRowOps = await folderRow.locator('.fw-row-ops button').count()
await folderRow.click({ button: 'right' })
await page.waitForSelector('.fw-tree-menu', { timeout: 4000 })
await page.locator('.fw-tree-menu [data-menu-item="new-note"]').click()
await page.waitForSelector('.kb-be-editor .kb-be-content', { timeout: 8000 })
await page.waitForTimeout(200)
r.docUrl = page.url()
r.docOpened = /[?&]doc=/.test(r.docUrl)
r.docUnderFolder = await page.locator('.fw-tree-branch > .fw-tree-children .fw-doc-row').count()
r.guideLine = await page.locator('.fw-tree-children').first().evaluate((el) => {
  const s = getComputedStyle(el, '::before')
  return { content: s.content, width: s.width, left: s.left }
})

// 3) 折叠文件夹：文档行消失；刷新后折叠状态保持
const caret = folderRow.locator('.fw-caret')
await caret.click()
await page.waitForTimeout(120)
r.collapsedDocCount = await page.locator('.fw-tree-branch > .fw-tree-children .fw-doc-row').count()
await page.reload()
await page.waitForSelector('.fw-folder-row[data-folder-id]', { timeout: 8000 })
const folderRow2 = page.locator('.fw-folder-row', { hasText: '树测试目录' }).first()
await page.waitForTimeout(150)
r.stillCollapsed = await folderRow2.locator('.fw-caret').evaluate((el) => !el.classList.contains('open'))

// 4) 展开后点击文档行打开内容并高亮当前项；文档右键仅保留复制路径/导出.md/删除
await folderRow2.locator('.fw-caret').click()
await page.waitForTimeout(150)
const docRow2 = page.locator('.fw-doc-row[data-doc-id]').first()
await docRow2.locator('.fw-doc-row-main').click()
await page.waitForTimeout(200)
r.docActive = await page.locator('.fw-doc-row.active[data-doc-id]').count()
r.docUrlAfterClick = page.url()
r.docRowOps = await page.locator('.fw-doc-row.active .fw-row-ops').count()
await docRow2.click({ button: 'right' })
await page.waitForSelector('.fw-tree-menu', { timeout: 4000 })
r.docMenu = await page.locator('.fw-tree-menu [data-menu-item]').evaluateAll((els) => els.map((el) => el.dataset.menuItem))
r.downloadLabel = await page.locator('.fw-tree-menu [data-menu-item="download"]').innerText()
await page.keyboard.press('Escape')

// 5) 未分类行内也无「新建文档」按钮
const uncategorizedRow = page.locator('.fw-root-row', { hasText: '未分类' }).first()
r.uncategorizedRowOps = await uncategorizedRow.locator('.fw-row-ops button').count()

// 6) 顶部工具栏：5 个按钮等大、折叠按钮醒目（主色底）、无在线题库入口
r.toolSizes = await page.locator('.fw-side-tools > button').evaluateAll((els) => els.map((el) => {
  const rect = el.getBoundingClientRect()
  return `${Math.round(rect.width)}x${Math.round(rect.height)}`
}))
r.toggleSize = await page.locator('.fw-side-toggle').evaluate((el) => {
  const rect = el.getBoundingClientRect()
  const s = getComputedStyle(el)
  return { size: `${Math.round(rect.width)}x${Math.round(rect.height)}`, bg: s.backgroundColor, color: s.color }
})
r.onlineLinks = await page.locator('.fw-sidebar a[href="/question-bank"]').count()

// 7) 顶部工具栏：排序切换、文档节点显隐、折叠全部
const sortBtn = page.locator('.fw-side-tools button[title*="排序"]')
const sortTitleBefore = await sortBtn.getAttribute('title')
await sortBtn.click()
r.sortToggled = sortTitleBefore !== await sortBtn.getAttribute('title')
await page.locator('.fw-side-tools button[title="隐藏文档节点"]').click()
await page.waitForTimeout(120)
r.docsHidden = await page.locator('.fw-doc-row').count() === 0
await page.locator('.fw-side-tools button[title="显示文档节点"]').click()
await page.waitForTimeout(120)
await page.locator('.fw-side-tools button[title="折叠全部文件夹"]').click()
await page.waitForTimeout(120)
r.collapseAllDocs = await page.locator('.fw-doc-row').count()

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const ok = errors.length === 0
  && r.folderCreated && r.folderSelected
  && r.activeStyle.shadow === 'none'
  && r.docOpened && r.docUnderFolder >= 1
  && r.guideLine.content !== 'none' && r.guideLine.width === '1px'
  && r.collapsedDocCount === 0 && r.stillCollapsed
  && r.docActive === 1 && /[?&]doc=/.test(r.docUrlAfterClick)
  && r.folderRowOps === 0 && r.docRowOps === 0 && r.uncategorizedRowOps === 0
  && r.toolButtons === 5 && r.menuHasDatabase === 0
  && r.menuRemoved.length === 0
  && ['new-note', 'new-folder', 'upload', 'move-folder', 'copy-path', 'copy-link', 'rename', 'delete']
    .every((item) => r.menuItems.includes(item))
  && r.docMenu.length === 3
  && ['copy-path', 'download', 'delete'].every((item) => r.docMenu.includes(item))
  && r.downloadLabel.trim() === '导出.md'
  && r.onlineLinks === 0
  && r.toolSizes.every((s) => s === '30x30')
  && r.toggleSize.size === '30x30' && r.toggleSize.color !== r.toggleSize.bg
  && r.sortToggled && r.docsHidden && r.collapseAllDocs === 0
console.log(ok ? '\nE2E PASS: 文件树工具栏/右键菜单/行内图标精简验证通过' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)
