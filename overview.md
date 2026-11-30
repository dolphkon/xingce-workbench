# 文档草稿笔记与固定工具栏修复概览

## 本次完成
- **草稿笔记不显示（根因）**：`DocSketch` 的 `resizeRafRef` 在 effect 清理时取消 rAF 但没有清零，StrictMode 二次挂载 / 文档切换后 `scheduleRedraw` 误判「已有调度」，画布永远停在默认 300×150。笔迹 JSON 能存盘但画不出来。现在清理时清零，并在 effect 内 `resize()` 后无条件重绘，重载后笔迹正确回填。
- **底部区域作为文档内容**：为可手写的 PDF/Word 在原文之后追加 `.fr-draft-note`（白底横线纸 + 「草稿笔记」标签），与原文同处 `.fr-paper`；同时把 `.fw-main.flat-file/.kb-immersive-file .fr-paper:has(.fr-frame)` 的 `height:100%` 改为 `min-height:100%; height:auto`，修复笔记区溢出纸张落到灰色滚动背景上的问题。
- **工具栏固定**：`.ds-tools` 从 `sticky + float` 改为 `position:fixed; right:18px; top:96px`，滚动时位置不变；手写态 `.fr-scroll-sketching` 预留 176px 右侧空间，不遮挡正文。窄屏移到底部并预留底部内边距。

## 验证
- `npm run test:refine`：8 + 15 项全过。
- `npm run build`：通过。
- `npm run test:e2e`：7/7 全绿；新增 `e2e-doc-sketch.mjs` 覆盖画布尺寸、笔迹落盘/刷新回填、笔记区归属与颜色、工具栏固定及滚动不位移。

## 文件
- `src/features/knowledge/DocSketch.tsx`：rAF 句柄清理与初次重绘。
- `src/features/knowledge/FileViewer.tsx`：草稿笔记区、手写态滚动容器类名。
- `src/styles/global.css`：草稿笔记样式、纸张高度修正、工具栏固定与留白。
- `scripts/e2e-doc-sketch.mjs`、`scripts/e2e-runner.mjs`：新增专项回归。
- `project_spec.md`：规格、验证与提交记录同步。
