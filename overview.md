# 本轮改动概览（2026-12-01 晚 · 富文本编辑一致性修复）

## 需求与症状
按截图排查并修复正文/富文本模块六项缺陷：点击「清除格式」应立即生效；插入图片应正常显示；无图片时不应出现可点的图片删除图标；文档引用（插入文档）与已加载代码块应可删除；选中图片后按删除键或点删除控件应移除图片；同时不破坏现有编辑/插入/删除能力。

## 实现要点

### 1. 清除格式改为确定性 DOM 操作
- 不再依赖 WebView 下时灵时不灵的 `execCommand('removeFormat')`。
- 流程：按快照恢复选区 → `Range.extractContents()` 抽出选区片段 → `stripInlineFormat()` 拆解 `b/strong/i/em/u/s/strike/del/font/code/mark/sup/sub` 与纯样式 `span` → 移除抽取后留下的空格式壳 → 插回纯文本 → 按偏移恢复选区 → 同步写回块 HTML。
- 保留 `<a>`、`.kb-be-mention`、`.kb-be-formula`；选区被格式命令折叠时退化为清理整个块。

### 2. 图片显示与控件状态一致
- `blocks.ts` 的 `safeUrl` 保留 `attachments/pic.png` 一类相对路径（此前变 `#` 破图）；`inlineToHtml` 支持行内 Markdown `![](src)`。
- 正文 `contentEditable` 新增 `onPaste`，剪贴板图片转 DataURL 后插入，避免 WebView 粘贴空白/刷新失效。
- 独立图片块与正文内嵌图片都只在 `<img>` 真正加载成功后才显示删除/缩放控件；破图切回「重新选择本地图片 / 粘贴地址」面板，不再留下无效 ×。

### 3. 删除能力补全
- 内嵌图片包装层与独立图片 `<img>` 都可聚焦，Backspace / Delete 直接删除对应图片；点删除控件保持原行为。
- docref / code 块新增块内 `×` 删除按钮；特殊块容器、`select`、代码 `textarea`、图片 `img` 上的 Backspace / Delete 也会删除整个块，已加载内容的代码块与文档引用都能删。
- 原有空块 Backspace、`Ctrl/Cmd+Shift+Backspace`、斜杠插入、回车拆块、拖拽缩放与导出清洗不受影响。

## 验证结果
- 新增 `scripts/e2e-editor-format-delete.mjs` 覆盖全部六项缺陷：清除格式混排样式、破图无控件、有效图/粘贴图显示、docref/code 按钮与键盘删除、图片两种删除路径、Markdown 相对路径保留。
- `npm run test:all` 全绿：单测 + TypeScript + 构建通过，E2E **14/14**（原有 13 组无回归）。

## 改动文件
- `src/features/knowledge/BlockEditor.tsx`
- `src/lib/blocks.ts`
- `src/styles/global.css`
- `scripts/e2e-editor-format-delete.mjs`（新增）
- `scripts/e2e-runner.mjs`
- `project_spec.md`、`overview.md`
