# 超链接「点插入无反应」加固

## 问题
用户截图显示弹层已打开、URL 输入框已有内容，但点击「插入」按钮无反应。headless Chrome 中所有打开/提交路径均正常，判断为 WorkBuddy 内嵌 WebView 特有时序：点击按钮会让输入框 blur → `selectionchange` 改写状态，且 `onChange` 可能滞后于真实 DOM 值。

## 加固三处
1. **按钮保焦**：「插入」「取消」加 `onMouseDown={e => e.preventDefault()}`，提交前不让输入框失焦，选区快照不被 blur 引发的 selectionchange 改写。
2. **DOM 兜底读值**：`applyLink` 提交时除读 React state，还从 `.kb-be-popover input` 的真实 value 取 href/label；href 为空时聚焦输入框，不再静默关弹层。
3. **选区恢复兜底**：`restoreSelection(true)` 失败时，用打开弹层时的快照偏移量 + `pointAtOffset` 在最新 DOM 上重建 Range；仍失败才关闭弹层，杜绝 `if (!blockId) return` 的静默分支。

## 验证
- `e2e-link-insert.mjs` 扩充到 6 组，新增「点按钮提交」与「绕过 React onChange 直改 input.value 后点按钮仍生效」
- `npm run test:all` → **27/27 全绿**，typecheck + build 通过

## 交付
`project_spec.md`、总览已同步；commit + push + rsync + 重新发布。
