# 本轮改动概览（2026-12-02 下午 · 正文跨块自由选区）

## 需求
正文支持「光标 + Shift」任意位置自由选择文段内容（含跨块），且不影响其他功能。

## 问题根因
每块是独立 `contenteditable`（独立 editing host），浏览器原生选区到块边界即折叠：Shift+点击跨块、Shift+方向键跨块都选不中。手动跨 host Range 塞进原生 selection 后，`selection.toString()` 只返回焦点所在块，无法直接复用。

## 方案（安全优先，零改动触输入链路）
- 保留每块独立 host，不动 DOM 结构、不动块内原生选区。
- 新增跨块选区层：`mousedown` 记锚点；Shift 点击另一块时拦截浏览器折叠，用 `caretRangeFromPoint` + 文档序构造有序 Range。
- `CSS Custom Highlight`（浅蓝底+下划线，跟随主题）呈现完整跨块视觉；不塞进原生 selection，避免浏览器截断。
- Shift+方向键按全局文本流逐字符扩展焦点端。
- 复制/剪切在捕获阶段用完整 `range.toString()` 写剪贴板；删除逐文本节点求交集分别删，绕开跨 host 只删首块的问题，再派发 `input` 走既有链路落盘。

## 验证结果
- 新增 `scripts/e2e-cross-block-selection.mjs`：块内原生 Shift、正/反向跨块点击、Shift+方向键扩展、跨块复制、跨块删除、刷新持久化、滚动稳定 8 组断言全过。
- 截图确认三段文字高亮连续清晰。
- `npm run test:all` 全绿：单测 + TypeScript + 构建通过，E2E **18/18**，PDF 手写、桌面侧栏、移动端知识库、编辑器格式与图片全部回归通过。

## 改动文件
- `src/features/knowledge/BlockEditor.tsx`
- `src/styles/global.css`
- `scripts/e2e-cross-block-selection.mjs`、`scripts/e2e-runner.mjs`
- `project_spec.md`、`overview.md`
