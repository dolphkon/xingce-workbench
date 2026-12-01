// 1~6 级标题往返回归：Markdown 导入与 HTML 导出都保留级别（Markdown 导出依赖 DOM，由 E2E 覆盖）
import assert from 'node:assert/strict'
import { markdownToBlocks, blocksToHtml } from '../node_modules/.cache/blocks.mjs'

const lines = ['# 一级', '## 二级', '### 三级', '#### 四级', '##### 五级', '###### 六级']
const blocks = markdownToBlocks(lines.join('\n'))
assert.deepEqual(blocks.map((b) => b.type), ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
assert.deepEqual(blocks.map((b) => b.text), ['一级', '二级', '三级', '四级', '五级', '六级'])

const html = blocksToHtml(blocks, '标题测试')
for (let level = 1; level <= 6; level += 1) {
  assert.ok(html.includes(`<h${level}>`), html)
}

console.log('PASS: 1~6 级标题 Markdown 导入 + HTML 导出')
