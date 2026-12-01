# 本轮改动概览（2026-12-01 晚 · 手写 PDF 与阅读器交互精简）

## 需求与症状
按截图优化手写 PDF：手写态正文无法滚动；右侧笔工具框位于视口中部遮挡书写；独立全屏入口多余；页面仍有面包屑/删除等冗余 UI；文件右键菜单含白板/副本/查找/收藏与「在访达中显示」；文档行悬停显示重命名与三点按钮。要求保持原有书写与浏览能力不受影响。

## 实现要点

### 1. 手写态可滚动、工具箱固定右上角
- `DocSketch` 工具箱首位新增「浏览 / 书写」切换。`browsing=true` 时画布 `pointer-events:none`、PDF iframe `pointer-events:auto`，滚轮与滚动条拖动恢复正常；点「书写」或任意画笔/颜色立刻回到落笔，笔迹继续写入。
- `.ds-tools` 改为 `position:fixed; right:18px; top:118px`，低于阅读器工具栏底边、右间距 18px，滚动时不动；窄屏改为 `top:72px`。

### 2. 取消全屏，左侧面板折叠占满
- 移除 `DocWorkspace` 的沉浸 state、`?read=1` 深链、顶部「全屏阅读」按钮、整块 `.kb-immersive` DOM 与 Esc/body overflow 处理；`FileReader` 移除 `onFullscreen/fullscreenLabel`。
- 复用左侧面板开合（`.fw-side-toggle` / `.fw-side-restore`，状态写 `xingce-kb-sidebar`）：折叠后侧栏宽度 0、正文宽度从 1192px 增至 1456px，刷新保持；重新展开恢复 264px。

### 3. 清理 UI 与文件菜单
- 文件类文档不再渲染 `.fw-doc-header`（面包屑 + 删除），仅保留阅读器工具栏：缩放、手写切换、下载。
- 右键菜单移除「新建白板 / 创建副本 / 在文件夹中查找 / 收藏」；「在访达中显示」改为「下载」，文件类直接下载原始 `fileData`，文本文档导出 Markdown。
- 文档行移除悬停「重命名 / 更多操作」按钮；重命名/删除仍可右键调用。相关收藏/范围查找状态与 UI 一并清理。

## 验证结果
- `e2e-doc-sketch.mjs` 新增浏览模式 hit-test、滚轮滚动与工具箱右上角断言，原有笔迹/Word/切换/重载回归保持。
- `e2e-editor-immersive.mjs` 由 `e2e-sidebar-collapse.mjs` 取代：验证全屏入口清零、侧栏折叠占满与持久化、折叠态单编辑器 + 大纲 + 超链接持久化。
- `e2e-sidebar-tree.mjs` 更新菜单项集合与文档行无操作按钮断言。
- `npm run test:all` 全绿：单测 + TypeScript + 构建通过，E2E **14/14**。

## 改动文件
- `src/features/knowledge/FileViewer.tsx`
- `src/features/knowledge/DocSketch.tsx`
- `src/features/knowledge/DocWorkspace.tsx`
- `src/features/knowledge/KnowledgePage.tsx`
- `src/styles/global.css`
- `scripts/e2e-doc-sketch.mjs`、`scripts/e2e-sidebar-tree.mjs`
- `scripts/e2e-sidebar-collapse.mjs`（新增）、`scripts/e2e-runner.mjs`
- `project_spec.md`、`overview.md`
