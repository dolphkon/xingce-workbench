# 本轮改动概览（2026-11-30 22:20）：插入文件弹窗

## 需求
按参考截图改造编辑器的「插入文件」：深色弹窗、上传 / 引用文件双 tab、去除文件大小限制；既支持本地上传，也支持插入在线文档。

## 改动内容

### 1. 新的插入文件弹窗
- 原内联小面板改为居中深色 `.kb-be-attach-modal`：顶部「上传 / 引用文件」双 tab（选中灰底）、分隔线、蓝色整行「选择文件(支持多选)」按钮。
- 不显示「单个文件不超过 2MB / 升级上传更大文件」等限制文案，代码也不做大小拦截。
- 斜杠菜单新增第 16 项「插入文件」（`attachment`）；空白块就地转换、文字后在下方插入，都会自动展开弹窗。已有附件的块也可再次点「＋ 添加文件」继续追加。
- Esc、点遮罩、关闭按钮均可取消；空块取消仍交回父级转回文本块。

### 2. 两种插入方式
- **本地上传**：多选文件经 `FileReader` 转 DataURL 存入 `DocAttachment`，点击文件名仍在应用内阅读。
- **引用在线文档**：输入链接（自动补 `https://`）+ 可选显示名称（缺省取域名），写入新增的 `DocAttachment.url`；下方保留知识库已有文件类文档的引用列表。在线文档附件标记「在线文档」，点击新标签打开。

### 3. 数据模型与导出
- `DocAttachment` 新增可选 `url`，历史附件数据完全兼容。
- `blocksToMarkdown` 把在线文档附件导出为 `[名称](url)`；`blocksToHtml` 导出为带 `target="_blank" rel="noreferrer"` 的 `<a>`；本地附件维持原行为，不落 DataURL 副本。

## 验证
- `npm run build`：通过。
- `npm run test:refine`：全部用例通过。
- `npm run test:e2e`：**8/8 全绿**。
- 新增 `scripts/e2e-editor-attach.mjs`：断言弹窗配色为 `rgb(47,47,47)`、tab 文案、无大小限制文案、在线文档插入与标题/标识、本地上传追加、Ctrl/Cmd+S 保存后重载两类附件均持久化。

## 变更文件
- `src/types.ts`、`src/lib/blocks.ts`
- `src/features/knowledge/BlockEditor.tsx`、`src/styles/global.css`
- `scripts/e2e-editor-attach.mjs`（新增）、`scripts/e2e-runner.mjs`
- `project_spec.md`、`.workbuddy/memory/2026-11-30.md`
