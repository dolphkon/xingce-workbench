// 跨段富文本剪贴板回归：复制/剪切/粘贴完整保留段落样式、字体样式、行距、缩进、列表/编号与块级属性；
// 右键菜单（仅标准 text/plain + text/html 通道）与 Ctrl+C/X/V 行为一致，单段与外部粘贴不受影响。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const DOC = 'e2e-cross-format-clipboard'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

const SEED = [
  { id: 'h2', type: 'h2', html: '<b>二级标题</b><span style="color:#e03131;font-size:18px;line-height:2">红字大字</span>', text: '二级标题红字大字', align: 'center' },
  { id: 'bul', type: 'bullet', html: '<i>二级缩进</i><span style="font-weight:700">加粗</span>', text: '二级缩进加粗', indent: 1 },
  { id: 'num', type: 'number', html: '<u>自定义编号</u>', text: '自定义编号', numberLabel: '7、' },
  { id: 'quo', type: 'quote', html: '<span style="color:#e03131">引用红字正文</span>', text: '引用红字正文', quoteTitle: '引用来源' },
  { id: 'tod', type: 'todo', html: '已勾选待办', text: '已勾选待办', checked: true },
  { id: 'emp', type: 'text', html: '', text: '' },
  { id: 'dst', type: 'text', html: '目标段落', text: '目标段落' },
  { id: 'end', type: 'text', html: '末尾段落', text: '末尾段落' },
]

await page.addInitScript(({ id, blocks }) => {
  if (sessionStorage.getItem('e2e-cross-fmt-seeded')) return
  sessionStorage.setItem('e2e-cross-fmt-seeded', '1')
  const now = Date.now()
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id, title: 'cross format clipboard E2E', content: '', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now,
    blocks,
  }]))
  localStorage.setItem('xingce-kb-selected', id)
}, { id: DOC, blocks: SEED })

await page.goto(`${BASE}#/knowledge?doc=${DOC}`)
await page.waitForSelector('.kb-be-editor')
await page.waitForTimeout(300)

const box = (id, off) => page.evaluate(({ id, off }) => {
  const el = document.querySelector(`.kb-be-block[data-block-id="${id}"] .kb-be-content`)
  if (!el) return null
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let node, seen = 0
  while ((node = walker.nextNode())) {
    const len = node.textContent.length
    if (seen + len >= off) {
      const r = document.createRange()
      r.setStart(node, Math.min(off - seen, len))
      r.collapse(true)
      const rect = r.getClientRects()[0] || el.getBoundingClientRect()
      return { x: rect.left, y: rect.top + rect.height / 2 }
    }
    seen += len
  }
  const rect = el.getBoundingClientRect()
  return { x: rect.left + 2, y: rect.top + rect.height / 2 }
}, { id, off })

const drag = async (fromId, fromOff, toId, toOff) => {
  const a = await box(fromId, fromOff), b = await box(toId, toOff)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 30 })
  await page.mouse.up()
  await page.waitForTimeout(180)
}

/** 读当前编辑器实时块数据（含类型与全部块级属性，避免误读初始种子缓存） */
const blocksData = () => page.evaluate(() => Array.from(document.querySelectorAll('.kb-be-editor .kb-be-block')).map((el) => {
  const content = el.querySelector('.kb-be-content')
  const m = /kb-be-(h1|h2|h3|h4|h5|h6|todo|bullet|number|quote|text|code|table|divider|image|video|link|docref|attachment)\b/.exec(el.className)
  return {
    id: el.dataset.blockId,
    type: m?.[1] ?? 'text',
    html: content?.innerHTML ?? '',
    text: content?.innerText ?? '',
    align: content?.style.textAlign || undefined,
    indent: el.dataset.indent ? Number(el.dataset.indent) : undefined,
    numberLabel: el.querySelector('.kb-be-marker-number')?.textContent || undefined,
    quoteTitle: el.querySelector('.kb-be-quote-title')?.value || undefined,
    checked: el.querySelector('.kb-be-check')?.checked,
  }
}))

const hookClip = () => page.evaluate(() => {
  window.__clip = {}
  document.addEventListener('copy', (e) => {
    window.__clip = {
      plain: e.clipboardData?.getData('text/plain') ?? '',
      html: e.clipboardData?.getData('text/html') ?? '',
      custom: e.clipboardData?.getData('application/x-xingce-blocks') ?? '',
    }
  }, true)
  document.addEventListener('cut', (e) => {
    window.__clip = {
      plain: e.clipboardData?.getData('text/plain') ?? '',
      html: e.clipboardData?.getData('text/html') ?? '',
      custom: e.clipboardData?.getData('application/x-xingce-blocks') ?? '',
    }
  }, true)
})

/** 模拟系统右键菜单：只携带 text/plain 与 text/html（OS 剪贴板会丢弃自定义 MIME） */
const fireSystemMenuPaste = (plain, html) => page.evaluate(({ plain, html }) => {
  const target = document.querySelector('.kb-be-block[data-block-id="dst"] .kb-be-content')
  target.focus()
  const node = document.createTreeWalker(target, NodeFilter.SHOW_TEXT).nextNode()
  const sel = window.getSelection()
  const caret = document.createRange()
  if (node) caret.setStart(node, Math.min(2, node.textContent.length))
  else caret.setStart(target, 0)
  caret.collapse(true)
  sel.removeAllRanges()
  sel.addRange(caret)
  const dt = new DataTransfer()
  dt.setData('text/plain', plain)
  dt.setData('text/html', html)
  target.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }))
}, { plain, html })

const reset = async () => {
  await page.reload()
  await page.waitForSelector('.kb-be-editor')
  await page.waitForTimeout(260)
  await hookClip()
}

const assertFormatChain = (list, label) => {
  const types = list.map((b) => b.type)
  const h2 = list.find((b) => b.html?.includes('二级标题') && b.type === 'h2')
  const bul = list.find((b) => b.html?.includes('二级缩进') && b.type === 'bullet')
  const num = list.find((b) => b.html?.includes('自定义编号') && b.type === 'number')
  return {
    label,
    types,
    h2Ok: Boolean(h2) && h2.align === 'center' && /<b>二级标题<\/b>/.test(h2.html)
      && /color:\s*#e03131/.test(h2.html) && /font-size:\s*18px/.test(h2.html) && /line-height:\s*2/.test(h2.html),
    bulOk: Boolean(bul) && bul.indent === 1 && /<i>二级缩进<\/i>/.test(bul.html) && /font-weight:\s*700/.test(bul.html),
    numOk: Boolean(num) && num.numberLabel === '7、' && /<u>自定义编号<\/u>/.test(num.html),
    typesPresent: types.includes('h2') && types.includes('bullet') && types.includes('number'),
  }
}

const r = {}

// ① 快捷键跨段复制：三种剪贴板格式齐全，HTML 携带块类型与块级属性
await reset()
await drag('h2', 0, 'num', 5)
await page.keyboard.press('Meta+c')
await page.waitForTimeout(180)
r.copyClip = await page.evaluate(() => window.__clip)
r.copyClipOk = r.copyClip.plain?.includes('二级标题') && r.copyClip.plain?.includes('二级缩进') && r.copyClip.plain?.includes('自定义编号')
  && /data-kb-cross="1"/.test(r.copyClip.html)
  && /data-kb-block-type="h2"/.test(r.copyClip.html)
  && /data-kb-indent="1"/.test(r.copyClip.html)
  && /data-kb-number-label="7、"/.test(r.copyClip.html)
  && /font-size:\s*18px/.test(r.copyClip.html) && /line-height:\s*2/.test(r.copyClip.html)
  && /<b>二级标题<\/b>/.test(r.copyClip.custom)
  && JSON.parse(r.copyClip.custom).pieces.some((p) => p.type === 'bullet' && p.indent === 1)

// ② 快捷键跨段复制 → 粘贴到目标块：段落样式/字体/行距/缩进/编号全保留
await reset()
await drag('h2', 0, 'num', 5)
await page.keyboard.press('Meta+c')
await page.waitForTimeout(150)
const dstPt = await box('dst', 4)
await page.mouse.click(dstPt.x, dstPt.y)
await page.keyboard.press('Meta+v')
await page.waitForTimeout(350)
r.afterCopyPaste = await blocksData()
const chain1 = assertFormatChain(r.afterCopyPaste, 'copy-paste')
r.copyPasteOk = chain1.h2Ok && chain1.bulOk && chain1.numOk && chain1.typesPresent
  && r.afterCopyPaste.some((b) => b.text === '目标段落' || b.text?.includes('目标'))

// ③ 快捷键跨段剪切 → 粘贴到目标位置：源选区清除、目标完整保留格式
await reset()
await drag('quo', 0, 'tod', 5)
await page.keyboard.press('Meta+x')
await page.waitForTimeout(200)
r.cutClip = await page.evaluate(() => window.__clip)
const afterCutData = await blocksData()
r.cutRemovedOk = afterCutData.every((b) => !b.text?.includes('引用红字正文') && !b.text?.includes('已勾选待办'))
const afterCutDst = await box('dst', 2)
await page.mouse.click(afterCutDst.x, afterCutDst.y)
await page.keyboard.press('Meta+v')
await page.waitForTimeout(350)
r.afterCutPaste = await blocksData()
const quo = r.afterCutPaste.find((b) => b.type === 'quote' && b.html?.includes('引用红字正文'))
const tod = r.afterCutPaste.find((b) => b.type === 'todo' && b.html?.includes('已勾选待办'))
r.cutPasteOk = r.cutRemovedOk && Boolean(quo) && quo.quoteTitle === '引用来源'
  && /color:\s*#e03131/.test(quo.html) && Boolean(tod) && tod.checked === true
  && /data-kb-block-type="quote"/.test(r.cutClip.html) && /data-kb-quote-title="引用来源"/.test(r.cutClip.html)

// ④ 右键菜单路径（OS 剪贴板仅 text/plain + text/html）：复制/粘贴与快捷键一致
await reset()
await drag('h2', 0, 'num', 5)
const rp = await box('bul', 2)
await page.mouse.click(rp.x, rp.y, { button: 'right' })
await page.waitForTimeout(80)
// 右键后触发复制（系统与快捷键共用同一 copy 事件）；用其 HTML 模拟 OS 剪贴板仅保留标准 MIME 的粘贴
await page.keyboard.press('Meta+c')
await page.waitForTimeout(150)
const menuClip = await page.evaluate(() => window.__clip)
await fireSystemMenuPaste(menuClip.plain, menuClip.html)
await page.waitForTimeout(350)
r.afterMenuPaste = await blocksData()
const chain2 = assertFormatChain(r.afterMenuPaste, 'menu-paste')
r.menuPasteOk = chain2.h2Ok && chain2.bulOk && chain2.numOk && chain2.typesPresent
r.menuConsistencyOk = menuClip.plain === r.copyClip.plain && menuClip.html === r.copyClip.html

// ⑤ 单段光标处粘贴跨段内容：head/tail 不丢，多段属性保留
await reset()
await drag('h2', 0, 'num', 5)
await page.keyboard.press('Meta+c')
await page.waitForTimeout(150)
const midDst = await box('dst', 2)
await page.mouse.click(midDst.x, midDst.y)
await page.keyboard.press('Meta+v')
await page.waitForTimeout(350)
r.afterInlinePaste = await blocksData()
const chain3 = assertFormatChain(r.afterInlinePaste, 'inline-paste')
r.inlinePasteOk = chain3.h2Ok && chain3.bulOk && chain3.numOk && chain3.typesPresent
  && r.afterInlinePaste.some((b) => b.text?.startsWith('目标') || b.text?.includes('段落'))

// ⑥ 单段原生选区复制/粘贴不受影响：保留富文本且不拆块
await reset()
await drag('dst', 0, 'dst', 4)
await page.keyboard.press('Meta+c')
await page.waitForTimeout(150)
const singleEnd = await box('end', 4)
await page.mouse.click(singleEnd.x, singleEnd.y)
await page.keyboard.press('Meta+v')
await page.waitForTimeout(250)
r.singleBlocks = await blocksData()
r.singleOk = r.singleBlocks.length === SEED.length
  && r.singleBlocks.filter((b) => b.text?.includes('目标段落')).length === 2
  && !r.singleBlocks.some((b) => /<span[^>]*>\s*<\/span>/.test(b.html))

// ⑦ 外部纯文本多行粘贴不受影响：拆为独立普通文本块
await reset()
const extTarget = await box('dst', 0)
await page.mouse.click(extTarget.x, extTarget.y)
await page.evaluate(() => {
  const dt = new DataTransfer()
  dt.setData('text/plain', '外部行一\n外部行二')
  const target = document.querySelector('.kb-be-block[data-block-id="dst"] .kb-be-content')
  target.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }))
})
await page.waitForTimeout(300)
r.extBlocks = await blocksData()
r.extOk = r.extBlocks.some((b) => b.text === '外部行一' && b.type === 'text')
  && r.extBlocks.some((b) => b.text?.includes('外部行二') && b.type === 'text')

// ⑨ Safari/WebView 场景：剪贴板双通道全失（仅剩 text/plain），按同页缓存无损还原富文本
await reset()
await drag('h2', 0, 'num', 5)
await page.keyboard.press('Meta+c')
await page.waitForTimeout(200)
const stripPlain = (await page.evaluate(() => window.__clip.plain)) ?? ''
const fireStrippedPaste = () => page.evaluate((plain) => {
  const dt = new DataTransfer()
  dt.setData('text/plain', plain)
  const target = document.querySelector('.kb-be-block[data-block-id="dst"] .kb-be-content')
  target.focus()
  target.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }))
}, stripPlain)
await fireStrippedPaste()
await page.waitForTimeout(350)
r.afterStrippedPaste = await blocksData()
const chain4 = assertFormatChain(r.afterStrippedPaste, 'stripped-paste')
r.strippedPasteOk = chain4.h2Ok && chain4.bulOk && chain4.numOk && chain4.typesPresent

// ⑩ OS 剪贴板改写 HTML（meta 前缀 + Apple-interchange wrapper）：任意层级查找 data-kb-cross 仍可还原
await reset()
await drag('h2', 0, 'num', 5)
await page.keyboard.press('Meta+c')
await page.waitForTimeout(200)
const menuHtml2 = (await page.evaluate(() => window.__clip.html)) ?? ''
const menuPlain2 = (await page.evaluate(() => window.__clip.plain)) ?? ''
await fireSystemMenuPaste(menuPlain2, `<meta charset='utf-8'><span class="Apple-interchange-newline">${menuHtml2}</span>`)
await page.waitForTimeout(350)
r.afterWrappedPaste = await blocksData()
const chain5 = assertFormatChain(r.afterWrappedPaste, 'wrapped-paste')
r.wrappedPasteOk = chain5.h2Ok && chain5.bulOk && chain5.numOk && chain5.typesPresent

// ⑪ 宿主追加尾部换行/CRLF 到纯文本：缓存归一化匹配仍能无损还原（修复「粘贴退化为纯文本拆块」）
await reset()
await drag('h2', 0, 'num', 5)
await page.keyboard.press('Meta+c')
await page.waitForTimeout(200)
const plainTail = (await page.evaluate(() => window.__clip.plain)) ?? ''
const firePlainOnly = (plain) => page.evaluate((plain) => {
  const dt = new DataTransfer()
  dt.setData('text/plain', plain)
  const target = document.querySelector('.kb-be-block[data-block-id="dst"] .kb-be-content')
  target.focus()
  target.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }))
}, plain)
await firePlainOnly(`${plainTail.replace(/\n/g, '\r\n')}\n`)
await page.waitForTimeout(350)
r.afterTrailingNewlinePaste = await blocksData()
const chain6 = assertFormatChain(r.afterTrailingNewlinePaste, 'plain-with-trailing-newline')
r.trailingNewlinePasteOk = chain6.h2Ok && chain6.bulOk && chain6.numOk && chain6.typesPresent
  && !r.afterTrailingNewlinePaste.some((b) => b.type === 'text' && !b.html.startsWith('<b>') && b.text === '二级标题红字大字')

// ⑫ 焦点不在编辑器时 Cmd+A 产生页面级原生选区：点空白区域必须取消选中与高亮
await reset()
r.pageSelBefore = await page.evaluate(() => {
  const sel = window.getSelection()
  sel.removeAllRanges()
  const range = document.createRange()
  range.selectNodeContents(document.body)
  sel.addRange(range)
  return sel.rangeCount > 0 && !sel.isCollapsed
})
const blankScroll = await page.evaluate(() => {
  const scroll = document.querySelector('.fw-doc-scroll')
  const rect = scroll.getBoundingClientRect()
  return { x: rect.left + rect.width / 2, y: rect.bottom - 10 }
})
await page.mouse.click(blankScroll.x, blankScroll.y)
await page.waitForTimeout(220)
r.pageSelAfterBlank = await page.evaluate(() => {
  const sel = window.getSelection()
  return Boolean(sel && sel.rangeCount && !sel.isCollapsed)
})
r.pageSelectionCancelOk = r.pageSelBefore && !r.pageSelAfterBlank

// ⑬ 点在块留白（非 contenteditable）后 Cmd+A：走整篇文档选区并可被空白点击取消
await reset()
const padPt = await page.evaluate(() => {
  const el = document.querySelector('.kb-be-block[data-block-id="h2"]')
  const rect = el.getBoundingClientRect()
  return { x: rect.left + 2, y: rect.top + rect.height / 2 }
})
await page.mouse.click(padPt.x, padPt.y)
await page.waitForTimeout(120)
await page.keyboard.press('Meta+a')
await page.waitForTimeout(200)
r.docSelectAfterPad = await page.evaluate(() => ({
  hl: typeof CSS !== 'undefined' && CSS.highlights ? [...CSS.highlights.keys()] : [],
  pageNative: (() => { const s = window.getSelection(); return Boolean(s && s.rangeCount && !s.isCollapsed && !document.querySelector('.kb-be-editor')?.contains(s.getRangeAt(0).commonAncestorContainer)) })(),
}))
await page.mouse.click(blankScroll.x, blankScroll.y)
await page.waitForTimeout(220)
r.docSelectCleared = await page.evaluate(() => {
  const sel = window.getSelection()
  const keys = typeof CSS !== 'undefined' && CSS.highlights ? [...CSS.highlights.keys()] : []
  return { selCollapsed: !sel || !sel.rangeCount || sel.isCollapsed, keys }
})
r.pointerSelectOk = r.docSelectAfterPad.hl.includes('kb-cross-selection')
  && !r.docSelectAfterPad.pageNative
  && r.docSelectCleared.selCollapsed
  && !r.docSelectCleared.keys.includes('kb-cross-selection')

// ⑭ 选中高亮可取消：复制后立即清除；点空白区取消；Esc 取消
await reset()
await drag('h2', 0, 'num', 5)
const hlKeys = () => page.evaluate(() => (typeof CSS !== 'undefined' && CSS.highlights ? [...CSS.highlights.keys()] : []))
r.hlAfterSelect = await hlKeys()
await page.keyboard.press('Meta+c')
await page.waitForTimeout(200)
r.hlAfterCopy = await hlKeys()
await drag('h2', 0, 'num', 5)
const blankPt = await page.evaluate(() => {
  const editor = document.querySelector('.kb-be-editor')
  const rect = editor.getBoundingClientRect()
  return { x: rect.left + rect.width / 2, y: rect.bottom - 6 }
})
await page.mouse.click(blankPt.x, blankPt.y)
await page.waitForTimeout(200)
r.hlAfterBlank = await hlKeys()
await drag('h2', 0, 'num', 5)
await page.keyboard.press('Escape')
await page.waitForTimeout(200)
r.hlAfterEsc = await hlKeys()
r.highlightCancelOk = r.hlAfterSelect.includes('kb-cross-selection')
  && !r.hlAfterCopy.includes('kb-cross-selection')
  && !r.hlAfterBlank.includes('kb-cross-selection')
  && !r.hlAfterEsc.includes('kb-cross-selection')

// ⑫ 刷新后格式持久化
await page.reload()
await page.waitForSelector('.kb-be-editor')
await page.waitForTimeout(250)
r.persist = await page.evaluate(() => {
  const bul = document.querySelector('.kb-be-block.kb-be-bullet[data-indent="1"]')
  const h2 = [...document.querySelectorAll('.kb-be-block.kb-be-h2')].find((el) => el.textContent?.includes('红字大字'))
  return {
    bulIndent: bul?.getAttribute('data-indent'),
    h2Style: h2?.querySelector('span[style]')?.getAttribute('style') ?? '',
  }
})
r.persistOk = r.persist.bulIndent === '1' && /color/.test(r.persist.h2Style) && /font-size/.test(r.persist.h2Style)

r.errors = errors
console.log(JSON.stringify(r, null, 2))
const ok = errors.length === 0 && r.copyClipOk && r.copyPasteOk && r.cutPasteOk && r.menuPasteOk
  && r.menuConsistencyOk && r.inlinePasteOk && r.singleOk && r.extOk && r.persistOk
  && r.strippedPasteOk && r.wrappedPasteOk && r.trailingNewlinePasteOk
  && r.pageSelectionCancelOk && r.pointerSelectOk && r.highlightCancelOk
console.log(ok ? '\nE2E PASS: 跨段富文本剪切板格式保留 + 右键与快捷键一致 + 单段/外部粘贴回归' : '\nE2E FAIL')
await browser.close()
process.exit(ok ? 0 : 1)
