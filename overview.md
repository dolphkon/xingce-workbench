# 修复：复制后跨块高亮无法取消

## 问题
跨块选中文字后按 Ctrl/Cmd+C 复制，鼠标早已松开，蓝色高亮却一直挂着不掉。

## 根因
自绘高亮跟剪贴板事务完全脱钩。`onCopy` 只做了一件事——把文本写进 `clipboardData`，**没有任何收尾动作**。原生选区又是被主动折叠的，浏览器不会补发任何事件，所以高亮既不会自己消失，也没有代码去清它。

## 修复
`src/features/knowledge/BlockEditor.tsx` → `onCopy`

- 复制时延后一拍（`setTimeout 0`）再收尾，确保浏览器已经把选区数据取走，剪贴板内容不受影响
- 焦点仍在编辑器内时，先把原生光标折叠到选区**末段末端**，复制完可以直接接着编辑
- 然后 `clearCrossSelection()` 收回高亮
- 剪切走 `deleteCrossSelection()`，本身已含清理，直接返回
- `keydown` 捕获阶段对 Ctrl/Cmd+C 预登记 `suppressSelectionChangeRef`，防止工具栏「复制」按钮的 `mousedown` 抢在 `copy` 之前清掉高亮

## 验证
- `npx tsc --noEmit` 通过，`vite build` 成功
- `scripts/e2e-cross-block-highlight-lifecycle.mjs` 从 7 条扩到 **11 条**路径，新增：
  - 快捷键复制后高亮为空
  - 剪切后高亮为空且内容被删除
  - 收回后仍能重新拖选出高亮
- `npm run test:all` → E2E **21/21** 全绿

## 发布
- GitHub Pages：`https://dolphkon.github.io/xingce-workbench/`（commit `07d3a94`）
- WorkBuddy：`https://xingce-workbench-ai.app.workbuddy.host/?sharecode=QEQEGZR6PN`
