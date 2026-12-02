# 本轮改动概览（2026-12-02 中午 · 反向拖选光标跳底部修复）

## 需求
修复正文或标题「从末到始」鼠标拖选后抬起，光标与页面偶发自动跳到文末正文空白的问题；拖拽图片或点击某些区域也会复现。需检测各种场景并修复，不影响现有功能。

## 根因
用 Playwright 事件探针定位：跨块反向拖选时 `mousedown` 在块 A、`mouseup` 在块 B，浏览器把 `click` 派发到共同祖先 `.kb-be-editor`；标题拖到正文外抬起时共同祖先是 `.fw-doc-canvas`。这些合成 click 被「点击正文空白落光标」监听误判为空白点击，调用 `focusTrailingBlock()` → `focusBlock()` 的裸 `el.focus()`，WebView 自动滚动到文末空块。

## 修复要点
1. `focusBlock(id, preventScroll=false)`：支持 `focus({preventScroll})`；空白点击路径改为 `focus({preventScroll:true})` + `scrollIntoView({block:'nearest'})`，只在目标块不可见时做最小滚动，不再猛甩到文末。
2. 滚动容器 `mousedown` 记录按下目标与坐标；`click` 只有满足「目标与按下目标一致、位移 ≤4px、选区已折叠」才认定为真实空白点击，跨元素拖选/拖拽产生的合成 click 一律忽略。
3. 标题 `<input>` 内选区、图片缩放手柄拖拽、中部滚动位置拖选均走同一套保护，不改变滚动位置。

## 验证结果
- 新增 `scripts/e2e-selection-stability.mjs` 并接入 runner（17 组）：块内反向拖选、跨块反向拖选、文档中部反向拖选、标题内反向拖选、标题拖出到正文、内嵌图片缩放拖拽，全部断言 `scrollTop` 不变且选区保留；另验证真实空白点击仍能落光标并直接输入。
- `npm run test:all` 全绿：单测 + TypeScript + 构建通过，E2E **17/17**（PDF 手写、桌面侧栏、移动端知识库、编辑器格式与图片全部回归通过）。
- 事件探针复验：修复前跨块拖选 `scrollTop 0 → 209`（文档底部），修复后各场景均保持 0 / 原滚动位置。

## 改动文件
- `src/features/knowledge/BlockEditor.tsx`
- `scripts/e2e-selection-stability.mjs`（新增）、`scripts/e2e-runner.mjs`
- `project_spec.md`、`overview.md`
