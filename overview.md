# 本轮改动概览（2026-12-02 下午 · 回车逻辑与斜杠有序列表）

## 需求
按 Word 文字处理逻辑优化回车：列表续项、空项退出、标题后转正文、选区回车替换选中文字；斜杠工具列表新增「有序列表」；不影响已有功能。

## 改动
- `handleEnter` 在拆分前对非折叠 Range 执行 `deleteContents()`，把选区折叠到替换点——修复选中文字后回车内容重复，与 Word「回车替换选区」一致。
- 跨块 Shift 选区的捕获监听把 `Enter` 与 `Backspace`/`Delete` 同等处理：替换整段跨块选中内容，避免只在焦点块拆分。
- 斜杠工具列表恢复「有序列表」：空白块直接转换为编号项；文字后就地转换当前段落（`CONVERT_SLASH_TYPES` 加入 `number`），编号继续按连续序列派生，自定义序号与导出能力不变。
- 既有行为保持不变：列表空项回车退出、光标居中拆分、标题后新正文、`Shift+Enter` 软换行、输入法组合输入不误触发、选区/滚动稳定与右键菜单。

## 验证结果
- 新增 `scripts/e2e-enter-ordered-list.mjs`：斜杠筛选与转换、`1./2./3.` 续号、空项退出转正文、标题回车、选区替换无重复、软换行同块持久化、文字后就地转换、选区回车 `scrollTop` 不变、保存重载，10 组断言全过。
- `e2e-editor-outline-context.mjs` 断言由「斜杠无有序列表」改为「斜杠含有序列表」。
- 截图确认工具列表项与连续编号视觉正常，无错位遮挡。
- `npm run test:all` 全绿：单测 + TypeScript + 构建通过，E2E **19/19**，PDF 手写、桌面侧栏、移动端知识库、跨块选区、编辑器格式与图片全部回归通过。

## 改动文件
- `src/features/knowledge/BlockEditor.tsx`
- `scripts/e2e-enter-ordered-list.mjs`、`scripts/e2e-editor-outline-context.mjs`、`scripts/e2e-runner.mjs`
- `project_spec.md`、`overview.md`
