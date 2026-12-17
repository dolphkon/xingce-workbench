// 错题笔记 + 做题模式手写草稿 + 解析放大 回归测试
// 防止「笔记字段丢失 / 富文本未清洗 XSS / 做题模式无草稿 / 解析框过小」复发
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const types = readFileSync(new URL('../src/types.ts', import.meta.url), 'utf8')
const form = readFileSync(new URL('../src/features/mistakes/MistakeForm.tsx', import.meta.url), 'utf8')
const detail = readFileSync(new URL('../src/features/mistakes/MistakeDetail.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('../src/styles/global.css', import.meta.url), 'utf8')

// ① 类型：Mistake 有独立 notes 富文本字段
const mistakeBlock = types.slice(types.indexOf('export interface Mistake {'), types.indexOf('export interface Mistake {') + 1600)
assert.ok(/notes\?: string/.test(mistakeBlock), 'Mistake 接口应有 notes?: string 富文本字段')

// ② 表单：笔记用富文本编辑器 + 保存时 sanitize；解析框用放大样式类
assert.ok(form.includes('const [notesHtml, setNotesHtml]'), '表单应有 notesHtml 状态')
assert.ok(form.includes('<RichTextEditor') && form.includes('value={notesHtml}'), '笔记应使用富文本编辑器传输 notesHtml')
assert.ok(form.includes('notes: sanitizeRichHtml(notesHtml) || undefined'), '保存笔记必须经 sanitizeRichHtml 清洗，防 XSS')
assert.ok(form.includes('const [analysisHtml, setAnalysisHtml]'), '解析应使用 analysisHtml 富文本状态，支持粘贴/插入图片')
assert.ok(/value=\{analysisHtml\}[\s\S]{0,120}setAnalysisHtml/.test(form), '解析应使用富文本编辑器渲染 analysisHtml（可内嵌图片）')
assert.ok(form.includes('analysis: richTextToPlain(safeAnalysisHtml)'), '解析保存须同步纯文本副本供搜索/兼容')
assert.ok(form.includes('analysisHtml: safeAnalysisHtml || undefined'), '解析保存须持久化富文本 HTML（含图片）')

// ③ 详情：做题模式后展示笔记富文本预览（经 richHtmlForPreview 清洗）+ 手写草稿接入
assert.ok(detail.includes('richHtmlForPreview(item.notes)'), '详情展示笔记须经 richHtmlForPreview 清洗')
assert.ok(detail.includes('dangerouslySetInnerHTML'), '富文本笔记预览需渲染 HTML')
assert.ok(detail.includes("import QuestionSketch from './QuestionSketch'"), '详情应引入手写草稿组件')
assert.ok(detail.includes('<QuestionSketch') && detail.includes('cardPrefix="md-q-"'), '详情题目卡应挂载手写草稿层')
assert.ok(detail.includes('手写草稿'), '详情应有手写草稿入口按钮')

// ④ 样式：解析框放大 + 笔记预览排版 + 单卡草稿工具条不溢出
assert.ok(/\.analysis-textarea\s*\{\s*min-height:\s*240px/.test(css), '解析框默认高度应放大到 240px')
assert.ok(css.includes('.mistake-notes'), '应有笔记预览专用样式')
assert.ok(css.includes('.pr-question > .qs-tools'), '详情单卡草稿工具条应限制在卡片内侧')

console.log('笔记 + 手写草稿 + 解析放大测试：13/13 通过')
