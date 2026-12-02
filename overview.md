# 本轮改动概览（2026-12-02 晚 · 右键复制粘贴改用浏览器默认）

## 需求
文档编辑器右键复制粘贴使用浏览器默认效果，不再自定义，同时保证其他功能不受影响。

## 根因
`BlockEditor` 在选区非空时对 `contextmenu` 调用 `preventDefault()`，并弹出自定义 `.kb-be-context-menu`（复制 / 剪切 / 粘贴 / 删除 / 全选本段），浏览器原生菜单因此不可达。

## 改动
- `src/features/knowledge/BlockEditor.tsx`
  - 移除编辑区 `onContextMenu` 拦截，右键不再 `preventDefault()`，浏览器原生菜单直接生效。
  - 删除自定义菜单整套实现：`contextMenu` state、关闭 effect、`contextTargetRef` 快照、`runContextAction`、`deleteSelection`、菜单 JSX 与两处浮层选择器引用。
  - 保留：跨块 Shift 选区的 document 捕获 `copy`/`cut`、块内 `onPaste` 剪贴板图片转 DataURL、键盘 Ctrl/Cmd+C/X/V、Delete 删除选中文字、空块/特殊块删除快捷键、悬停删除入口与确认框。原右键独有的「删除 / 全选本段」入口随菜单下线，由 Delete 键与 Ctrl/Cmd+A 覆盖。
- `src/styles/global.css`：删除 `.kb-be-context-menu` 及按钮 / 图标 / 快捷键 / 分隔线样式。
- `scripts/e2e-editor-outline-context.mjs`：断言 `contextmenu` 的 `defaultPrevented === false`、无 `.kb-be-context-menu` 节点，改由快捷键验证浏览器默认复制、Delete 删除、Ctrl/Cmd+V 粘贴与重载持久化。
- `project_spec.md`：更新功能说明、E2E 覆盖与验证记录。

## 验证结果
- `npm run test:all` 全绿：单测 + TypeScript + 构建通过，E2E **19/19**。
- 关键实测：右键后 `contextPrevented: false`、`customMenuCount: 0`；剪贴板拿到选中文字，Delete 与 Ctrl/Cmd+V 默认行为生效，刷新后内容保留。

## 改动文件
- `src/features/knowledge/BlockEditor.tsx`
- `src/styles/global.css`
- `scripts/e2e-editor-outline-context.mjs`
- `project_spec.md`、`overview.md`
