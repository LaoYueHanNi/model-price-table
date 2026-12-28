# DR: 新增顶层 providers 注册表与模型级渠道定价覆盖

Status: implemented

## Problem

`model_pricing.json` 此前是单维 `modelId` 索引的定价表，隐含假设是“每个模型只有一套模型厂商官方定价”。但在真实生态（`dsh-token-usage`、`cc-switch-analyzer`、以及 GitHub Issue #11 提出的 `commandcode/deepseek/deepseek-v4.1-flash-fast`）中出现了两类无法用单维模型表表达的需求：

1. **原厂无公开官方价、仅由多家第三方托管商/网关/订阅渠道分别定价的模型**：例如 DeepSeek V4.1 Flash Fast（1214），DeepSeek 官方尚未发布 Fast 版统一 API 单价，而 Command Code（`\$0.16` 谷 / `\$0.32` 峰）、OpenCode Go（`\$0.30` 谷 / `\$0.60` 峰，订阅额度折算）、Vercel AI Gateway（`\$0.50`）、OpenCode Console（`\$0.60`）各自独立定价且峰谷规则各异，价差达 2–4 倍。
2. **同一模型在直连官方 provider 与带前缀路由名之间的定位断层**：在 DSH 中，记录把 `provider`（如 `opencode`、`opencode-go`、`vercel-ai-gateway`）与 `model`（如 `deepseek-v4.1-flash-fast` 或 `deepseek/deepseek-v4.1-flash-1214-fast`）分开保存；而部分聚合客户端/网关把渠道名拼在模型名里（如 `commandcode/deepseek/deepseek-v4.1-flash-fast`）。若直接将渠道前缀写死进 `modelId`，不仅会污染模型目录，还会导致 DSH 官方直连因模型名不带渠道前缀而无法命中。

同时，既有老版本消费端（尤其是 `cc-switch-analyzer` 的 Rust `CloudPricingModel`）将 `models[]` 中四项根单价反序列化为非可选 `f64`，数据契约升级必须避免令老客户端整表解析失败。

## Decision

保持单文件 `model_pricing.json` 与 **Model-first（模型为一级元素）** 建模不变，通过向后兼容字段扩展建立正交二维 `(Model × Provider)` 定价契约：

1. **顶层 `providers` 注册表**：与 `calendars` 对称的对象字典，键为规范 `providerId`（匹配 `^[a-z0-9][a-z0-9-]*$`），**命名优先严格对齐 DSH 引入的 `pi-ai` 包中的 provider 写法**（未收入 `pi-ai` 的采用社区通用小写无空格/连字符标识，如 `commandcode`）。每项包含必填 `label` 与可选 `kind`（`official` / `gateway` / `host` / `subscription`）、`aliases`（ASCII 大小写不敏感、全局唯一、无 `/` 与空白，用于归一化跨客户端拼写差异与同价订阅档位）、`url`（HTTPS 官方定价/文档链接）。
2. **模型内 `providers[]` 与 `providerOnly`**：
   - `models[]` 每条模型记录新增可选 `providers` 数组（默认 `[]`），每项含必填 `providerId`（须在顶层 `providers` 中注册、同模型内唯一）并完整复用三层定价结构（四维单价 + `dailySlots` / `contextTiers` / `timeRules`），天然支持各渠道独立的峰谷时段、节假日日历、上下文阶梯与历史调价。
   - 新增可选 `providerOnly` 布尔值（默认 `false`）：当模型尚无原厂官方价时设为 `true`，此时校验器强制要求 `providers` 非空、根四维单价全为 `0`（仅为兼容老客户端反序列化）、且根上不得定义 `dailySlots` / `contextTiers` / `timeRules`。
   - `providers[]` 不内嵌 `aliasPatterns`，模型身份与渠道身份保持正交。
3. **消费端统一二维解析规范 `resolvePricing(rawModel, rawProvider?)`**：
   - 显式 `rawProvider` 经顶层 `providers`（键与 `aliases`，忽略 ASCII 大小写）归一化为 `canonicalProvider`；未提供或未命中注册表（如采集器泛称 `"DSH"` 或用户自建代理名）时暂置空。
   - 模型识别**优先完整匹配 `rawModel`**（确保 `openrouter/free` 等本身带 `/` 的模型名绝不被拆坏）。仅当完整未命中且 `rawModel` 可按 `/` 切为多段非空片段时：若 `canonicalProvider` 仍为空且首段命中顶层 `providers`，则自动提取该 `canonicalProvider` 并以剩余片段尝试识别，仍未命中再回退最后一段（剥离 `deepseek/`、`auto/` 等路由/厂商前缀）。
   - 取价根选择：若 `canonicalProvider` 命中 `model.providers[]` 则取该渠道节点；否则若 `model.providerOnly === true` 则返回独立状态 `provider-required`（携带 `modelId` 与可用渠道列表，绝不回退根价 `0`）；否则回退模型根默认价。最终节点送入不变的三层定价引擎（`timeRules` → `contextTiers` → `dailySlots`）。
   - 下游消费端（`dsh-token-usage`、`cc-switch-analyzer`）本地覆盖按统一优先级对接：本地 `(provider, model)` 覆盖 > 本地全局 `model` 覆盖 > 云端 `(provider, model)` > 云端默认价（`providerOnly` 不回退）。
4. **校验、首批数据与官网浏览页**：
   - `model_pricing.schema.json`、`website/scripts/validate-data.mjs` 与 `tests/providers.test.cjs` 覆盖全部结构、别名防碰撞、`providerOnly` 防呆与 10 类二维解析边界测试。
   - `model_pricing.json`（v170）首批注册 `commandcode`、`opencode`、`opencode-go`、`vercel-ai-gateway`，并新增 `deepseek-v4.1-flash-fast`（`providerOnly: true`，`aliasPatterns: ["^deepseek-v4(\\.|-)?1-flash-1214-fast$"]`）及四家已核实 1214 Fast 定价（Command Code 与 OpenCode Go 工作日峰时不绑定 `cn-holidays`）。
   - `website/` 同步适配：`providerOnly` 模型不归入免费筛选、不按 `0` 排位，列表展示渠道价区间与渠道徽章，详情抽屉与试算器支持渠道切换和横向渠道比价，搜索支持直接输入带渠道前缀的路由全称。

## Alternatives considered

- **按渠道拼接前缀直接作为独立 `modelId`（如 `commandcode/deepseek/deepseek-v4.1-flash-fast`、`opencode-go/deepseek-v4.1-flash-fast`）**：会导致同一模型在 `models[]` 中裂变为大量渠道条目、重复维护 `aliasPatterns`，且 DSH 官方直连因 `model` 不带渠道前缀而无法自动命中，破坏仓库“按模型厂商组织”的定位。
- **改为 Provider-first 结构（类似 `models.dev`，顶层按 provider 各自重复维护全量 `models[]`）**：本表 95% 以上模型共用原厂官方基准价，Provider-first 会造成严重的跨渠道重复维护与版本混杂，且用户自建中转站/自定义路由名无法自然回退官方基准价。
- **另建 `model_pricing.v2.json` 并脚本派生旧 `model_pricing.json`**：虽能省略纯渠道模型的根四维单价，但需要长期维护同步脚本、双文件一致性校验并要求所有下游应用迁移云端拉取 URL。采用 `providerOnly: true` + 根价 `0` 占位可在单文件内保持全链路平滑升级，且与 `calendars` 演进方式一致。
- **在顶层 `providers` 中内置 `hosts` 域名列表以匹配用户自定义路由名**：`opencode` 与 `opencode-go` 共用 `opencode.ai` 仅路径不同，且多数多源采集端不保存请求 URL；基于 baseUrl/path 自动识别用户自定义路由更适合由 `dsh-token-usage` 插件侧在运行时完成，定价表保持纯字符串确定性匹配。
- **在 `dailySlots` 中同步引入 `timeZone` 字段支持夏令时**：当前所有收录渠道的峰时均为固定 UTC 或北京时间（无 DST），可在 `Asia/Shanghai` 下无损平移表达；暂不引入可避免迫使 Rust 消费端增加完整 IANA 时区库依赖，未来确有需要时仍可作为可选字段向后兼容追加。

## Consequences

- **单文件平滑演进与老客户端兼容**：老版 `cc-switch-analyzer` 与 `dsh-token-usage` 会静默忽略顶层 `providers`、模型内 `providers[]` 与 `providerOnly`，拉表更新零报错；使用严格 Schema（`additionalProperties: false`）的校验消费端需同步升级 Schema。
- **老客户端对 `providerOnly` 模型的退化行为**：尚未升级消费二维契约的老客户端若调用 `providerOnly: true` 的新模型，会匹配到根占位价 `0`（此前未收录时同样无费用计出）；升级到支持 `providerOnly` 与 `providers[]` 的版本后即精准按渠道计费或提示 `provider-required`。
- **长期扩展收益**：后续新增第三方托管商、聚合网关或订阅套餐（如 `qwen-token-plan-*`、`zai-coding-cn`、`amazon-bedrock`），只需在顶层 `providers` 按 `pi-ai` 规范登记并在对应模型的 `providers[]` 追加差异条目即可；若原厂日后发布官方定价，仅需关闭 `providerOnly` 并填入根单价，已有渠道条目原地保留。
