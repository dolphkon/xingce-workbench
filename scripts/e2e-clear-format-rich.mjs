// 富文本清除格式 + 全选/复制/右键/粘贴健壮性：
// 1) 富文本粘贴常见的 div/p/带 class span 样式一次清除，统一回落知识库默认字体字号
// 2) 不留空壳、不产生 \n\n 异常换行、文字完整保留
// 3) 链接/@提及/公式语义节点保留
// 4) Ctrl/Cmd+A 全选跨块复制内容准确（块间恰好一个换行）
// 5) 右键走浏览器默认（不 preventDefault）
// 6) 多行纯文本粘贴拆块 + 重载持久化
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const DOC = 'e2e-clear-format-rich'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

await page.addInitScript(({ id }) => {
  if (sessionStorage.getItem('e2e-clear-format-rich-seeded')) return
  sessionStorage.setItem('e2e-clear-format-rich-seeded', '1')
  const now = Date.now()
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id, title: '富文本清除格式 E2E', content: '', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now,
    blocks: [
      { id: 'rich', type: 'text', html: '<div style="font-size:24px;font-family:楷体;color:#e06c75">大字楷体</div><p style="font-size:22px">段落大字</p><span class="kb-be-mention" data-doc-id="x" style="font-size:28px">@提及</span><b style="font-size:26px">粗体大字</b><span class="kb-be-formula" style="font-size:30px">x²</span>普通', text: '大字楷体段落大字@提及粗体大字x²普通' },
      { id: 'second', type: 'h2', align: 'center', html: '第二段文字', text: '第二段文字' },
      { id: 'third', type: 'text', html: '第三段文字', text: '第三段文字' },
    ],
  }]))
  localStorage.setItem('xingce-kb-selected', id)
}, { id: DOC })

await page.goto(`${BASE}#/knowledge?doc=${DOC}`)
await page.waitForSelector('.kb-be-editor')
const r = {}
const content = (id) => page.locator(`.kb-be-block[data-block-id="${id}"] .kb-be-content`)
const clear = async () => {
  await page.locator('.kb-be-toolbar button[title="清除格式"]').click()
  await page.waitForTimeout(220)
}

// 1) 富文本样式清除：全块选中 → 清除格式
await content('rich').click()
await page.keyboard.press('ControlOrMeta+A')
await page.waitForTimeout(180)
await clear()
r.rich = await content('rich').evaluate((node) => {
  const cs = getComputedStyle(node)
  const mention = node.querySelector('.kb-be-mention')
  const formula = node.querySelector('.kb-be-formula')
  const semanticSizes = [mention, formula].filter(Boolean).map((n) => getComputedStyle(n).fontSize)
  return {
    html: node.innerHTML,
    text: node.innerText,
    rootFontSize: cs.fontSize,
    rootFontFamily: cs.fontFamily,
    semanticSizes,
    // 正文与语义节点字号必须一致
    uniformSize: semanticSizes.length > 0 && semanticSizes.every((size) => size === cs.fontSize),
    // 所有残留行内 style 属性
    inlineStyles: Array.from(node.querySelectorAll('*')).map((n) => n.getAttribute('style')).filter(Boolean),
    leftoverLayout: /<(div|p|section|h[1-6]|font)\b/i.test(node.innerHTML),
    leftoverFormat: /<(b|i|u|strong|em)\b|style=|font-size|color:/i.test(node.innerHTML.replace(/<span class="kb-be-mention[^>]*>@提及<\/span>/, '').replace(/<span class="kb-be-formula[^>]*>x²<\/span>/, '')),
    mentionKept: Boolean(mention) && !mention.getAttribute('style'),
    formulaKept: Boolean(formula) && !formula.getAttribute('style'),
    doubleNewline: /\n\s*\n/.test(node.innerText),
  }
})
r.richOk = r.rich.text === '大字楷体段落大字@提及粗体大字x²普通'
  && !r.rich.leftoverLayout && !r.rich.leftoverFormat
  && r.rich.inlineStyles.length === 0
  && r.rich.mentionKept && r.rich.formulaKept && r.rich.uniformSize && !r.rich.doubleNewline

// 1b) 标题+居中对齐的块在清除后应还原正文、左对齐，字号/行距与正文一致
await content('second').click()
await page.keyboard.press('ControlOrMeta+A')
await page.waitForTimeout(150)
await clear()
r.typography = await page.evaluate(() => {
  const blocks = Array.from(document.querySelectorAll('.kb-be-editor .kb-be-block'))
  const pick = (id) => blocks.find((b) => b.dataset.blockId === id)
  const second = pick('second')
  const rich = pick('rich')
  const cs = (b) => getComputedStyle(b.querySelector('.kb-be-content'))
  return {
    secondType: second?.className,
    secondAlign: cs(second).textAlign,
    richAlign: cs(rich).textAlign,
    secondSize: cs(second).fontSize,
    richSize: cs(rich).fontSize,
    secondLineHeight: cs(second).lineHeight,
    richLineHeight: cs(rich).lineHeight,
    secondText: second?.querySelector('.kb-be-content')?.innerText,
  }
})
r.typographyOk = /kb-be-text\b/.test(r.typography.secondType)
  && r.typography.secondAlign === r.typography.richAlign
  && r.typography.secondSize === r.typography.richSize
  && r.typography.secondLineHeight === r.typography.richLineHeight
  && r.typography.secondText === '第二段文字'

// 2) Ctrl/Cmd+A 全选跨块复制：内容应含三段文字，块间恰好一个换行
await content('third').click()
await page.keyboard.press('ControlOrMeta+A')
await page.waitForTimeout(180)
r.crossHighlight = await page.evaluate(() => CSS.highlights?.get('kb-cross-selection')?.size ?? 0)
await page.keyboard.press('ControlOrMeta+C')
await page.waitForTimeout(180)
r.clipboard = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''))
r.clipOk = r.clipboard.includes('大字楷体段落大字@提及粗体大字x²普通')
  && r.clipboard.includes('第二段文字') && r.clipboard.includes('第三段文字')
  && !/\n\s*\n/.test(r.clipboard)

// 3) 右键走浏览器默认：不 preventDefault，无自定义菜单
await content('second').click()
r.context = await content('second').evaluate((el) => {
  const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
  el.dispatchEvent(ev)
  return { defaultPrevented: ev.defaultPrevented, customMenu: document.querySelectorAll('.kb-be-context-menu').length }
})
r.contextOk = r.context.defaultPrevented === false && r.context.customMenu === 0

// 4) 多行纯文本粘贴拆块 + 清除格式后重载持久化
await content('third').click()
await page.keyboard.press('End')
await page.keyboard.press('Enter')
await page.waitForTimeout(150)
await page.evaluate(() => navigator.clipboard.writeText('粘贴第一行\n粘贴第二行'))
await page.keyboard.press('ControlOrMeta+V')
await page.waitForTimeout(250)
const texts = async () => page.locator('.kb-be-editor .kb-be-content').allInnerTexts()
r.afterPaste = await texts()
r.pasteOk = r.afterPaste.includes('粘贴第一行') && r.afterPaste.includes('粘贴第二行')

await page.keyboard.press('ControlOrMeta+S')
await page.waitForTimeout(500)
await page.reload()
await page.waitForSelector('.kb-be-editor')
await page.waitForTimeout(200)
r.persisted = await content('rich').evaluate((node) => ({ html: node.innerHTML, text: node.innerText }))
r.persistOk = !/<(div|p|font|b|i|u|strong|em)\b|style=|font-size|color:/i.test(r.persisted.html)
  && r.persisted.text === '大字楷体段落大字@提及粗体大字x²普通'

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const ok = errors.length === 0 && r.richOk && r.typographyOk && r.crossHighlight > 0 && r.clipOk && r.contextOk && r.pasteOk && r.persistOk
console.log(ok ? '\nE2E PASS: 富文本清除格式统一默认字体字号 + 全选复制/右键/粘贴健壮' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)
