// 知识库块编辑器：斜杠标题层级 + 图片干净展示/大图 + 文档大纲 + 超链接
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const tinySvg = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#4a90e2"/></svg>',
)

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(BASE + '#/knowledge')
await page.waitForSelector('.fw-new-doc', { timeout: 8000 })
await page.locator('.fw-new-doc').click()
await page.waitForSelector('.kb-be-editor .kb-be-content', { timeout: 8000 })

const r = {}
const blocks = page.locator('.kb-be-editor .kb-be-block')

// 1) 空块斜杠必须含「正文 + 一至四级标题」
await page.locator('.kb-be-content').first().click()
await page.keyboard.type('/')
await page.waitForTimeout(120)
r.slashNames = await page.locator('.kb-be-slash-item .kb-be-slash-name').allInnerTexts()
await page.keyboard.press('Escape')
await page.keyboard.press('ControlOrMeta+A')
await page.keyboard.press('Backspace')

// 2) 斜杠菜单插入四级标题，右侧大纲同步生成
await page.locator('.kb-be-content').first().click()
await page.keyboard.type('/四级标题')
await page.waitForTimeout(150)
await page.locator('.kb-be-slash-item', { hasText: '四级标题' }).click()
await page.waitForTimeout(150)
await page.keyboard.type('四级标题测试')
await page.waitForTimeout(200)
r.h4Count = await page.locator('.kb-be-content-h4').count()
r.h4InOutline = (await page.locator('.fw-outline-item').allInnerTexts()).includes('四级标题测试')

// 3) 斜杠菜单插入图片块，填 URL 显示图片；工具条/文件名说明都不出现
await page.locator('.kb-be-add').last().click({ force: true })
await page.waitForTimeout(120)
await page.locator('.kb-be-content').last().click()
await page.keyboard.type('/插入图片')
await page.waitForTimeout(150)
await page.locator('.kb-be-slash-item', { hasText: '插入图片' }).click()
await page.waitForTimeout(200)
await page.locator('.kb-be-image input.kb-be-input').fill(tinySvg)
await page.keyboard.press('Enter')
await page.waitForTimeout(250)
r.imageBlockCount = await page.locator('.kb-be-image').count()
r.imageTools = await page.locator('.kb-be-image-tools, .kb-be-image-resize').count()
r.imageCaption = await page.locator('.kb-be-caption').first().innerText()

// 4) 图片说明区输入 / 仍可唤起斜杠菜单（文件名不再自动写入说明）
const caption = page.locator('.kb-be-caption').first()
await caption.click()
await page.keyboard.type('/')
await page.waitForTimeout(200)
r.captionSlashMenu = await page.locator('.kb-be-slash').count()
await page.keyboard.press('Escape')

// 5) 正文内嵌图片：缩略图 + 点击大图；悬浮工具条与拖拽手柄不再渲染
await page.evaluate((url) => {
  const all = document.querySelectorAll('.kb-be-editor .kb-be-block')
  const el = all[all.length - 1]?.querySelector('.kb-be-content')
  if (el) {
    el.innerHTML = `<img src="${url}" alt="内嵌测试图">`
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
}, tinySvg)
await page.waitForTimeout(300)
r.inlineImgCount = await page.locator('.kb-inline-img').count()
r.inlineImgTools = await page.locator('.kb-inline-img-bar, .kb-inline-img-grip').count()
r.inlineThumbHeight = await page.locator('.kb-inline-img img').first().evaluate((el) => el.getBoundingClientRect().height)
await page.locator('.kb-inline-img img').first().click()
await page.waitForTimeout(150)
r.lightboxOnClick = await page.locator('.be-lightbox').count()
await page.locator('.be-lightbox button[title="关闭（Esc）"]').click()
await page.waitForTimeout(100)

// 6) markdown 快捷输入标题 → 右侧大纲生成、点击跳转高亮
await page.locator('.kb-be-add').last().click({ force: true })
await page.waitForTimeout(150)
await blocks.last().locator('.kb-be-content').click()
await page.keyboard.type('# 测试章节标题')
await page.waitForTimeout(250)
r.outlineVisible = await page.locator('.fw-doc-outline').count()
r.outlineItems = await page.locator('.fw-outline-item').allInnerTexts()
await page.locator('.fw-outline-item').first().click()
await page.waitForTimeout(200)
r.outlineActive = await page.locator('.fw-outline-item.active').count()

// 7) 选中文字插入超链接：弹层回车路径要生成带 target/rel 的 a 标签
await page.locator('.kb-be-add').last().click({ force: true })
await page.waitForTimeout(120)
const linkBlock = blocks.last().locator('.kb-be-content')
await linkBlock.click()
await page.keyboard.type('链接文字测试')
await page.waitForTimeout(100)
const linkBox = await linkBlock.boundingBox()
await page.mouse.move(linkBox.x + 2, linkBox.y + linkBox.height / 2)
await page.mouse.down()
await page.mouse.move(linkBox.x + 80, linkBox.y + linkBox.height / 2, { steps: 8 })
await page.mouse.up()
await page.waitForTimeout(150)
await page.locator('.kb-be-toolbar button[title^="超链接"]').click()
await page.locator('.kb-be-popover input').first().fill('example.com')
await page.locator('.kb-be-popover input').first().press('Enter')
await page.waitForTimeout(150)
r.linkHtml = await linkBlock.innerHTML()
r.linkOk = /<a[^>]+href="https:\/\/example\.com"/.test(r.linkHtml)
  && /target="_blank"/.test(r.linkHtml) && /rel="noreferrer"/.test(r.linkHtml)

// 8) 斜杠插入超链接块：填地址后点「插入链接」生成链接（此前无按钮、只靠回车看似失效）
await page.locator('.kb-be-add').last().click({ force: true })
await page.waitForTimeout(120)
await page.locator('.kb-be-content').last().click()
await page.keyboard.type('/超链接')
await page.waitForTimeout(150)
await page.locator('.kb-be-slash-item', { hasText: '超链接' }).click()
await page.waitForTimeout(150)
await page.locator('.kb-be-media-empty [data-field="label"]').last().fill('哈哈')
await page.locator('.kb-be-media-empty [data-field="href"]').last().fill('https://example.org/path')
await page.locator('.kb-be-file-btn', { hasText: '插入链接' }).last().click()
await page.waitForTimeout(200)
r.slashLinkHtml = await page.locator('.kb-be-link a').last().evaluate((el) => el.outerHTML).catch(() => '')
r.slashLinkOk = /href="https:\/\/example\.org\/path"/.test(r.slashLinkHtml) && />哈哈<\//.test(r.slashLinkHtml)

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const ok = errors.length === 0
  && ['正文', '一级标题', '二级标题', '三级标题', '四级标题'].every((name) => r.slashNames.includes(name))
  && r.h4Count === 1 && r.h4InOutline
  && r.linkOk && r.slashLinkOk
  && r.imageBlockCount >= 1 && r.imageTools === 0 && r.imageCaption.trim() === ''
  && r.captionSlashMenu === 1
  && r.inlineImgCount === 1 && r.inlineImgTools === 0
  && r.inlineThumbHeight <= 220 && r.lightboxOnClick === 1
  && r.outlineVisible === 1
  && r.outlineItems.includes('测试章节标题')
  && r.outlineActive === 1
console.log(ok ? '\nE2E PASS: 斜杠标题层级 + 图片干净展示/大图 + 大纲 + 超链接验证通过' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)
