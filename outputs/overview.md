# 斜杠工具列表：任意位置触发

## 需求
在文字后面输入 `/` 也能唤起工具列表；如果用户不选列表项而是继续输入文字，则立即收起弹窗，且不影响其他编辑功能。

## 实现
- `src/features/knowledge/BlockEditor.tsx` 的 `processInput` 去掉「`/` 必须是行首字符」限制：按光标前文本判定 `SlashContext`——行首为 `empty`，文字后为 `text`。
- 候选按 `contexts` 过滤：文字后只显示正文、一至六级标题、有序列表、超链接、插入图片、插入文档；仅空块可用的待办/引用/代码块/表格/分割线不出现。
- 「是否仍在选工具」只在上下文候选内按 id/name 判定，**不按 hint**：`h4` 的 hint 含数字 4，若按 hint 匹配，`24/7`、`3/4` 会被误当筛选词，菜单关不掉。
- 保留 `//`、`://` 与 `/` 后已有空格的跳过规则，URL 输入不误触发。
- 抑制逻辑加固：Esc / 点空白后继续输入（即使仍匹配标题项）持续抑制，修掉「第二个字符又把菜单弹回」的隐藏 bug；删字使 query 不再是抑制点前缀、或斜杠被删/整块清空时解除抑制。
- 文字后选中标题/有序列表走既有 `CONVERT_SLASH_TYPES` 就地转换并保留原文字；图片/文档在下方插块，超链接行内打开弹层。

## 验证
- 新增 `scripts/e2e-slash-menu.mjs` 断言：行首/文字后两套候选、筛选保留、继续输入关窗且文字光标零位移、URL 不误触发、Esc 后多字符输入不弹回、文字后选中就地转换。
- 同步更新 `e2e-enter-ordered-list.mjs`、`e2e-editor-images-outline.mjs` 中旧的「行中不弹」断言。
- `npm run test:all`：**28/28 全绿**，typecheck + build 通过。

## 交付
`project_spec.md`、工作日志、`outputs/overview.md` 已同步；按项目约定提交推送并重新发布到 GitHub Pages 与 WorkBuddy 分享链接。
