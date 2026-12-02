# 内嵌图片删除按钮：仅右上角悬停显示

## 需求
截图反馈：正文插入的图片右上角删除图标默认隐藏不显示，光标放到右上角区域时才显示。此前只要鼠标落在图片任意位置，删除图标就会出现。

## 改动
- `src/styles/global.css`：`.kb-inline-img-bar` 去掉 `.kb-inline-img:hover` 整图触发，改为仅 `.kb-inline-img-bar:hover` / `:focus-within` 显形。
- `padding:10px` + `top/right:-6px`：把右上角命中区扩大到约 42×42px，按钮视觉位置仍距图片边 4px，不改变截图中的排版。
- 独立图片块 `.kb-be-image-tools` 保持常显；右下角缩放手柄行为不变。

## 验证
- `e2e-editor-images-outline.mjs` 增加「整图中心悬停仍 `opacity:0`」断言，保留「右上角悬停 `opacity:1`」断言。
- `npm run test:all` → **25/25 全绿**，typecheck + build 通过。

## 交付
- `project_spec.md`、总览、项目日记已同步；commit + push + rsync + 重新发布。
