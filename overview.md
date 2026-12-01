# 本轮改动概览（2026-12-01 23:30 · 手写工具栏入槽 + PDF/手写流畅性）

## 需求
1. 按截图把右侧书写工具栏移到红框标注位置。
2. PDF 文档加载与手写都要流畅不卡顿，现有书写/滚动/编辑/删除能力不受影响，并自测验证。

## 定位结论
- 工具栏旧位置 `right:18px`，红框槽位在其左侧约 109 CSS px、垂直基本齐平，目标定位为 `right:126px`。
- 卡顿源一：`PdfPages` 一次性渲染全部页面才显示，几十页文档首屏等待久、显存占用高。
- 卡顿源二：`DocSketch` 用整篇文档高度的 canvas，24 页时 backing store 达 1400 万像素；且每帧 `getBoundingClientRect`、抬笔全量重绘历史笔迹。

## 实现要点

### 1. 工具栏移入红框槽位
- `.ds-tools` 由 `right:18px` 改为 `right:126px`，`top:118px` / 窄屏 `top:72px` 不变。
- 手写态右侧预留宽度 `176px → 220px`，保证工具栏落在 PDF 页面右侧空白区而不压正文。
- 按钮组成不变：撤销 / 手写 / 擦除 / 仅红色 / 清空 / 退出。

### 2. PDF 逐页懒渲染
- `PdfPages.tsx` 先取每页尺寸建立 `.fr-pdf-page` 占位槽，滚动高度立即可用；再用 `IntersectionObserver`（rootMargin 720px）只渲染视口前后各一页。
- 渲染队列最多 2 个并发任务，单页 canvas 像素上限 400 万；卸载时取消在途任务并释放 PDF 文档。
- 24 页实测：首屏 388ms 出现全部 24 个槽位、仅渲染 3 页；滚到中部补渲染至 8 页，滚动始终完整。

### 3. 手写画布性能优化
- 画布 backing store 总像素封顶 600 万（DPR + 面积双限制，保底 0.48）。
- `pointerdown` 缓存 `DOMRect` 供 `pointermove` 复用，避免每帧强制布局。
- 过滤小于 0.75px 的采样抖动，点数与 localStorage 体积下降。
- 正常抬笔不再全量重绘，仅尺寸变化/撤销/清空/加载时重绘；增量绘制保证笔迹即时可见。

## 验证结果
- `scripts/e2e-doc-sketch.mjs` 新增并验证：24 页懒渲染与滚动补渲染、长文档画布像素上限、工具栏右间距 110~145px 且不压纸张、6 页阅读态只渲染部分页面；原有书写态滚动、滚动后落笔、单色工具栏、Word 持久化全部保留。
- 高频落笔自测：5 笔 × 120 次 move 共 605 点，14ms 完成、零 long task，笔迹即时落盘。
- 截图确认：工具栏位于 PDF 页面右侧空白槽位，无遮挡。
- `npm run test:all` 全绿：单测 + TypeScript + 构建通过，E2E **15/15**。

## 改动文件
- `src/features/knowledge/PdfPages.tsx`、`src/features/knowledge/DocSketch.tsx`、`src/styles/global.css`
- `scripts/e2e-doc-sketch.mjs`
- `project_spec.md`、`overview.md`
