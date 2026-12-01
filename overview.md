# 本轮改动概览（2026-12-01 深夜 · PDF 书写态直接滚动 + 仅保留红色）

## 需求与症状
按截图修复 PDF 书写/批注模式下无法滑动文档的问题，要求书写状态下仍能顺畅滚动浏览，并把右侧工具栏的红/黑/蓝三种颜色精简为只有红色；书写、滚动浏览和颜色选择需互不影响。

## 根因定位
- 上一版靠「浏览 / 书写」切换滚动：手写态为让画布接收落笔，把 PDF iframe 设为 `pointer-events:none`。
- Playwright 探针实测：此时外层 `.fr-scroll` 的 `scrollHeight === clientHeight`（786px），iframe 内部被禁用、外层又没有可滚内容，两边都滚不动。
- 尝试把 iframe 撑高到 3200px 后外层可滚，但 Chrome PDF viewer 只在顶部渲染一块，下方全空白，方案不可用。

## 实现要点

### 1. PDF 改 pdf.js 逐页渲染
- 新增 `src/features/knowledge/PdfPages.tsx`：用 pdf.js 把每页渲染为普通 `<canvas>`，页面本身参与文档流，滚动容器天然拥有完整高度（6 页实测 8708px / 视口 786px）。
- 按需 `import('pdfjs-dist')` + worker `?url`，首屏主包从 1.42MB 回落到 1.06MB。
- 手写画布 absolute 覆盖整张纸：滚轮直接滚动外层容器，落笔仍在同一坐标系；阅读态与手写态共用同一套渲染，缩放仍由 `.fr-paper` 的 `zoom` 控制。

### 2. 移除浏览模式与多余颜色
- 删除 `browsing` 状态、`onBrowsingChange`、`.fr-paper-browsing` / `.fr-scroll-browsing` 及工具栏「浏览」按钮。
- `COLORS` 只保留红色 `#e54545`；历史笔迹中的黑/蓝颜色仍可正常渲染。
- 撤销、手写、擦除、清空、退出能力与右上角固定位置保持不变。

## 验证结果
- 重写 `scripts/e2e-doc-sketch.mjs`：6 页 PDF 逐页渲染、阅读态零画布、书写态滚轮前后 scrollTop（0 → 600）、滚动后仍可落笔、工具栏仅 1 个红色色块且无浏览按钮、固定位置滚动不动、切换文档与刷新后笔迹持久、Word 落笔与持久化。
- `npm run test:all` 全绿：单测 + TypeScript + 构建通过，E2E **15/15**。

## 改动文件
- `src/features/knowledge/PdfPages.tsx`（新增）
- `src/features/knowledge/FileViewer.tsx`、`src/features/knowledge/DocSketch.tsx`、`src/styles/global.css`
- `scripts/e2e-doc-sketch.mjs`
- `project_spec.md`、`overview.md`
