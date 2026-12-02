# 本轮改动概览（2026-12-02 晚 · WorkBuddy WebView 跨段选区彻底修复）

## 需求
上一轮「鼠标拖拽跨块」修复无效：Shift+点击、拖拽、方向键、Ctrl+A、标题到正文**所有跨段选区都失效**，且现象是**完全无高亮 + 光标跳文末**。

## 根因（复现确认）
在 Playwright 里注入 `CSS.highlights = undefined` 后完美复现用户现象。WorkBuddy 内嵌 WebView **缺失 CSS Custom Highlight API**，而此前跨块选区的视觉**唯一来源**就是 `CSS.highlights.set()`——代码拦了浏览器原生选区，却没画出任何替代高亮，所以表现为「什么都没发生」。独立 Chrome 有该 API，所以 19 组 E2E 全绿却掩盖了问题。

## 改动
- `src/features/knowledge/BlockEditor.tsx`
  - `paintCrossSelection` 改双路径：API 可用仍走 CSS Highlight；不可用则按 `Range.getClientRects()` 在滚动容器内画绝对定位覆盖层（`.kb-cross-overlay > .kb-cross-mark`），逐行矩形高亮，跟随滚动重绘，不写原生 selection、不改 DOM。
  - Ctrl/Cmd+A 在编辑器内改为跨块全选全文（原生只能选当前块）。
  - 保留上轮的 mousemove 拖拽扩展与残留选区清理。
- `src/styles/global.css`：滚动容器加 `position:relative`；新增覆盖层样式（浅色蓝底 + 下划线，深色对应，pointer-events 透传）。
- `scripts/e2e-cross-block-no-highlight.mjs`（新增并接入 runner，20 组）：禁用 CSS Highlight API 后验证覆盖层高亮、连续 Shift 扩展、方向键扩展、Ctrl+A 全选、正反向拖拽、复制、滚动跟随、删除与重载持久化。
- `project_spec.md`、`e2e-runner.mjs`：同步功能说明、E2E 清单与历史记录。

## 验证结果
- 无 API 环境专项 E2E：Shift 点击 2 块高亮、拖拽 4 块高亮、连续扩展 2→4、方向键 2→4、Ctrl+A 4 块全选、剪贴板含完整三段文本、滚动跟随、删除与重载持久化全部通过，页面错误 0。
- `npm run test:all` 全绿：单测 + TypeScript + 构建通过，E2E **20/20**。

## 改动文件
- `src/features/knowledge/BlockEditor.tsx`、`src/styles/global.css`
- `scripts/e2e-cross-block-no-highlight.mjs`（新增）、`scripts/e2e-runner.mjs`
- `project_spec.md`、`overview.md`
