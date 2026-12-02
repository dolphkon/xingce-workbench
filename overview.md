# 本轮改动概览（2026-12-02 晚 · 编辑页 FlowUs 式写作视觉）

## 需求
按 FlowUs 参考图优化知识库编辑页的整体布局与写作视觉：页面布局、背景配色、字间距、行间距、字号、页边距，并保持正文段首零缩进（无「空两格」）。

## 改动
- `src/styles/global.css`
  - 新增 `--fw-*` 中性灰阶变量：暗色画布 `#191919` / 侧栏与大纲 `#1c1c1c` / 正文 `#d4d4d4` / 边框 `#2e2e2e`；浅色 `#ffffff` / `#f7f7f5` / `#37352f` / `#e9e9e7`。三栏背景统一为 FlowUs 式中性灰，去掉原蓝灰底。
  - 写作区布局：画布 760→860px、滚动区 padding `56/56/96`→`48/40/80`、标题 34→28px。
  - 正文排版：基准字号 16→15px × `font-scale`、行距 1.9→1.75、新增字间距 .15px、段距 10→6px、标题上距 24/20/16/12px；段首保持 `text-indent: 0`。
  - 作用域仅限知识库写作区，文件类平铺、题库/错题与全局其他主题色不受影响。
- `scripts/e2e-editor-typora.mjs`：断言同步为 FlowUs 参数。
- `project_spec.md`：更新配色变量、布局/排版说明与验证记录。

## 验证结果
- `npm run test:all` 全绿：单测 + TypeScript + 构建通过，E2E **19/19**。
- 关键 E2E 复核：`e2e-editor-typora` 实测字号 18 / 行距 31.5 / `textIndent: 0` / 段距 6 / 标题上距 20；`e2e-cross-block-selection`、`e2e-sidebar-collapse`、`e2e-editor-outline-context` 全过。
- 1440×820 深色主题截图与参考图对照：三栏中性深灰统一、正文顶格、行距紧凑。

## 改动文件
- `src/styles/global.css`
- `scripts/e2e-editor-typora.mjs`
- `project_spec.md`、`overview.md`
