# 选型记录：自有域名 + GitHub 托管，能否解决 AI 能力受限问题

> 记录日期：2026-11-30
> 状态：**决策待定**（当前采用「GitHub Pages 自动跳转到 WorkBuddy 域名」的临时方案）
> 适用范围：行测工作台（本地优先、粉笔风格刷题 SPA）的部署与 AI 拆题能力选型
> 相关应用：`wbapp_6G3nteaUKurmlxHnjcgVk3`（AI 版，当前在用）；旧应用 `wbapp_jw6026ZNcqYFzU3nV4V2iA`（无 AI 能力，已停用）

---

## 1. 问题（规范表述）

**问：** 若自行购买域名并将代码托管在 GitHub（含 GitHub Pages），能否解决当前「GitHub Pages 域名下 AI 智能拆题不可用」的问题？

**答：** 不能。该限制由 WorkBuddy 服务端对 `publishableKey` 与应用专属域名的**精确 Origin 绑定**造成，与代码托管位置、域名归属无关。自有域名一旦用于直接访问并调用 WorkBuddy 免密钥模型接口，其 `Origin` 不在白名单内，请求被服务端拒绝（403）；仅当通过**真实跳转**（302）把最终访问域名切换为 WorkBuddy 应用域名时，AI 才可用。

---

## 2. 背景与既有事实

| 项 | 事实 |
|---|---|
| 现状链路 | `llm.ts` → `getCloudForLlm()` → WorkBuddy 云 SDK → 服务端 `/.cloud/llm/**`（免密钥） |
| 能力开通 | AI 能力只能在**创建应用时**声明写入。旧应用事后补声明无效（实测 403 `capability_disabled`）；新应用 `wbapp_6G3nteaUKurmlxHnjcgVk3` 创建即带 AI 能力 |
| Origin 校验 | 服务端强制精确匹配。新应用 publishableKey 只接受 `xingce-workbench-ai.app.workbuddy.host`；GitHub Pages 与自有域名均不在白名单 |
| 平台配置入口 | 无。`workbuddy_cloud_service` 工具仅 `inspect` / `activate`，无域名白名单参数；云服务技能亦无配置方法；无用户可见开关 |
| 代码内建 Key | **无**。全仓无 DeepSeek API Key、无直连第三方模型的实现，AI 100% 依赖 WorkBuddy 免密 SDK |
| 云同步 | 数据库 / 登录 / 文件存储同属 WorkBuddy 云服务，同样绑定应用域名 |
| 当前线上 | WorkBuddy 域名 AI 实测可用（`models.list()` 返回模型、真实对话 OK）；GitHub Pages 域名自动降级为规则拆题 |

---

## 3. 根因分析

问题不在「代码放在哪」，而在「AI 请求打给谁、谁校验 Origin」。

```
浏览器 Origin = 当前地址栏域名
        ↓
WorkBuddy 服务端：publishableKey ↔ 应用域名 精确匹配
        ↓
不匹配 → 403（与托管方式、域名是否自购完全无关）
```

因此：

- 代码托管 GitHub / GitHub Pages → 只改变静态文件放在哪，不改变 Origin 校验结果；
- 自购域名做静态托管 → Origin 变成自有域名，依然不在白名单；
- 唯一能通过校验的 Origin 是应用专属域名 `xingce-workbench-ai.app.workbuddy.host`。

---

## 4. 候选方案与结果

| 方案 | 做法 | 自有域名下可用 AI | 成本 | 结果 / 代价 |
|---|---|---|---|---|
| **A. 维持现状（自动跳转）** | GitHub Pages 检测域名后 302 跳到 WorkBuddy 链接 | 跳转后可用 | 0 | 已实施上线（`index.html`，提交 `415e1bf`）。入口是 github.io，最终域名变 workbuddy.host |
| **B. 自购域名 + 301/302 跳转** | 自有域名做入口，跳转到 WorkBuddy 应用 | 跳转后可用 | 域名费（年） | 与 A 本质相同，仅入口域名更好看；**不解决「自有域名下直接用 AI」** |
| **C. 自购域名 + CNAME / 反向代理** | DNS 指向 WorkBuddy，地址栏保持自有域名 | ❌ 不可用 | 域名费 | Origin 仍是自有域名 → 白名单不匹配 → 403。**等效于换个域名的 GitHub Pages，无效** |
| **D. 自建后端 + 自有 API Key** | 自有域名 + 自建后端代理 + 自有 DeepSeek Key，脱离 WorkBuddy | ✅ 可用 | 域名费 + 服务器 / Workers + API 按量费 | 真正解决；需重写 `llm.ts` / `cloud.ts`，云同步需重做或降级为本地，需自行管 Key 安全 / 限流 / 可用性 |

**关键区分：** 只有**真实跳转**（浏览器地址栏最终变为白名单域名）能让 AI 生效；CNAME / 反向代理不会改变浏览器发出的 `Origin`，因此无效。

---

## 5. 当前结论（2026-11-30）

- 采用 **方案 A**：GitHub Pages 作为入口跳转页，实际功能在 WorkBuddy 域名运行；保留 `?nojump=1` 静态版逃生口。
- 已验证：脚本 5 分支逻辑 + `test:all` 全绿；线上浏览器实测 3 场景通过；GitHub Actions 部署成功。
- **未解决：** 自有域名下直接调用 AI 仍不可行——此问题被「决策待定」搁置，待后期结合成本与自主性诉求再定。

---

## 6. 后期选型判断依据

按目标分两种，其余方案不建议考虑：

### 目标 1：只是想用自己的域名做入口，用户能用 AI 就行
→ 选 **方案 B**（自购域名 + 302 跳转）。成本低、改动小。需接受：地址栏最终显示 workbuddy.host；依赖 WorkBuddy 平台存续与免费额度。

### 目标 2：彻底自主可控，不依赖 WorkBuddy 平台
→ 选 **方案 D**（自建后端 + 自有 Key）。这是一次架构改造，不是配置调整。启动前需先完成三项评估：

1. **工作量评估**：`llm.ts` / `cloud.ts` 改造、后端代理搭建、云同步替代方案（自建数据库 / 纯本地 + GitHub 代码同步）；
2. **成本评估**：域名年费 + 托管 / 服务器（Workers 免费额度通常够用）+ 模型 API 按量费用（需按实际调用量估算）；
3. **风险评估**：API Key 保密、限流防刷、可用性保障（WorkBuddy 免密能力这些由平台承担，自建后全部自担）。

### 否决项
- **方案 C**（CNAME / 反向代理）：技术原理上无效，不要尝试。

---

## 7. 相关代码与文档位置

| 项 | 位置 |
|---|---|
| 跳转脚本 | `index.html`（`<head>` 内联 IIFE，hostname 判断 + hash 保留 + `?nojump=1`） |
| AI 调用封装 | `src/lib/llm.ts`（`probeLlm` / `structureQuestions` / 错误分类） |
| 云服务客户端 | `src/lib/cloud.ts`（`CLOUD_AVAILABLE` / `getCloudForLlm` / publishableKey） |
| 规格文档 | `project_spec.md` §2.6（index.html 要点）、§16.2（大模型能力结论）、§16.3（坑说明第 3 条） |
| 相关提交 | `c990164`（建应用开 AI）、`415e1bf`（GitHub Pages 跳转）、`740ff9e`（文档同步） |
| 在线地址 | WorkBuddy：`https://xingce-workbench-ai.app.workbuddy.host/?sharecode=QEQEGZR6PN`；GitHub Pages：`https://dolphkon.github.io/xingce-workbench/` |

---

## 8. 复核触发条件

出现以下任一情况，建议重新评估本选型：

- WorkBuddy 平台开放了应用 Origin 白名单的自定义配置入口；
- 自有 Key 的模型调用成本显著下降，或 WorkBuddy 免费额度无法满足使用量；
- 用户量增长到需要自建用户体系与数据隔离；
- 业务要求数据完全自持、不可依赖第三方平台。
