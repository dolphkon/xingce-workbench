import type { DocBlock, BlockType, DocAttachment } from '../types'
import { uid } from './utils'
import { numberLabels, sequenceNumber } from './numberLabels'

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * 图片/链接地址消毒：
 * - http(s)、mailto、data:image、data:video、锚点与根/相对路径保持原样；
 * - Obsidian 常见的 `attachments/xxx.png` 一类相对路径此前会被改成 `#`，
 *   导致导入后只剩一个破图 + alt「图片」，这里改为保留相对路径（仍拒绝 javascript: 等协议）。
 */
function safeUrl(url: string): string {
  const value = url.trim()
  if (/^(https?:|mailto:|#|\/|\.\/|\.\.\/|data:image\/|data:video\/)/i.test(value)) return value
  if (/^[\w\u4e00-\u9fa5./\\-]+\.(png|jpe?g|gif|webp|bmp|svg)(\?[^\s]*)?$/i.test(value)) return value
  return '#'
}

export function makeBlock(type: BlockType = 'text', html = '', text = ''): DocBlock {
  const block: DocBlock = { id: uid(), type, html, text }
  if (type === 'todo') block.checked = false
  if (type === 'code') block.language = 'javascript'
  if (type === 'table') block.rows = [['', ''], ['', '']]
  if (type === 'attachment') block.attachments = []
  return block
}

/** 行内 Markdown → HTML（先转义，避免 XSS） */
export function inlineToHtml(text: string): string {
  let out = escapeHtml(text)
  // 正文行内 Markdown 图片：先于链接处理，否则会被当成普通链接文本（导入后只看到破图 alt）
  out = out.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_all, alt: string, src: string) =>
    `<img src="${escapeHtml(safeUrl(src))}" alt="${escapeHtml(alt)}" data-w="100" style="width:100%">`)
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>')
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>')
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>')
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_all, label: string, href: string) =>
    `<a href="${escapeHtml(safeUrl(href))}" target="_blank" rel="noreferrer">${label}</a>`)
  return out
}

/** 富文本 HTML → Markdown */
export function htmlToMarkdown(html: string): string {
  const root = document.createElement('div')
  root.innerHTML = html
  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').replace(/([*_`~])/g, '\\$1')
    if (node.nodeType !== Node.ELEMENT_NODE) return ''
    const el = node as HTMLElement
    const inner = Array.from(el.childNodes).map(walk).join('')
    if (el.classList?.contains('kb-be-mention')) {
      const id = el.getAttribute('data-doc-id') ?? ''
      return `[${inner || '文档'}](#doc/${id})`
    }
    switch (el.tagName) {
      case 'B': case 'STRONG': return `**${inner}**`
      case 'I': case 'EM': return `*${inner}*`
      case 'U': return `<u>${inner}</u>`
      case 'S': case 'STRIKE': case 'DEL': return `~~${inner}~~`
      case 'CODE': return '`' + (el.textContent ?? '').replace(/`/g, '\\`') + '`'
      case 'A': return `[${inner}](${el.getAttribute('href') ?? ''})`
      // 正文内嵌图片导出为 Markdown 图片语法（此前会静默丢失）
      case 'IMG': {
        const src = el.getAttribute('src') ?? ''
        if (!src) return ''
        return `![${el.getAttribute('alt') ?? ''}](${src})`
      }
      case 'BR': return '\n'
      default: return inner
    }
  }
  return Array.from(root.childNodes).map(walk).join('').trim()
}

/** 块 → Markdown（标题由 KnowledgeDoc.title 单独保存，此处不再重复输出） */
export function blocksToMarkdown(blocks: DocBlock[]): string {
  const lines: string[] = []
  // 连续有序列表派生真实序号；自定义序号（含非数字）原样导出
  const labels = numberLabels(blocks)
  blocks.forEach((block, index) => {
    const md = htmlToMarkdown(block.html)
    switch (block.type) {
      case 'h1': lines.push(`# ${block.text || md}`); break
      case 'h2': lines.push(`## ${block.text || md}`); break
      case 'h3': lines.push(`### ${block.text || md}`); break
      case 'h4': lines.push(`#### ${block.text || md}`); break
      case 'h5': lines.push(`##### ${block.text || md}`); break
      case 'h6': lines.push(`###### ${block.text || md}`); break
      case 'todo': lines.push(`- [${block.checked ? 'x' : ' '}] ${md}`); break
      case 'bullet': lines.push(`${block.indent ? '  ' : ''}- ${md}`); break
      case 'number': lines.push(`${labels[index] || '1.'} ${md}`); break
      case 'quote': lines.push(`> ${block.quoteTitle?.trim() ? `**${block.quoteTitle.trim()}**\n> ` : ''}${md}`); break
      case 'code': lines.push('```' + (block.language ?? ''), block.text, '```'); break
      case 'divider': lines.push('---'); break
      case 'table':
        (block.rows ?? []).forEach((row, index) => {
          lines.push(`| ${row.join(' | ')} |`)
          if (index === 0) lines.push(`| ${row.map(() => '---').join(' | ')} |`)
        })
        break
      case 'image': lines.push(`![${block.text || '图片'}](${block.src ?? ''})`); break
      // 视频数据只存于 blocks（DataURL 不重复写入 Markdown），外链则保留可点击地址
      case 'video': {
        const label = block.text || '视频'
        const src = block.src ?? ''
        lines.push(src && !src.startsWith('data:') ? `🎬 [${label}](${src})` : `🎬 ${label}`)
        break
      }
      case 'link': lines.push(`[${block.text || block.href || '链接'}](${block.href ?? ''})`); break
      case 'docref': lines.push(`[文档引用](#${block.docId ?? ''})`); break
      // 附件数据只存于 blocks（避免 content 副本翻倍撑爆本地存储）；在线文档导出为可点击链接
      case 'attachment':
        (block.attachments ?? []).forEach((att) => lines.push(
          att.docId ? `📄 [${att.name}](#${att.docId})` : att.url ? `📎 [${att.name}](${att.url})` : `📎 ${att.name}`,
        ))
        if (md) lines.push(md)
        break
      default: lines.push(md)
    }
  })
  return lines.join('\n') + (lines.length ? '\n' : '')
}

/** Markdown → 块；兼容旧知识库文档 */
export function markdownToBlocks(markdown: string): DocBlock[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const blocks: DocBlock[] = []
  let index = 0
  let lastMdNumber: number | null = null
  while (index < lines.length) {
    const line = lines[index]
    const trimmed = line.trim()
    const expectedNumber: number = (lastMdNumber ?? 0) + 1
    lastMdNumber = null

    if (trimmed.startsWith('```')) {
      const language = trimmed.slice(3).trim() || 'javascript'
      const code: string[] = []
      index += 1
      while (index < lines.length && !lines[index].trim().startsWith('```')) {
        code.push(lines[index])
        index += 1
      }
      const block = makeBlock('code', '', code.join('\n'))
      block.language = language
      blocks.push(block)
      index += 1
      continue
    }

    if (trimmed.startsWith('|') && index + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[index + 1].trim())) {
      const rows: string[][] = []
      rows.push(trimmed.slice(1, -1).split('|').map((cell) => cell.trim()))
      index += 2
      while (index < lines.length && lines[index].trim().startsWith('|')) {
        rows.push(lines[index].trim().slice(1, -1).split('|').map((cell) => cell.trim()))
        index += 1
      }
      const block = makeBlock('table')
      block.rows = rows
      blocks.push(block)
      continue
    }

    if (!trimmed) { index += 1; continue }

    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed)
    if (heading) {
      const type = (['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const)[heading[1].length - 1]
      blocks.push(makeBlock(type, inlineToHtml(heading[2]), heading[2]))
      index += 1
      continue
    }
    const todo = /^-\s+\[([ xX])\]\s*(.*)$/.exec(trimmed)
    if (todo) {
      const block = makeBlock('todo', inlineToHtml(todo[2]), todo[2])
      block.checked = todo[1].toLowerCase() === 'x'
      blocks.push(block)
      index += 1
      continue
    }
    if (/^[-*]\s+/.test(trimmed)) {
      const indent = /^\s{2,}[-*]\s+/.test(line) ? 1 : 0
      const text = trimmed.replace(/^[-*]\s+/, '')
      const block = makeBlock('bullet', inlineToHtml(text), text)
      if (indent) block.indent = indent
      blocks.push(block)
      index += 1
      continue
    }
    const ordered = /^(\d{1,4})\.\s+(.*)$/.exec(trimmed)
    if (ordered) {
      const number = Number(ordered[1])
      const text = ordered[2]
      const block = makeBlock('number', inlineToHtml(text), text)
      // 只有偏离自动递增的数字才记为自定义序号，保证普通 1./2./3. 仍跟随列表自动编号
      if (number !== expectedNumber) block.numberLabel = String(number)
      blocks.push(block)
      lastMdNumber = number
      index += 1
      continue
    }
    if (/^>\s?/.test(trimmed)) {
      const text = trimmed.replace(/^>\s?/, '')
      blocks.push(makeBlock('quote', inlineToHtml(text), text))
      index += 1
      continue
    }
    if (/^---+$/.test(trimmed)) { blocks.push(makeBlock('divider')); index += 1; continue }
    const image = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed)
    if (image) {
      const block = makeBlock('image', '', image[1])
      block.src = safeUrl(image[2])
      blocks.push(block)
      index += 1
      continue
    }
    const videoLink = /^🎬\s+\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed)
    if (videoLink) {
      const block = makeBlock('video', '', videoLink[1] || '视频')
      block.src = safeUrl(videoLink[2])
      blocks.push(block)
      index += 1
      continue
    }
    if (/^🎬\s+\S/.test(trimmed)) {
      blocks.push(makeBlock('video', '', trimmed.replace(/^🎬\s+/, '')))
      index += 1
      continue
    }
    // @ 提及 chip 必须优先于普通链接解析（否则会被当作外链）
    if (trimmed.includes('](#doc/')) {
      const chipHtml = trimmed.replace(/\[([^\]]+)\]\(#doc\/([^)]+)\)/g,
        (_all, label: string, id: string) => `<span class="kb-be-mention" contenteditable="false" data-doc-id="${escapeHtml(id)}" title="打开文档">📄 ${escapeHtml(label)}</span>`)
      blocks.push(makeBlock('text', chipHtml, trimmed))
      index += 1
      continue
    }
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(trimmed)
    if (link) {
      const block = makeBlock('link', inlineToHtml(link[1]), link[1])
      block.href = safeUrl(link[2])
      blocks.push(block)
      index += 1
      continue
    }
    blocks.push(makeBlock('text', inlineToHtml(trimmed), trimmed))
    index += 1
  }
  return blocks.length ? blocks : [makeBlock()]
}

/** 块 → HTML 字符串（导出用） */
export function blocksToHtml(blocks: DocBlock[], title = ''): string {
  const renderBlock = (block: DocBlock): string => {
    const align = block.align ? ` style="text-align:${block.align}"` : ''
    switch (block.type) {
      case 'h1': return `<h1${align}>${inlineToHtml(block.text)}</h1>`
      case 'h2': return `<h2${align}>${inlineToHtml(block.text)}</h2>`
      case 'h3': return `<h3${align}>${inlineToHtml(block.text)}</h3>`
      case 'h4': return `<h4${align}>${inlineToHtml(block.text)}</h4>`
      case 'h5': return `<h5${align}>${inlineToHtml(block.text)}</h5>`
      case 'h6': return `<h6${align}>${inlineToHtml(block.text)}</h6>`
      case 'todo': return `<p><input type="checkbox" ${block.checked ? 'checked' : ''} disabled> ${block.html}</p>`
      case 'bullet': return block.indent
        ? `<ul><li style="margin-left:24px">${block.html}</li></ul>`
        : `<ul><li>${block.html}</li></ul>`
      case 'number': return `<ol><li>${block.html}</li></ol>`
      case 'quote': return `<blockquote>${block.quoteTitle?.trim() ? `<strong>${escapeHtml(block.quoteTitle.trim())}</strong><br>` : ''}${block.html}</blockquote>`
      case 'code': return `<pre><code>${escapeHtml(block.text)}</code></pre>`
      case 'divider': return '<hr>'
      case 'table': return `<table>${(block.rows ?? []).map((row, i) =>
        `<tr>${row.map((cell) => i === 0 ? `<th>${escapeHtml(cell)}</th>` : `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`).join('')}</table>`
      case 'image': return `<img src="${escapeHtml(safeUrl(block.src ?? ''))}" alt="${escapeHtml(block.text)}">`
      case 'video': {
        const label = escapeHtml(block.text || '视频')
        const src = block.src ?? ''
        return src && !src.startsWith('data:')
          ? `<p>🎬 <a href="${escapeHtml(safeUrl(src))}">${label}</a></p>`
          : `<p>🎬 ${label}</p>`
      }
      case 'link': return `<p><a href="${escapeHtml(safeUrl(block.href ?? ''))}">${escapeHtml(block.text)}</a></p>`
      case 'docref': return `<p><a href="#${escapeHtml(block.docId ?? '')}">文档引用</a></p>`
      case 'attachment': return (block.attachments ?? []).map((att: DocAttachment) =>
        att.docId
          ? `<p>📄 <a href="#${escapeHtml(att.docId)}">${escapeHtml(att.name)}</a></p>`
          : att.url
            ? `<p>📎 <a href="${escapeHtml(safeUrl(att.url))}" target="_blank" rel="noreferrer">${escapeHtml(att.name)}</a></p>`
            : `<p>📎 ${escapeHtml(att.name)}</p>`).join('') + (block.html ? `<p>${block.html}</p>` : '')
      default: return `<p${align}>${block.html}</p>`
    }
  }
  // 连续 number 块合并为一个 <ol>；若各自独立 <ol>，导出后每项都会从 1 开始
  const parts: string[] = []
  const labels = numberLabels(blocks)
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]
    if (block.type === 'number') {
      const items: string[] = []
      const firstValue = sequenceNumber(labels[i])
      while (i < blocks.length && blocks[i].type === 'number') {
        const label = labels[i]
        const value = sequenceNumber(label)
        if (value !== null) {
          items.push(`<li value="${value}">${blocks[i].html}</li>`)
        } else {
          // 非数字自定义序号（如 ①）在导出 HTML 中作为可见前缀保留
          items.push(`<li style="list-style:none"><span style="font-weight:600;margin-right:6px">${escapeHtml(label)}</span>${blocks[i].html}</li>`)
        }
        i += 1
      }
      i -= 1
      parts.push(`<ol${firstValue !== null ? ` start="${firstValue}"` : ''}>${items.join('')}</ol>`)
    } else {
      parts.push(renderBlock(block))
    }
  }
  const body = parts.join('\n')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{max-width:720px;margin:48px auto;padding:0 24px;font-family:system-ui,-apple-system,"PingFang SC",sans-serif;color:#191919;line-height:1.8}
h1,h2,h3,h4,h5,h6{line-height:1.35}h4{font-size:1.08em}h5{font-size:1em}h6{font-size:.92em}code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}pre{background:#f6f6f5;padding:16px;border-radius:8px;overflow:auto}
blockquote{border-left:3px solid #2383E2;margin:0;padding-left:16px;color:#555}table{border-collapse:collapse;width:100%}th,td{border:1px solid #e9e9e7;padding:8px;text-align:left}img{max-width:100%}hr{border:0;border-top:1px solid #e9e9e7;margin:24px 0}</style>
</head><body><h1>${escapeHtml(title)}</h1>\n${body}</body></html>`
}
