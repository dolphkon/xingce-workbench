# 本轮改动概览（2026-12-02 深夜 · 跨块选区重写为元素级几何方案）

## 需求
用户第三次反馈同一问题：**所有跨段选区都失效**（按住拖选跨段落、Shift+点击跨段落、从标题/文档外选到正文、Shift+方向键 / Ctrl+A），现象是「完全选不中、没有高亮、光标跳文末」。要求检查文档编辑模块代码，用更优的方案解决，不能影响其他功能。

## 根因（这次是真根因）
本编辑器的**每个块是独立的 `contenteditable` editing host**。浏览器的原生 `Selection` / 拖拽扩展**无法跨 editing host 稳定存在**——在独立的 Chrome 里勉强能用（所以前两轮 E2E 全绿），但在 WorkBuddy 内嵌 WebView 中会在块边界直接折叠，于是「先依赖原生、再读取结果」这条路根本走不通。前两轮（接管 mousemove、Highlight API 兜底）都建立在「原生已给出正确选区」的假设上，所以修不动。

## 方案：完全自建选区，不碰原生 caret
- **端点模型**：`type CrossPoint = { blockId: string; offset: number }` —— 块 id + 块内可见字符偏移，彻底脱离跨 host 的原生 caret。
- **几何工具层**：`blockEditRoot / crossBlockEls / blockTextNodes / blockTextLength / blockPointAt / offsetAtClientX`（行盒合并 + 字符偏移二分）/ `lineRectsOf / blockBand / offsetInBlock / pointAtCoords / comparePoints / rangeSegments`，把任意 (x, y) 精确映射为块内偏移，并把端点区间拆成「每块一个子 Range」。
- **拖拽状态机** `idle → pending → dragging`：mousedown 只记锚点；移动超过 **3px 且已跨块**才升级为拖拽，升级瞬间锁住原生选区（`documentElement` 的 `userSelect / webkitUserSelect = none`），抬手还原；指针退回锚点块则清空跨块选区并降级，交还原生。
- **绘制双路径**：Highlight API 可用走 `CSS.highlights`；缺失时用 `.kb-cross-overlay > .kb-cross-mark` 绝对定位覆盖层，且**按每块子 Range 分别绘制**（跨 host 的整体 Range 会多出横跨块间的包围盒矩形，导致块间出现色带）。
- **Shift+点击 / Shift+方向键**：块内**直接放行原生**（保住块内 Shift 选区、工具栏、图片拖拽），只有 `willLeaveBlock()` 预判越界时才接管；`adoptNativeSelection()` 从原生选区实时升级为跨块端点；左右按全文字符流 ±1，上下按相邻块行几何定位。
- **光标归位**：`syncNativeCaret` 把原生光标折叠到焦点端，消除「光标跳文末」的观感。
- **复制/剪切/删除**沿 `rangeSegments` 逐块执行；只有真正 `spansBlocks` 时才拦截 Enter/Backspace/Delete，避免吞掉图片/代码/文档引用等特殊块的删除快捷键。
- `shiftSettled` 标记防止 Shift 扩展后的 mouseup 误清选区；无 Highlight 时 `onScroll` 重绘覆盖层跟随。

## 修复过程中一并解决的 4 处回归
1. `rangeSegments` 用 `startOffset >= endOffset` 把「整块选中」丢弃 → 改为 `>`。
2. Shift+点击在块内也被接管，折叠原生选区导致块内 Shift 选区、工具栏失效 → 块内直接放行。
3. 方向键基准取自已清空的 `crossAnchorRef` → 改为 `adoptNativeSelection()` 实时升级。
4. 块内残留跨块选区时 `onKeyDown` 误执行 `deleteCrossSelection` 并 `stopPropagation`，吞掉特殊块 Backspace → 只有 `spansBlocks` 才拦截。

## 验证结果
- `e2e-cross-block-selection.mjs`（12 组断言）：正向/反向拖拽、连续 Shift+点击、块内 Shift+方向键越界扩展、跨块复制、删除与重载持久化、块内拖拽原生选区、滚动稳定 —— 全绿。
- `e2e-cross-block-no-highlight.mjs`（禁用 CSS Highlight API）：覆盖层全路径 —— 全绿。
- `e2e-enter-ordered-list.mjs` / `e2e-editor-format-delete.mjs` / `e2e-editor-placeholder.mjs`：回归通过。
- `npx tsc --noEmit` 无错误，`npm run build` 成功，`npm run test:all` **E2E 20/20** 全绿。

## 已发布
- GitHub Pages：`https://dolphkon.github.io/xingce-workbench/`（commit `136f0d3`）
- WorkBuddy：`https://xingce-workbench-ai.app.workbuddy.host/?sharecode=QEQEGZR6PN`
