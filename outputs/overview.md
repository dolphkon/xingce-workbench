# 插入文档统一入口

## 需求
优化「插入文档」，支持插入本地文件、在线文件，或输入 @ 引用项目文件栏的文档；且不影响其他功能。

## 实现
- 斜杠「插入文档」不再创建只有一个下拉框的 `docref` 块，改为创建 `attachment` 块并自动打开弹窗；历史 `docref` 块的渲染与删除完整保留。
- 弹窗三个 tab：
  - **本地文件**：多选上传，FileReader 转 DataURL 存当前文档，无大小限制
  - **在线文件**：URL + 显示名称，自动补 `https://`，点击新标签打开
  - **@引用文档**：输入 `@` 或标题片段过滤 `docs + fileDocs`（去重），点选写入 `DocAttachment.docId`，正文呈现为 `📄 文档名`，点击在应用内跳转到目标文档
- 三种来源可共存于同一附件块，右键仍可删除单项；Markdown/HTML 导出带 `docId` 的引用为可点击链接。
- 正文里手动输入 `@` 的行内 chip 提及保持不变，与新入口互不干扰。

## 不影响其他功能的保障
- 历史 `docref` 块渲染分支保留（旧文档照常显示/删除）
- `e2e-editor-attach.mjs` tab 断言同步为三个
- `e2e-editor-placeholder.mjs` 插入文档后先关弹窗再验证空白点击

## 验证
- 新增 `scripts/e2e-insert-document.mjs`（4 组：斜杠入口、@引用过滤与应用内跳转、文件类文档引用、三来源共存与持久化）
- `npm run test:all` → **28/28 全绿**，typecheck + build 通过

## 交付
`project_spec.md`、总览、项目日记已同步；commit + push + rsync + 重新发布。
