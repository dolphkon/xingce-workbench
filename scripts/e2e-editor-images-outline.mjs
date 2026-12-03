// 知识库块编辑器：标题层级 + 图片删除/拖拽缩放/大图 + 文档大纲 + 超链接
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
// 悬浮块控件已移除：新增块走 Enter，排序/删除走快捷键
const appendTextBlock = async () => {
  const last = page.locator('.kb-be-content, .kb-be-caption').last()
  await last.click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(120)
}
r.blockControls = await page.locator('.kb-be-gutter, .kb-be-handle, .kb-be-add, .kb-be-delete').count()
// 文档信息功能已移除：入口与面板都不应再渲染
r.noDocInfo = await page.locator('[title="文档信息"], .fw-info-panel').count() === 0

// 1) 空块斜杠必须含「正文 + 一至四级标题」
const firstBlock = page.locator('.kb-be-content').first()
await firstBlock.click()
// 斜杠只在行首触发：先清空首块（可能有模板残留）
await firstBlock.evaluate((el) => { el.innerHTML = ''; el.dispatchEvent(new Event('input', { bubbles: true })) })
await page.waitForTimeout(100)
await firstBlock.click()
await page.keyboard.type('/')
await page.waitForTimeout(150)
r.slashNames = await page.locator('.kb-be-slash-item .kb-be-slash-name').allInnerTexts()
await page.keyboard.press('Escape')
await page.waitForTimeout(100)
await firstBlock.evaluate((el) => { el.innerHTML = ''; el.dispatchEvent(new Event('input', { bubbles: true })) })
await page.waitForTimeout(100)

// 2) 斜杠菜单插入四级标题，右侧大纲同步生成
await firstBlock.click()
await page.keyboard.type('/四级标题')
await page.waitForTimeout(150)
await page.locator('.kb-be-slash-item', { hasText: '四级标题' }).click()
await page.waitForTimeout(150)
await page.keyboard.type('四级标题测试')
await page.waitForTimeout(200)
r.h4Count = await page.locator('.kb-be-content-h4').count()
r.h4InOutline = (await page.locator('.fw-outline-item').allInnerTexts()).includes('四级标题测试')

// 3) 斜杠菜单插入图片块，填 URL 显示图片；删除按钮 + 拖拽手柄可见，文件名说明不出现
await appendTextBlock()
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
r.imageTools = await page.locator('.kb-be-image-tools button, .kb-be-image-grip').count()
r.imageCaption = await page.locator('.kb-be-caption').first().innerText()
// 删除图标默认隐藏：整图悬停仍隐藏，仅右上角区域悬停才显示
r.imageDeleteOpacity = await page.locator('.kb-be-image-tools').first().evaluate((el) => getComputedStyle(el).opacity)
await page.locator('.kb-be-image-stage img').first().hover()
await page.waitForTimeout(180)
r.imageDeleteOnImageHover = await page.locator('.kb-be-image-tools').first().evaluate((el) => getComputedStyle(el).opacity)
await page.locator('.kb-be-image-tools button').first().hover()
await page.waitForTimeout(180)
r.imageDeleteOnHover = await page.locator('.kb-be-image-tools').first().evaluate((el) => getComputedStyle(el).opacity)
const imageBox = await page.locator('.kb-be-image-stage img').first().boundingBox()
const imageDelBox = await page.locator('.kb-be-image-tools button').first().boundingBox()
r.imageDeleteAtTopRight = imageDelBox.x > imageBox.x + imageBox.width / 2 && imageDelBox.y < imageBox.y + 40

// 图片块拖拽缩放：右下角手柄拖动后宽度百分比增大，保存重载仍保持
const stage = page.locator('.kb-be-image-stage').first()
r.widthBefore = await stage.evaluate((el) => parseFloat(el.style.width) || 100)
const gripBox = await page.locator('.kb-be-image-grip').first().boundingBox()
await page.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2)
await page.mouse.down()
await page.mouse.move(gripBox.x + gripBox.width / 2 + 140, gripBox.y + gripBox.height / 2, { steps: 8 })
await page.mouse.up()
await page.waitForTimeout(200)
r.widthAfter = await stage.evaluate((el) => parseFloat(el.style.width) || 100)

// 4) 图片说明区输入 / 仍可唤起斜杠菜单（文件名不再自动写入说明）
const caption = page.locator('.kb-be-caption').first()
await caption.click()
// 斜杠只在行首触发：先确保说明区为空
await caption.evaluate((el) => { el.innerHTML = ''; el.dispatchEvent(new Event('input', { bubbles: true })) })
await page.waitForTimeout(100)
await caption.click()
await page.keyboard.type('/')
await page.waitForTimeout(200)
r.captionSlashMenu = await page.locator('.kb-be-slash').count()
await page.keyboard.press('Escape')

// 5) 正文内嵌图片：缩略图 + 点击大图 + 悬浮删除 / 拖拽手柄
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
r.inlineImgTools = await page.locator('.kb-inline-img-bar button, .kb-inline-img-grip').count()
r.inlineDeleteOpacity = await page.locator('.kb-inline-img-bar').first().evaluate((el) => getComputedStyle(el).opacity)
await page.locator('.kb-inline-img img').first().hover()
await page.waitForTimeout(180)
r.inlineDeleteOnImageHover = await page.locator('.kb-inline-img-bar').first().evaluate((el) => getComputedStyle(el).opacity)
await page.locator('.kb-inline-img-bar button').first().hover()
await page.waitForTimeout(180)
r.inlineDeleteOnHover = await page.locator('.kb-inline-img-bar').first().evaluate((el) => getComputedStyle(el).opacity)
const inlineImgBox = await page.locator('.kb-inline-img img').first().boundingBox()
const inlineDelBox = await page.locator('.kb-inline-img-bar button').first().boundingBox()
r.inlineDeleteAtTopRight = inlineDelBox.x > inlineImgBox.x + inlineImgBox.width / 2 && inlineDelBox.y < inlineImgBox.y + 40
r.inlineThumbHeight = await page.locator('.kb-inline-img img').first().evaluate((el) => el.getBoundingClientRect().height)
await page.locator('.kb-inline-img img').first().click()
await page.waitForTimeout(150)
r.lightboxOnClick = await page.locator('.be-lightbox').count()
await page.locator('.be-lightbox button[title="关闭（Esc）"]').click()
await page.waitForTimeout(100)

// 内嵌图片拖拽缩放 + 删除：控件不写回保存的 HTML
const inlineGrip = await page.locator('.kb-inline-img-grip').first().boundingBox()
await page.mouse.move(inlineGrip.x + inlineGrip.width / 2, inlineGrip.y + inlineGrip.height / 2)
await page.mouse.down()
await page.mouse.move(inlineGrip.x + inlineGrip.width / 2 + 80, inlineGrip.y + inlineGrip.height / 2, { steps: 6 })
await page.mouse.up()
await page.waitForTimeout(150)
r.inlineWidthAfter = await page.locator('.kb-inline-img').first().evaluate((el) => Number(el.dataset.w))
await page.locator('.kb-inline-img-bar button').first().click({ force: true })
await page.waitForTimeout(150)
r.inlineAfterDelete = await page.locator('.kb-inline-img').count()
r.htmlClean = !/kb-inline-img-bar|kb-inline-img-grip|kb-be-image-grip/.test(await page.locator('.kb-be-content').first().innerHTML())

// 6) markdown 快捷输入标题 → 右侧大纲生成、点击跳转高亮
await appendTextBlock()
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
await appendTextBlock()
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
await page.locator('.kb-be-popover input').nth(1).fill('显示文字')
await page.locator('.kb-be-popover button', { hasText: '插入' }).click()
await page.waitForTimeout(150)
r.linkHtml = await linkBlock.innerHTML()
r.linkOk = /<a[^>]+href="https:\/\/example\.com"/.test(r.linkHtml)
  && /target="_blank"/.test(r.linkHtml) && /rel="noreferrer"/.test(r.linkHtml)
  && />显示文字<\/a>/.test(r.linkHtml)

// 8) 斜杠插入超链接：必须内联在当前光标行，不新建块、不换行
const beforeSlashCount = await page.locator('.kb-be-block').count()
await appendTextBlock()
await page.waitForTimeout(120)
const slashLinkBlock = blocks.last().locator('.kb-be-content')
await slashLinkBlock.click()
// 文字后斜杠弹出 text 场景工具列表
await page.keyboard.type('前置/')
await page.waitForTimeout(180)
r.midLineSlashMenu = await page.locator('.kb-be-slash').count()
r.midLineSlashNames = await page.locator('.kb-be-slash-item .kb-be-slash-name').allInnerTexts()
await page.keyboard.type('超链接')
await page.waitForTimeout(120)
await page.keyboard.press('Escape')
// 清空后改成行首 /超链接：URL 与显示文字都填好后，插入结果是「哈哈」链接 + 光标后文字
await slashLinkBlock.evaluate((el) => { el.innerHTML = ''; el.dispatchEvent(new Event('input', { bubbles: true })) })
await page.waitForTimeout(100)
await slashLinkBlock.click()
await page.keyboard.type('/超链接')
await page.waitForTimeout(180)
r.headSlashNames = await page.locator('.kb-be-slash-item .kb-be-slash-name').allInnerTexts()
await page.locator('.kb-be-slash-item', { hasText: '超链接' }).click()
await page.waitForTimeout(150)
r.slashPopover = await page.locator('.kb-be-popover input').count()
await page.locator('.kb-be-popover input').first().fill('https://example.org/path')
await page.locator('.kb-be-popover input').nth(1).fill('哈哈')
await page.locator('.kb-be-popover input').first().press('Enter')
await page.waitForTimeout(200)
r.slashLinkHtml = await slashLinkBlock.innerHTML()
r.slashLinkOk = /^<a[^>]+href="https:\/\/example\.org\/path"[^>]*>哈哈<\/a>/.test(r.slashLinkHtml)
  && !/<br|<\/p>/.test(r.slashLinkHtml)
r.slashNoExtraBlock = (await page.locator('.kb-be-block').count()) === beforeSlashCount + 1

// 9) 统一颜色入口：一个按钮打开双分区色板 + 两个自定义拾色器，文字色/背景色均写入块 HTML
await appendTextBlock()
await page.waitForTimeout(120)
const colorBlock = blocks.last().locator('.kb-be-content')
await colorBlock.click()
await page.keyboard.type('颜色测试')
await page.waitForTimeout(100)
const colorBox = await colorBlock.boundingBox()
await page.mouse.move(colorBox.x + 2, colorBox.y + colorBox.height / 2)
await page.mouse.down()
await page.mouse.move(colorBox.x + 70, colorBox.y + colorBox.height / 2, { steps: 6 })
await page.mouse.up()
await page.waitForTimeout(150)
r.colorButtons = await page.locator('.kb-be-toolbar button[title="颜色"]').count()
await page.locator('.kb-be-toolbar button[title="颜色"]').click()
await page.waitForTimeout(100)
r.colorPanelVisible = await page.locator('.kb-be-color-panel').count()
r.colorSwatches = await page.locator('.kb-be-color-panel .kb-be-color-swatch').count()
r.colorPickers = await page.locator('.kb-be-color-panel input[type="color"]').count()
await page.locator('.kb-be-color-panel .kb-be-color-swatch').nth(5).click()
await page.waitForTimeout(150)
r.colorHtml = await colorBlock.innerHTML()
r.colorApplied = /color:/i.test(r.colorHtml) || /<font[^>]+color=/i.test(r.colorHtml)
await page.locator('.kb-be-color-panel .kb-be-bg-swatch').nth(5).click()
await page.waitForTimeout(150)
r.bgHtml = await colorBlock.innerHTML()
r.bgApplied = /background-color:/i.test(r.bgHtml) || /<font[^>]+bgcolor=/i.test(r.bgHtml)
await page.locator('.kb-be-color-panel input[type="color"]').first().fill('#123456')
await page.waitForTimeout(150)
r.customHtml = await colorBlock.innerHTML()
r.customApplied = /#123456/i.test(r.customHtml) || /rgb\(18,\s*52,\s*86\)/i.test(r.customHtml)

// 10) 保存后重载：图片块缩放比例持久化，渲染层控件不进入正文 HTML
await page.keyboard.press('ControlOrMeta+S')
await page.waitForTimeout(600)
await page.reload()
await page.waitForSelector('.kb-be-image-stage', { timeout: 10000 })
r.widthAfterReload = await page.locator('.kb-be-image-stage').first().evaluate((el) => parseFloat(el.style.width) || 100)
r.htmlCleanAfterReload = !/kb-inline-img-bar|kb-inline-img-grip|kb-be-image-grip/.test(await page.locator('.kb-be-content').first().innerHTML())

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const ok = errors.length === 0 && r.noDocInfo && r.blockControls === 0
  && ['正文', '一级标题', '二级标题', '三级标题', '四级标题'].every((name) => r.slashNames.includes(name))
  && r.h4Count === 1 && r.h4InOutline
  && r.linkOk && r.midLineSlashMenu === 1 && r.midLineSlashNames.includes('超链接')
  && !r.midLineSlashNames.includes('待办') && r.headSlashNames.includes('超链接')
  && r.slashLinkOk && r.slashNoExtraBlock && r.slashPopover === 2
  && r.colorButtons === 1 && r.colorPanelVisible === 1 && r.colorSwatches === 30
  && r.colorPickers === 2 && r.colorApplied && r.bgApplied && r.customApplied
  && r.imageBlockCount >= 1 && r.imageTools === 2 && r.imageCaption.trim() === ''
  && r.imageDeleteOpacity === '0' && r.imageDeleteOnImageHover === '0' && r.imageDeleteOnHover === '1' && r.imageDeleteAtTopRight === true
  && r.widthAfter > r.widthBefore && r.widthAfterReload === r.widthAfter
  && r.captionSlashMenu === 1
  && r.inlineImgCount === 1 && r.inlineImgTools === 2
  && r.inlineDeleteOpacity === '0' && r.inlineDeleteOnImageHover === '0' && r.inlineDeleteOnHover === '1' && r.inlineDeleteAtTopRight === true
  && r.inlineThumbHeight <= 220 && r.lightboxOnClick === 1
  && r.inlineWidthAfter > 100 && r.inlineAfterDelete === 0 && r.htmlClean && r.htmlCleanAfterReload
  && r.outlineVisible === 1
  && r.outlineItems.includes('测试章节标题')
  && r.outlineActive === 1
console.log(ok ? '\nE2E PASS: 斜杠标题层级 + 图片干净展示/大图 + 大纲 + 超链接验证通过' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)
