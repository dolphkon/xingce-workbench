# 清除格式全量剥离 + 独立图片块删除按钮悬停

## 1. 清除格式
一次点击同时清掉两类格式，只留文字（链接与公式节点保留）：

| 类别 | 覆盖范围 |
|------|----------|
| 行内样式 | 加粗、斜体、下划线、颜色、字号等（`b/strong/i/em/u/s/font/code/span[style]`） |
| 块级样式 | 正文标题 h1~h6、有序列表、无序列表、引用 → 还原为正文段落 |

单块选区与 Cmd+A 跨块选区都生效，清完的文字与块类型重载后保持。

## 2. 独立图片块删除按钮
截图反馈的是**独立图片块**（上一轮只改了正文内嵌图片）。`.kb-be-image-tools` 改为默认 `opacity:0`，只有光标进入右上角命中区（或按钮获得焦点）才显示；用 `padding:10px` + `top/right:-6px` 扩大命中区到约 42×42px，按钮视觉位置不变。右下角缩放手柄行为不变。

## 验证
- 新增 `scripts/e2e-clear-format-all.mjs`：5 类行内样式 + 4 类块级样式 + Cmd+A 跨块 + 重载持久化
- 更新 `e2e-editor-toolbar.mjs`（清除后应为正文）与 `e2e-editor-images-outline.mjs`（独立图片块默认 0 → 整图悬停 0 → 右上角悬停 1）
- `npm run test:all` → **26/26 全绿**，typecheck + build 通过

## 交付
`project_spec.md`、总览、项目日记已同步；commit + push + rsync + 重新发布。
