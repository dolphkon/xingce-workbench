// 富文本编辑器回归：清除格式 / 图片显示与删除控件 / 文档引用与代码块删除
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const tinySvg = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#4a90e2"/></svg>',
)
const DOC = 'e2e-format-delete-doc'
const MD_DOC = 'e2e-format-delete-md'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

await page.addInitScript(({ id, mdId, svg }) => {
  if (sessionStorage.getItem('e2e-format-delete-seeded')) return
  sessionStorage.setItem('e2e-format-delete-seeded', '1')
  const now = Date.now()
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([
    {
      id, title: '格式与删除 E2E', content: '', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now,
      blocks: [
        { id: 'fmt', type: 'text', html: '<b>加粗</b><span style="color:#e06c75">红色</span>普通', text: '加粗红色普通' },
        { id: 'broken-image', type: 'image', html: '', text: '', src: 'missing.png' },
        { id: 'good-image', type: 'image', html: '', text: '', src: svg },
        { id: 'broken-inline', type: 'text', html: '<img src="missing.png" alt="图片">', text: '图片' },
        { id: 'good-inline', type: 'text', html: `<img src="${svg}" alt="内嵌图">`, text: '内嵌图' },
        { id: 'docref-button', type: 'docref', html: '', text: '', docId: 'ref-target' },
        { id: 'docref-key', type: 'docref', html: '', text: '', docId: 'ref-target' },
        { id: 'code-button', type: 'code', html: '', text: 'console.log(1)', language: 'javascript' },
        { id: 'code-key', type: 'code', html: '', text: 'const a = 1', language: 'javascript' },
        { id: 'code-empty', type: 'code', html: '', text: '', language: 'javascript' },
      ],
    },
    { id: 'ref-target', title: '测试文档', content: '', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now, blocks: [] },
    // 没有 blocks 时按旧 Markdown 文档加载：相对图片路径不应被改成 #
    { id: mdId, title: 'Markdown 图片', content: '![图片](assets/pic.png)\n', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now },
  ]))
  localStorage.setItem('xingce-kb-selected', id)
}, { id: DOC, mdId: MD_DOC, svg: tinySvg })

await page.goto(`${BASE}#/knowledge?doc=${DOC}`)
await page.waitForSelector('.kb-be-editor')
const r = {}
const block = (id) => page.locator(`.kb-be-block[data-block-id="${id}"]`)

// 1) 清除格式：一次点击同时去掉 b / span style，文字原样保留
const fmt = block('fmt').locator('.kb-be-content')
await fmt.click()
await page.keyboard.press('ControlOrMeta+A')
await page.waitForTimeout(160)
r.beforeClear = await fmt.innerHTML()
await page.locator('.kb-be-toolbar button[title="清除格式"]').click()
await page.waitForTimeout(180)
r.afterClear = await fmt.innerHTML()
r.clearOk = /<b|<span[^>]+style=|color:/i.test(r.afterClear) === false && (await fmt.innerText()) === '加粗红色普通'

// 2) 图片：有效图显示 + 控件可用；破图不显示删除控件，改为重试面板
r.goodImageLoaded = await block('good-image').locator('img').evaluate((img) => img.complete && img.naturalWidth > 0)
r.goodImageTools = await block('good-image').locator('.kb-be-image-tools button').count()
r.brokenImage = {
  tools: await block('broken-image').locator('.kb-be-image-tools button').count(),
  imgs: await block('broken-image').locator('img').count(),
  retry: await block('broken-image').locator('.kb-be-image-error').count(),
}
r.brokenInlineTools = await block('broken-inline').locator('.kb-inline-img-bar button').count()
r.goodInlineTools = await block('good-inline').locator('.kb-inline-img-bar button').count()

// 3) 文档引用 / 代码块：内嵌删除按钮 + 键盘删除（焦点在 select/textarea 上时也能删）
await block('docref-button').locator('button[title="删除文档引用"]').click()
await page.waitForTimeout(150)
r.docrefButtonDeleted = await block('docref-button').count() === 0
await block('docref-key').evaluate((el) => el.focus())
await page.keyboard.press('Backspace')
await page.waitForTimeout(150)
r.docrefKeyDeleted = await block('docref-key').count() === 0
await block('code-button').locator('button[title="删除代码块"]').click()
await page.waitForTimeout(150)
r.codeButtonDeleted = await block('code-button').count() === 0
await block('code-key').evaluate((el) => el.focus())
await page.keyboard.press('Delete')
await page.waitForTimeout(150)
r.codeKeyDeleted = await block('code-key').count() === 0
await block('code-empty').locator('textarea').focus()
await page.keyboard.press('Backspace')
await page.waitForTimeout(150)
r.codeEmptyDeleted = await block('code-empty').count() === 0

// 4) 图片：点击控件 / 选中后按删除键都能移除
await block('good-image').locator('.kb-be-image-tools button').click()
await page.waitForTimeout(150)
r.imageButtonDeleted = await block('good-image').count() === 0
await page.evaluate(() => {
  const wrap = document.querySelector('.kb-inline-img:not(.kb-inline-img-broken)')
  wrap?.focus()
})
await page.keyboard.press('Delete')
await page.waitForTimeout(150)
r.inlineKeyDeleted = await page.locator('.kb-inline-img:not(.kb-inline-img-broken)').count() === 0

// 5) 插入本地图片 / 粘贴图片：稳定显示且保存后可恢复
const last = page.locator('.kb-be-content, .kb-be-caption').last()
await last.click()
await page.keyboard.press('End')
await page.keyboard.press('Enter')
await page.waitForTimeout(120)
await page.locator('.kb-be-content').last().click()
await page.keyboard.type('/插入图片')
await page.waitForTimeout(150)
await page.locator('.kb-be-slash-item', { hasText: '插入图片' }).click()
await page.waitForTimeout(150)
await page.locator('.kb-be-media-empty input[type="file"]').last().setInputFiles({
  name: 'tiny.svg', mimeType: 'image/svg+xml',
  buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40"><rect width="60" height="40" fill="green"/></svg>'),
})
await page.waitForTimeout(250)
r.insertedImageVisible = await page.locator('.kb-be-image-stage img').evaluateAll((imgs) => imgs.some((img) => img.complete && img.naturalWidth > 0))
await page.locator('.kb-be-content').last().click()
await page.evaluate(() => {
  const dt = new DataTransfer()
  dt.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="red"/></svg>'], 'paste.svg', { type: 'image/svg+xml' }))
  document.activeElement.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }))
})
await page.waitForTimeout(250)
r.pastedImageDataUrl = await page.locator('.kb-inline-img img').evaluateAll((imgs) => imgs.some((img) => img.src.startsWith('data:image/') && img.naturalWidth > 0))

// 6) Markdown 相对图片路径：保留原地址，不再变成 # 破图
await page.goto(`${BASE}#/knowledge?doc=${MD_DOC}`)
await page.reload()
// 测试环境没有 assets/pic.png 实体文件，这里只验证相对路径没有被 safeUrl 改成 '#'
await page.waitForSelector('.kb-be-image input.kb-be-input', { timeout: 8000 })
r.relativeImageSrc = await page.locator('.kb-be-image input.kb-be-input').first().inputValue()

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()

const ok = errors.length === 0
  && r.clearOk
  && r.goodImageLoaded && r.goodImageTools === 1
  && r.brokenImage.tools === 0 && r.brokenImage.imgs === 0 && r.brokenImage.retry === 1
  && r.brokenInlineTools === 0 && r.goodInlineTools === 1
  && r.docrefButtonDeleted && r.docrefKeyDeleted
  && r.codeButtonDeleted && r.codeKeyDeleted && r.codeEmptyDeleted
  && r.imageButtonDeleted && r.inlineKeyDeleted
  && r.insertedImageVisible && r.pastedImageDataUrl
  && r.relativeImageSrc === 'assets/pic.png'
console.log(ok ? '\nE2E PASS' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)
