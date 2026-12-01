# 本轮改动概览（2026-12-01 深夜 · 文档页仿 Typora 排版）

## 需求与症状
按截图优化文档编辑页：标题需要居中显示；红框中的面包屑「项目更新」、保存状态与「输入 / 唤出块命令」提示属于不必要显示；正文排版要仿 Typora，文字开头与段落之间保持合理间距。

## 实现要点

### 1. 标题居中、冗余信息清零
- 移除文本文档顶部 `.fw-doc-header` 整块（面包屑、左对齐标题、保存状态、快捷键提示）和 KnowledgePage 底部 `.fw-statusbar`（内容块数 / 更新时间 / 快捷键提示）。
- 标题输入移入 `.fw-doc-canvas` 首行，`text-align:center`，自动保存与 Ctrl/Cmd+S 不变。
- 删除文档与腾讯文档入口移到标题行右侧，仅悬停/聚焦时显现；删除确认框与左侧右键菜单删除保持可用。

### 2. 正文仿 Typora 排版
- `.fw-doc-scroll` 上下左右 56px 页边距；`.fw-doc-canvas` 最大宽度 720px → 760px；编辑器左右 18px 内边距。
- 基准字号 15px → 16px（继续乘全局 `--font-scale`），正文行距 1.85 → 1.9。
- 普通文字段落首行缩进 2em，块之间 3~4px 留白，h1~h6 按级别增加上方留白；列表、代码块、图片、大纲与手写 PDF 阅读器不受影响。

## 验证结果
- 新增 `scripts/e2e-editor-typora.mjs`：标题居中且在画布内、冗余元素计数为 0、字号/行距/缩进/块间距符合预期、标题与正文编辑重载持久化、悬停删除入口与确认框可用。
- 修正 `e2e-editor-outline-context.mjs`、`e2e-sidebar-collapse.mjs`：首行缩进后拖拽选字的起点改为按实际 `text-indent` 计算。
- `npm run test:all` 全绿：单测 + TypeScript + 构建通过，E2E **15/15**。

## 改动文件
- `src/features/knowledge/DocWorkspace.tsx`
- `src/features/knowledge/KnowledgePage.tsx`
- `src/styles/global.css`
- `scripts/e2e-editor-typora.mjs`（新增）、`scripts/e2e-editor-outline-context.mjs`、`scripts/e2e-sidebar-collapse.mjs`、`scripts/e2e-runner.mjs`
- `project_spec.md`、`overview.md`
