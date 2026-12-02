# 本轮改动概览（2026-12-02 晚 · 正文段落顶格）

## 需求
知识库文档编辑功能优化正文段落格式：取消正文默认两个空格（首行缩进 2em）的限制，段落改为顶格排版，同时保持段落区分与阅读节奏。

## 改动
- `src/styles/global.css`：`.fw-doc-canvas .kb-be-text .kb-be-content` 的 `text-indent: 2em` 改为 `0`；新增 `.kb-be-text + .kb-be-text { margin-top: 10px }`，用相邻正文块间距替代缩进来区分段落。标题、列表、代码块、大纲与文件类平铺阅读不受影响。
- `scripts/e2e-editor-typora.mjs`：断言由「缩进 ≥1.8em」改为「`textIndent === 0` + `textGap >= 8`」，种子新增第二个正文块以覆盖段间距， locator 取 `.first()` 避免多段落严格模式冲突。
- `scripts/e2e-cross-block-selection.mjs`：拖选坐标由字符中心改为外侧边缘，修复段落顶格后首尾字符被浏览器吸附到相邻边界导致的漏选。
- `scripts/e2e-sidebar-collapse.mjs`、`scripts/e2e-editor-outline-context.mjs`：同步更新选区起点注释。
- `project_spec.md`：更新正文排版说明、功能状态与历史记录。

## 验证结果
- `npm run test:all` 全绿：单测 + TypeScript + 构建通过，E2E **19/19**。
- 单项复核：`e2e-editor-typora` 实测 `textIndent: 0` / `textGap: 10` / `blockGap: 3` / `headingGap: 22`，编辑与保存重载正常；`e2e-cross-block-selection` 跨块复制、删除与重载持久化全过。

## 改动文件
- `src/styles/global.css`
- `scripts/e2e-editor-typora.mjs`、`scripts/e2e-cross-block-selection.mjs`、`scripts/e2e-sidebar-collapse.mjs`、`scripts/e2e-editor-outline-context.mjs`
- `project_spec.md`、`overview.md`
