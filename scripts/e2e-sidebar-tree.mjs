// 知识库左侧文件树：Obsidian 风格工具栏/右键菜单、层级线、折叠持久化、节点选中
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

// 1b) Obsidian 风格右键菜单：分组项齐全，且不出现数据库相关项
await folderRow.click({ button: 'right' })
await page.waitForSelector('.fw-tree-menu', { timeout: 4000 })
r.menuItems = await page.locator('.fw-tree-menu [data-menu-item]').evaluateAll((els) => els.map((el) => el.dataset.menuItem))
r.menuHasDatabase = await page.locator('.fw-tree-menu', { hasText: '数据库' }).count()
await page.keyboard.press('Escape')
await page.waitForTimeout(80)

// 收藏 / 在文件夹中查找：菜单项要真正生效
await folderRow.click({ button: 'right' })
await page.locator('.fw-tree-menu [data-menu-item="favorite"]').click()
await page.waitForTimeout(100)
r.favoriteStar = await folderRow.locator('.fw-fav-star').count()
await folderRow.click({ button: 'right' })
await page.locator('.fw-tree-menu [data-menu-item="find"]').click()
await page.waitForTimeout(100)
r.scopeVisible = await page.locator('.fw-search-scope').count()
await page.locator('.fw-search-scope button').click()

// 2) 在文件夹里新建文档，验证文档行出现在展开的层级里
await folderRow.locator('.fw-row-ops button[title*="新建文档"]').click({ force: true })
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

// 4) 展开后点击文档行打开内容并高亮当前项
await folderRow2.locator('.fw-caret').click()
await page.waitForTimeout(150)
const docRow2 = page.locator('.fw-doc-row[data-doc-id]').first()
await docRow2.locator('.fw-doc-row-main').click()
await page.waitForTimeout(200)
r.docActive = await page.locator('.fw-doc-row.active[data-doc-id]').count()
r.docUrlAfterClick = page.url()

// 5) 悬停行应出现操作按钮
const uncategorizedRow = page.locator('.fw-root-row', { hasText: '未分类' }).first()
await uncategorizedRow.hover()
await page.waitForTimeout(250)
r.hoverOps = await uncategorizedRow.locator('.fw-row-ops').evaluate((el) => getComputedStyle(el).opacity)

// 6) 顶部工具栏：排序切换、文档节点显隐、折叠全部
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
  && r.docOpened && r.docUnderFolder >= 1
  && r.guideLine.content !== 'none' && r.guideLine.width === '1px'
  && r.collapsedDocCount === 0 && r.stillCollapsed
  && r.docActive === 1 && /[?&]doc=/.test(r.docUrlAfterClick)
  && r.hoverOps === '1'
  && r.toolButtons === 5 && r.menuHasDatabase === 0
  && ['new-note', 'new-folder', 'new-board', 'duplicate', 'find', 'favorite', 'copy-path', 'copy-link', 'rename', 'delete']
    .every((item) => r.menuItems.includes(item))
  && r.favoriteStar === 1 && r.scopeVisible === 1
  && r.sortToggled && r.docsHidden && r.collapseAllDocs === 0
console.log(ok ? '\nE2E PASS: Obsidian 风格文件树验证通过' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)
