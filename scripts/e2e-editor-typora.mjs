// 文档页仿 Typora 排版：标题居中、冗余信息清零、正文留白/行距/段落顶格（无首行缩进），且编辑与删除仍可用
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const DOC_ID = 'e2e-typora-doc'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await context.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

await page.addInitScript((id) => {
  if (sessionStorage.getItem('e2e-typora-seeded')) return
  sessionStorage.setItem('e2e-typora-seeded', '1')
  localStorage.setItem('xingce-kb-selected', id)
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id, title: '网站更新明细', content: '', category: '', tags: [], kind: 'page',
    createdAt: Date.now(), updatedAt: Date.now(),
    blocks: [
      { id: 'h', type: 'h2', html: '2026年12月1日更新', text: '2026年12月1日更新' },
      { id: 'p', type: 'text', html: '文档编辑功能右侧大纲显示效果按参考图复刻', text: '文档编辑功能右侧大纲显示效果按参考图复刻' },
      { id: 'p2', type: 'text', html: '段落之间使用间距区分，不再强制首行缩进', text: '段落之间使用间距区分，不再强制首行缩进' },
      { id: 'n', type: 'number', html: '清除格式、文字字号', text: '清除格式、文字字号' },
    ],
  }]))
}, DOC_ID)

await page.goto(`${BASE}#/knowledge?doc=${DOC_ID}`)
await page.waitForSelector('.fw-doc-title', { timeout: 10000 })
await page.waitForSelector('.kb-be-editor', { timeout: 10000 })

const r = {}

// 1) 标题居中且落在正文画布内，不再有顶部固定头栏
r.titleAlign = await page.locator('.fw-doc-title').evaluate((el) => getComputedStyle(el).textAlign)
r.titleInCanvas = await page.locator('.fw-doc-canvas .fw-doc-title').count()
r.centered = await page.evaluate(() => {
  const title = document.querySelector('.fw-doc-title').getBoundingClientRect()
  const canvas = document.querySelector('.fw-doc-canvas').getBoundingClientRect()
  return Math.abs((title.left + title.right) / 2 - (canvas.left + canvas.right) / 2) < 2
})
r.redundant = await page.locator('.fw-doc-header, .fw-breadcrumb, .fw-doc-meta, .fw-statusbar').count()
const bodyText = await page.locator('body').innerText()
r.noHints = !['输入「/」唤出块命令', '个内容块', '更新于'].some((text) => bodyText.includes(text))

// 2) Typora 风格正文：页边距、行距、段落顶格无首行缩进、段间距与标题上边距
r.styles = await page.evaluate(() => {
  const px = (value) => Math.round(parseFloat(value) * 10) / 10
  const editor = document.querySelector('.kb-be-editor')
  const content = document.querySelector('.kb-be-text .kb-be-content')
  const heading = document.querySelector('.kb-be-h2')
  const scroll = document.querySelector('.fw-doc-scroll')
  const blocks = document.querySelectorAll('.kb-be-block')
  const textPair = document.querySelector('.kb-be-text + .kb-be-text')
  return {
    editorFont: px(getComputedStyle(editor).fontSize),
    lineHeight: px(getComputedStyle(content).lineHeight),
    textIndent: px(getComputedStyle(content).textIndent),
    textGap: textPair ? px(getComputedStyle(textPair).marginTop) : -1,
    blockGap: px(getComputedStyle(blocks[1]).marginTop),
    headingGap: px(getComputedStyle(heading).marginTop),
    scrollPadTop: px(getComputedStyle(scroll).paddingTop),
    editorPadLeft: px(getComputedStyle(editor).paddingLeft),
  }
})

// 3) 编辑能力保持：正文输入与标题改名均自动保存
const paragraph = page.locator('.kb-be-text .kb-be-content').first()
await paragraph.click()
await page.keyboard.press('End')
await page.keyboard.type('；右键菜单保留删除')
await page.locator('.fw-doc-title').fill('网站更新明细（已改）')
await page.waitForTimeout(1200)
await page.reload()
await page.waitForSelector('.kb-be-editor', { timeout: 10000 })
r.titlePersisted = await page.locator('.fw-doc-title').inputValue()
r.textPersisted = (await page.locator('.kb-be-text .kb-be-content').first().innerText()).includes('右键菜单保留删除')
r.listPersisted = await page.locator('.kb-be-number').count()

// 4) 删除入口未被移除：标题行悬停出现，点击弹出确认框后可取消
await page.locator('.fw-doc-title-wrap').hover()
await page.waitForTimeout(200)
r.deleteVisible = await page.locator('.fw-doc-actions button[title="删除文档"]').evaluate((el) => getComputedStyle(el.parentElement).opacity)
await page.locator('.fw-doc-actions button[title="删除文档"]').click()
r.confirmVisible = await page.locator('.modal, .confirm-dialog, [role="dialog"]').count()
const cancel = page.locator('button', { hasText: '取消' }).first()
if (await cancel.count()) await cancel.click()
r.errors = errors

const ok = r.titleAlign === 'center' && r.titleInCanvas === 1 && r.centered
  && r.redundant === 0 && r.noHints
  && r.styles.editorFont >= 15 && r.styles.lineHeight / r.styles.editorFont >= 1.7
  && r.styles.textIndent === 0 && r.styles.textGap === 0 && r.styles.blockGap === 0 && r.styles.headingGap >= 16
  && r.styles.scrollPadTop >= 40 && r.styles.editorPadLeft >= 2
  && r.titlePersisted === '网站更新明细（已改）' && r.textPersisted && r.listPersisted === 1
  && Number(r.deleteVisible) > 0 && r.confirmVisible > 0 && r.errors.length === 0

console.log(JSON.stringify(r, null, 2))
console.log(ok ? 'PASS e2e-editor-typora' : 'FAIL e2e-editor-typora')
await browser.close()
process.exit(ok ? 0 : 1)
