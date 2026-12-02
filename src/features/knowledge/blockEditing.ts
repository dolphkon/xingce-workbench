/**
 * 块编辑的纯 DOM 辅助：光标切片 / 粘贴文本分行。
 * 与 React 无关，单独成文件便于复用与回归；所有函数都不修改原 DOM。
 */

export type BlockSlice = {
  /** 光标在块首 / 块尾（选区存在时按起点 / 终点判断） */
  atStart: boolean
  atEnd: boolean
  collapsed: boolean
  /** 光标前的 HTML 与纯文本 */
  headHtml: string
  headText: string
  /** 光标后的 HTML 与纯文本 */
  tailHtml: string
  tailText: string
  /** 选区内的纯文本 */
  selectedText: string
}

const fragmentHtml = (fragment: DocumentFragment): string => {
  const holder = document.createElement('div')
  holder.appendChild(fragment)
  return holder.innerHTML
}

/**
 * 以当前原生选区把块切成 head / selection / tail 三段。
 * 用 cloneContents 而非 extractContents：取值过程绝不动 DOM，避免打断输入法与光标。
 */
export function sliceAtCaret(el: HTMLElement): BlockSlice | null {
  const selection = window.getSelection()
  if (!selection?.rangeCount) return null
  const range = selection.getRangeAt(0)
  if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return null
  const head = document.createRange()
  head.setStart(el, 0)
  head.setEnd(range.startContainer, range.startOffset)
  const tail = document.createRange()
  tail.setStart(range.endContainer, range.endOffset)
  tail.setEnd(el, el.childNodes.length)
  const headText = head.toString()
  const tailText = tail.toString()
  return {
    // 不能用 Range.collapsed：(el,0) 与 (textNode,0) 在 DOM 里位置相同但容器不同，
    // collapsed 仍为 false，会让「块首退格 / 块尾删除」永远判定不中（Chrome 实测）。
    atStart: headText.length === 0,
    atEnd: tailText.length === 0,
    collapsed: range.collapsed,
    headHtml: fragmentHtml(head.cloneContents()),
    headText,
    tailHtml: fragmentHtml(tail.cloneContents()),
    tailText,
    selectedText: range.toString(),
  }
}

/**
 * 纯文本粘贴 → 段落块文本行。保留开头空行（用户有意留白）；
 * 末尾换行只是「打完一行」的习惯，不额外造一个空块。
 */
export function pasteLines(text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines
}
