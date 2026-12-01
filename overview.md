# 本轮改动概览（2026-12-01 晚 · 文字工具栏样式下拉 + 清除格式 + 1~6 级标题）

## 需求
1. 文字工具栏新增「清除格式」与「文字字号」，支持 1~6 级标题且标题级别可点击展开。
2. 优化红框标记的「① 符号 ▸」控件，保证不影响现有功能使用。

## 实现要点

### 文字字号 / 标题级别下拉
- 浮动工具条最左侧新增样式按钮，显示当前块样式（正文 / 标题1~6），点击展开 `.kb-be-style-menu`。
- 菜单列出「正文 + 一至六级标题」共 7 项，每项按真实字号与字重预览（H1 20px 加粗 → H6 12.5px 次级色）。
- 点选后调用 `convertBlockType(type, blockId)` 就地转换当前块，正文与链接/颜色等行内格式不变；当前级别高亮。
- 外部点击 / Esc / 滚动收起，下拉按钮 `mousedown` 阻止默认以保住选区。

### 清除格式
- 工具栏新增带删除线的「T」按钮：先 `execCommand('removeFormat')`，再按选区 Range 对 `span[style]` / `<font>` 剥离 font-size、color、background-color、font-weight、font-style、text-decoration。
- 链接与行内公式保留，文字内容不丢；清除后同步写回块 HTML 并记住选区。

### 符号按钮图标化（红框项）
- `SymbolPicker` 新增 `compact` 模式：浮动工具栏里只显示 `①` + 下拉箭头，去掉「符号」文字。
- 按钮宽度与 Σ / A / 行内代码一致，符号面板位置与交互不变；题库表单里仍用原文字态。

### 1~6 级标题全链路
- `types.ts` 的 `BlockType` 扩展 `h5` / `h6`。
- `blocks.ts`：Markdown 导入识别 `#####` / `######`，导出写回对应井号，HTML 导出 `<h5>` / `<h6>` 并补字号样式。
- `DocOutline.tsx`：标题识别改为 `h1~h6`，新增 level-5 / level-6 缩进样式；编辑区 `.kb-be-content-h5/h6` 样式。
- 斜杠菜单补「五级标题 / 六级标题」，Ctrl/Cmd+Alt+0~6 快捷键与 Markdown 快捷输入同步扩展。

## 验证结果
- `npm run test:all` 全绿：单测（4+8+8+15+8+6 项 + 1~6 级标题往返）+ TypeScript + 构建通过，E2E **13/13**。
- 新增 `e2e-editor-toolbar.mjs` 实测：样式下拉 7 项、选三级标题后块 class 变 `kb-be-content-h3` 且文字保留、加粗产生的 `font-weight` 被清除、紧凑符号按钮弹出面板并插入 ①、保存重载后 h3 与正文仍保留。
- 新增 `test-block-headings.mjs` 验证 Markdown 导入与 HTML 导出的 h1~h6 级别不丢。
- 原有 12 组 E2E 全部保持通过，未回归。

## 改动文件
- `src/types.ts`
- `src/lib/blocks.ts`
- `src/features/knowledge/BlockEditor.tsx`
- `src/features/knowledge/DocOutline.tsx`
- `src/components/SymbolPicker.tsx`
- `src/styles/global.css`
- `scripts/test-block-headings.mjs`（新增）
- `scripts/e2e-editor-toolbar.mjs`（新增）
- `scripts/e2e-runner.mjs`、`package.json`
- `project_spec.md`、`overview.md`
