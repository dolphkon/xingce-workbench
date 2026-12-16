# P0 图片 Storage 外置改造

## 需求与结论
把题目/材料大图从同步 payload 与 localStorage 里搬到 WorkBuddy 云对象存储，payload 只留短引用，根治「base64 撑爆 localStorage 5MB 配额 → 有题无图」「同步包体积大」「iPad 单 HTML 十几 MB 首屏慢」。**不自建后端、不重构数据层**——云 SDK 已提供 `auth/database/storage/llm` 四件套，AI 能力绑定当前域名，换后端会直接丢失。

## 改动清单

| 链路 | 文件 | 做法 |
|---|---|---|
| 引用协议 | `src/lib/imageRef.ts`（新） | `images:string[]` 类型不变，新增第三态 `cloud://users/<uid>/images/<16位内容hash>.<ext>`；与 `data:`、`http(s)/blob` 共存。内容 hash 去重/幂等，uid 白名单清洗防路径注入 |
| 服务层 | `src/lib/imageStore.ts`（新） | `storeImage`（上传+失败回退）、`resolveImage`（`storage.download()` 鉴权下载→blob URL，缓存/并发去重/失败冷却）、`deleteImages`、引用计数 release、`migrateAllImages` |
| 展示层 | `src/lib/useImageSrc.ts`（新）、`QuestionImages.tsx`、`ImageLightbox.tsx` | 统一 hook 三态透传；表单/刷题/知识库所有调用方零改动；灯箱下载链接同步改用解析后地址 |
| 上传 | `src/lib/image.ts`、`MistakeForm/MotherForm/QuestionBankPage` | 新增 `compressAndStore`（压缩后外置）；OCR 仍用 `fileToDataUrl` 原图，识别质量不变 |
| 删除 | `src/lib/db.ts` | `collectCloudRefs` 全字段扫描 + 删除后 `gcOrphanImages` 扫描全库，只回收无引用孤儿，避免共享图误删 |
| 同步兼容 | `src/lib/syncSource.ts`、`src/lib/db.ts` | `hasRealImage` 认 dataURL + cloud://，防外置后被误判无图反复重推；`stripHeavyImages` 只剥 dataURL、保留 cloud 指针 |
| 配置/迁移 UI | `src/components/ImageStoragePanel.tsx`（新）、`Layout.tsx`、`global.css` | 设置面板「存储」区：开关（秒级回滚）+「迁移存量图片到云端」按钮 |
| iPad | `public/ipad-app.html` | `imageHtml` 对 cloud:// 渲染占位，MutationObserver + SDK `download()` 转 blob URL 填充。**同源修复**：源码 iPad HTML 此前是退化版（缺手写等 8 类功能），已从发布目录完整版同步回源码并重施垫片，8 类 iPad 测试全部转绿，避免发布时用退化版覆盖线上导致功能回退 |

## 回退与兼容
- 未登录 / 开关关闭 / 非发布域名（GitHub Pages）：`storeImage` 原样返回 dataURL，行为与改造前完全一致，零数据丢失。
- 存量 dataURL 不强制迁移，读取层原样支持；点「迁移」可按需批量外置，幂等可重复执行。
- 关闭开关只影响新上传，旧 `cloud://` 引用始终能被读取（回滚安全）。

## 验证要点（真机/浏览器）
1. **纯函数**：`scripts/test-image-ref.mjs` 覆盖内容寻址跨设备稳定、路径注入防护、三态识别、dataURL↔Blob 往返、跨字段引用收集。
2. **本地模式回归**：`CLOUD_AVAILABLE=false`（localhost/GitHub Pages）下录入带图错题 → 图片正常显示、存的是 dataURL、OCR 正常 —— 与改造前一致。
3. **发布域名上传**：微信登录后录入一张图 → localStorage 里 `images` 变成 `cloud://...`（不再是 base64）；跨设备登录同账号 30s 内同步后图片正常显示。
4. **签名过期**：不做 signed URL，全程 `download()`；验证长时间停留（>60s）后图片仍显示，无裂图。
5. **内存生命周期**：反复切页/开关灯箱，DevTools Memory 中 blob URL 数量稳定、无持续上涨（resolve/release 成对）。
6. **删除回收**：删除一道带图错题，若同图被其它题引用则其它题图片仍显示；全库无引用时 Storage 对象被清理。
7. **回滚**：关闭「图片云存储」后新图为 dataURL，已外置的旧图仍正常显示。
8. **iPad**：发布域名打开 `ipad-app.html`，云端 payload 里的 cloud:// 图片经 MutationObserver 异步填充，无裂图。

自动化验证结果：
- `npm run test:refine` **全绿**（含新增 `test-image-ref`、修复后的 `test-upsert-conflict`、全部 iPad 测试、题库种子 34/34）。
- `npm run test:blocks` **全绿**；`npm run build`（含 typecheck）**通过**。
- `npm run test:e2e` 39 个串行用例中 29 通过、10 失败。经 **HEAD 基线对比**（git worktree 干净副本，不含本轮任何改动）证明：这 10 个失败在基线上逐字段一致地复现（含 `lineHeadAfterHome:0`、多处 `locator.click Timeout 30s`、`材料首行缩进`），属历史遗留测试债务，与本轮 P0 改造无关——本轮只改图片展示/上传/同步逻辑，未触及这些用例覆盖的功能域。

## 已知边界
- 富文本内嵌图（`materialHtml` / 知识库 block 里的 `<img src=data:>` 在 contentEditable 内）P0 保持 dataURL 不外置（innerHTML 双向转换风险高、占比小）。
- 跨设备删除：只回收本地全库无引用的孤儿对象；另一设备若仍引用同 hash 图且缓存被清，理论上无法从已删 Storage 恢复（内容 hash 去重下极低频，接受该权衡）。
