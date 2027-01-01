// 无序列表二级缩进：Markdown 往返与 HTML 导出无损
import assert from 'node:assert/strict'
import { markdownToBlocks, blocksToHtml } from '../node_modules/.cache/blocks.mjs'

const blocks = markdownToBlocks('- 一级\n  - 二级\n- 一级二')
assert.deepEqual(blocks.map((b) => b.type), ['bullet', 'bullet', 'bullet'])
assert.deepEqual(blocks.map((b) => b.indent ?? 0), [0, 1, 0])
assert.deepEqual(blocks.map((b) => b.text), ['一级', '二级', '一级二'])

const html = blocksToHtml(blocks, '列表测试')
assert.ok(html.includes('<ul><li>一级</li></ul>'), html)
assert.ok(html.includes('<ul><li style="margin-left:24px">二级</li></ul>'), html)
assert.ok(html.includes('<ul><li>一级二</li></ul>'), html)

console.log('PASS: 无序列表二级缩进 Markdown 往返 + HTML 导出')
