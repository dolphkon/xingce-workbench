# 本轮改动概览（2026-12-02 晚 · 修复鼠标拖拽跨块选区失效）

## 需求
修复「Shift+光标全选 / 光标移动自由选失效」的 bug，且不影响其他功能。

## 诊断结论
Playwright 逐场景复现后定位：
- `Shift+点击` 跨块（含连续点击扩展三段）与 `Shift+方向键` 扩展**本身正常**，现有 E2E 每次先普通点击重置锚点所以未暴露问题。
- 真正失效的是**按住鼠标左键从一块拖到另一块**：正向拖拽后原生与 Highlight 选区均为空，反向拖拽只选中起点块。
- 根因：跨块选区层只在 `mousedown` 记锚点，缺少 `mousemove` 拖拽扩展；浏览器在每个独立 `contenteditable` 块的边界处折叠原生选区。
- 连锁 bug：跨块拖拽后原生选区残留在起点块，紧接着在同一位置按下被浏览器解释成「拖拽已有选区」而非重新选择，导致块内拖拽也选不中文字。

## 改动
- `src/features/knowledge/BlockEditor.tsx`
  - 跨块选区 effect 内新增 `crossDragging` 标记与 document 捕获 `mousemove`：左键按住且锚点块与当前指针块不同时 `preventDefault()`，用 `crossRangeBetween` + `paintCrossSelection` 持续重建 Range/CSS Highlight；仍在锚点块则清除跨块层，交还原生选区避免双重高亮。
  - 普通 `mousedown` 时主动 `removeAllRanges()` 折叠残留选区，修复跨块拖拽后块内拖拽失效。
  - 控件、浮层、图片缩放手柄继续由 `crossIgnored` 排除；块内拖拽完全走浏览器原生。
- `scripts/e2e-cross-block-selection.mjs`
  - 从 8 组扩到 12 组：新增连续 Shift+点击扩展、正向/反向拖拽跨块、拖拽后跨块复制、块内拖拽原生选区回归。
- `project_spec.md`：新增功能说明与历史记录，更新 E2E 覆盖描述。

## 验证结果
- 单组 E2E 实测：跨块 Shift 选区、连续扩展、正反向拖拽、拖拽后复制、块内拖拽、删除与刷新持久化全部通过，页面错误 0。
- `npm run test:all` 全绿：单测 + TypeScript + 构建通过，E2E **19/19**。

## 改动文件
- `src/features/knowledge/BlockEditor.tsx`
- `scripts/e2e-cross-block-selection.mjs`
- `project_spec.md`、`overview.md`
