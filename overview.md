# 本轮改动概览（2026-12-02 下午 · 复制粘贴触发光标跳转的彻底修复）

## 需求
用户反馈上一轮修复后，复制粘贴时仍会触发「光标和页面自动跳到底部正文空白」。要求彻底解决，不再出现漏网场景。

## 为什么上一轮没修干净
上一轮用 `click` 事件 + 目标/位移/选区启发式来区分「真实点击空白」和「拖选/拖拽合成 click」。但浏览器在拖选、图片拖拽、剪贴板快捷键、右键菜单等场景都会把 click 派发到 mousedown 与 mouseup 的共同祖先（`.kb-be-editor` / `.fw-doc-canvas`），场景枚举永远补不完；同时修复后的空白点击仍会 `scrollIntoView` 把文末块拉进视口，仍可表现为跳到底部。

## 彻底修复
1. **改事件源头**：移除滚动容器上的 `click` 监听，只在 `mousedown` 时处理真实空白按下；任何合成 click 都不再触碰焦点逻辑。
2. **编辑器内禁止焦点滚动**：`focusBlock` 默认 `preventScroll=true`；`focusTrailingBlock()` 去掉 `scrollIntoView`，只移动光标、绝不改变 `scrollTop`。
3. **剪贴板保护**：`document` 捕获 `copy`/`cut`/`paste`，事件处理期间忽略空白落焦点，挡住 WebView 可能补发的鼠标事件。
4. **补齐排除项**：右键菜单 `.kb-be-context-menu` 加入浮层排除；链接输入的焦点跳转也改为 `preventScroll`。

## 验证结果
- `scripts/e2e-selection-stability.mjs` 扩展：新增键盘复制、剪切、复制后点击另一块再粘贴，全部断言 `scrollTop` 不变；空白点击新增「页面不滚动」断言。
- 原有场景继续覆盖：块内/跨块/中部反向拖选、标题内与拖出、内嵌图片缩放拖拽、真实空白点击落光标并可输入。
- `npm run test:all` 全绿：单测 + TypeScript + 构建通过，E2E **17/17**（PDF 手写、桌面侧栏、移动端知识库、编辑器格式与图片全部回归通过）。

## 改动文件
- `src/features/knowledge/BlockEditor.tsx`
- `scripts/e2e-selection-stability.mjs`
- `project_spec.md`、`overview.md`
