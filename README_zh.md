[English](README.md) | 简体中文

# model_pricing.json 编写说明

LLM 模型定价表 [`model_pricing.json`](./model_pricing.json)。

货币单位：**RMB**；单价单位：**每百万 token**。

## 定价浏览网站

在线浏览：[模型定价表](https://laoyuehanni.github.io/model-price-table/?lang=zh)。

中英文静态网站位于 [`website/`](./website/README.md)，展示四维价格、上下文阶梯、峰时时段及全部价格时期，并支持输入四项 token 按当前基础定价试算金额（忽略上下文阶梯），内置可修改的翻译和 coding 案例。网站每日时段统一使用 **Asia/Shanghai（UTC+08:00）**。根目录 JSON 仍是唯一定价来源，构建产物与依赖不提交到 Git。

在 `website/` 中执行 `npm ci`、`npm run dev` 即可本地运行。校验、构建和 GitHub Pages 发布说明见网站 README。

## 顶层结构

```json
{
  "version": 48,
  "updatedAt": 1785460200,
  "currency": "RMB",
  "usdExchangeRate": 7,
  "families": [{ "id": "gpt", "label": "GPT" }],
  "calendars": {
    "cn-holidays": {
      "label": "中国法定节假日",
      "timeZone": "Asia/Shanghai",
      "offDays": ["2026-10-01", "2026-10-02"]
    }
  },
  "providers": {
    "opencode-go": {
      "label": "OpenCode Go",
      "kind": "subscription",
      "aliases": ["opencode-go-plus", "opencode-go-teams"],
      "url": "https://opencode.ai/docs/console/go/"
    }
  },
  "models": [ /* ... */ ]
}
```

| 字段 | 说明 |
|------|------|
| `version` | 版本号，规则变更后递增，并同步更新 `updatedAt` |
| `updatedAt` | Unix 秒 |
| `currency` | 固定 `RMB` |
| `usdExchangeRate` | 美元汇率（1 美元兑人民币元），用于换算美元计价；默认 `7` |
| `families` | 可选，模型家族筛选列表 |
| `calendars` | 可选，命名节假日/例外日历映射，供 `dailySlots[].calendar` 引用 |
| `providers` | 可选，规范渠道/托管商/订阅套餐注册表，供 `models[].providers[].providerId` 引用；键名优先对齐 DSH 引入的 `pi-ai` 包写法 |
| `models` | 模型定价数组 |

### 美元计价

所有单价均以人民币元 / 百万 token 计价。`usdExchangeRate` 是美元汇率（1 美元兑人民币元），用于将同一价格换算为美元：

```
usd_price = rmb_price / usdExchangeRate
```

默认值为 `7`；汇率变化时请自行更新该值。换算同样作用于全部四项成本维度（输入、输出、缓存读取、缓存写入）。

## 模型节点

必填：`modelId` + 四维单价。

建议始终写出（无则空数组 / 空字符串）：

- `contextTiers`、`timeRules`、`dailySlots`、`aliasPatterns`、`family`（有渠道差异定价时补充 `providers` 与按需 `providerOnly`）

`aliases` 已废弃。示例保留空数组以展示兼容形式；新模型可省略该字段或写 `[]`，但不得在其中新增别名值。

```json
{
  "modelId": "example-model",
  "inputCostPerMillion": 14.0,
  "outputCostPerMillion": 84.0,
  "cacheReadCostPerMillion": 1.4,
  "cacheCreationCostPerMillion": 17.5,
  "dailySlots": [],
  "contextTiers": [],
  "timeRules": [],
  "aliases": [],
  "aliasPatterns": [],
  "family": "gpt",
  "providers": []
}
```

**缺省兼容**：未写 `dailySlots` / `contextTiers` / `timeRules` / `aliasPatterns` / `providers` 时按 `[]` 处理；未写 `providerOnly` 时按 `false` 处理。

## 模型识别：`aliases[]` 和 `aliasPatterns[]`

**`aliases` 已废弃并冻结，仅用于向后兼容。** 保留已有字段及全部已有值，不再新增、修改或删除其中的值。消费端仍须按下述优先级支持历史别名的精确匹配。新模型可省略 `aliases` 或写 `[]`。

后续所有新别名统一维护到可选的 `aliasPatterns`，其中保存已确认共享该模型完整定价规则的名称正则字符串，任意一条命中即可。单个精确名称也使用带首尾锚点、已转义字面标点的正则。两个字段都只能挂在模型根节点。

对请求中的模型名称，按以下顺序在全表范围识别：

1. 精确匹配 `modelId`。
2. 没有命中任何 `modelId`，才精确匹配 `aliases`。
3. 两个精确阶段均未命中，才匹配 `aliasPatterns`。

三个识别阶段均忽略 ASCII 字母大小写（`A-Z`/`a-z`）。精确名称比较使用 ASCII 大小写折叠，保留存储的 `modelId` 和历史 `aliases` 原值；不删除前缀或移除后缀。任一阶段命中多个模型时视为歧义错误，禁止按数组顺序挑选；多条正则命中同一个模型只算一次。无命中表示未知模型，不推测价格。识别后继续使用原有三层定价规则。

正则使用可跨语言实现的 ECMAScript 语法。存储的字符串不带分隔符或 flags；消费端编译时只传入忽略大小写的 `i` 标志，例如 `new RegExp(pattern, 'i')`（不使用 `g`、`m`、`s` 或 `u`）。必须以 `^` 开头、`$` 结尾，并要求匹配范围覆盖整个字符串（包括拒绝末尾换行）。`.`、`@` 等字面标点必须转义（JSON 中分别写成 `\\.`、`\\@`）；未转义的字面字符仅限 `[A-Za-z0-9_/:-]`。使用固定模型名和版本、分组、分支以及表达已确认可选思考级别的 `?`；禁止通配符、无界量词、前后查找、反向引用和内联 flags。消费端加载时必须编译并校验正则；非法正则属于数据校验错误，不能静默回退。

例如，下面的规则覆盖 Opus 5.5 现有的 13 条别名：

```json
{
  "modelId": "Claude-Opus-5.5",
  "aliasPatterns": [
    "^claude-opus-5-5(-(thinking-)?(low|medium|high|extra-high|xhigh|max))?$"
  ]
}
```

此片段仅展示模型识别，省略了必填价格字段。它匹配 `claude-opus-5-5-thinking-high`、`claude-opus-5-5-high`，以及 `CLAUDE-OPUS-5-5-HIGH`、`Claude-Opus-5-5-Thinking-High` 等大写或混合大小写形式，但不匹配 `claude-opus-5-5-fast`、未知版本或未知思考级别。新增名称或级别前，必须确认其定价。

**模型身份不可省略：** `fast`、`pro`、`mini` 等模型变体是模型身份的一部分，不是可移除的思考级别。普通模型正则必须拒绝这些变体。Fast 模型使用独立 `modelId`，其正则必须包含 `fast`，即使 API 将思考级别放在它前面。例如 `grok-4.7-fast-high` 和 `grok-4.7-high-fast` 都属于 `grok-4.7-fast`，不能匹配到 `grok-4.7`。禁止将 `-fast` 设为可选，或删除它后推断同价。模型身份中已有的 `max`（例如 `gpt-5.1-codex-max`）同样必须保留。

**兼容性：** 增加正则时保留已有 `modelId` 和 `aliases`。忽略未知字段的消费端可继续精确匹配；使用旧版严格 Schema（`additionalProperties: false`）的消费端必须先升级 Schema，才能加载此字段。正则回退需要消费端实现，本数据仓库不包含消费端解析器。大小写不敏感的识别同样需要消费端支持：必须同步更新精确名称比较和正则编译方式，仅刷新定价表不能改变旧解析器的行为。增删或修改正则、改变模型识别语义时，必须递增 `version` 并刷新 `updatedAt`。

## 渠道 / 订阅差异定价：`providers` 与 `providerOnly`

本表始终以**模型作为一级元素**：模型根节点表达模型身份与原厂官方默认价；当某模型在特定托管商、聚合网关或订阅套餐下存在独立定价（或原厂尚无公开官方价）时，通过顶层 `providers` 注册表与模型内 `providers[]` 表达。

### 顶层 `providers` 注册表

键名匹配 `^[a-z0-9][a-z0-9-]*$`，**优先采用 DSH 引入的 `pi-ai` 包中的 provider ID**（如 `opencode`、`opencode-go`、`vercel-ai-gateway`、`qwen-token-plan-individual-cn`、`zai-coding-cn`）；`pi-ai` 未收录的采用社区通用小写标识（如 `commandcode`）。

| 字段 | 说明 |
|------|------|
| `label` | 必填，渠道/订阅展示名（如 `Command Code`、`OpenCode Go`） |
| `kind` | 可选，计费主体分类：`official`（原厂分站）/ `gateway`（聚合网关）/ `host`（第三方推理托管）/ `subscription`（订阅套餐折算） |
| `aliases` | 可选，去重字符串数组（不含 `/` 与空白），ASCII 大小写不敏感，全局唯一且不与任何 `providerId` 冲突；用于归一化跨客户端拼写（如 `command-code` → `commandcode`）及同价订阅档位（如 `opencode-go-plus` → `opencode-go`） |
| `url` | 可选，官方定价或模型文档的 HTTPS 链接 |

### 模型内 `providers[]` 与 `providerOnly`

- **`providers[]`**：每项包含必填 `providerId`（必须已在顶层 `providers` 注册，同模型内不得重复）并完整复用三层定价结构（四维单价 + 可选 `dailySlots` / `contextTiers` / `timeRules`）。渠道节点内不放 `aliasPatterns`，模型身份与渠道身份保持正交。
- **`providerOnly`**：可选布尔值（默认 `false`）。当模型尚无原厂官方价（如 `deepseek-v4.1-flash-fast`）时设为 `true`：
  - 校验约束：`providers` 必须至少有一项；根四维单价必须全为 `0`（仅作老客户端反序列化兼容占位）；根上不得配置 `dailySlots` / `contextTiers` / `timeRules`。
  - 消费端语义：未命中任何渠道项时**不得回退根价 `0`**，必须返回独立的 `provider-required` 状态提示用户选择渠道或配置自定义定价。

### 二维解析顺序 `(rawModel, rawProvider?)`

1. **Provider 归一化**：将显式 `rawProvider` 按 ASCII 大小写折叠查询顶层 `providers`（键与 `aliases`）；未传或未命中（如采集器泛称 `"DSH"` 或自建代理名）时暂置空。
2. **模型识别与可选前缀提取**：
   - 先用完整 `rawModel` 执行全局三阶段模型识别（确保 `openrouter/free` 等自带 `/` 的模型名不被拆坏）。
   - 仅当完整名未命中且 `rawModel` 可按 `/` 切为多段非空片段时：若 `canonicalProvider` 仍为空且首段命中顶层 `providers`，自动提取该 `canonicalProvider` 并以剩余片段尝试识别；仍未命中再回退最后一段（剥离 `deepseek/`、`auto/` 等厂商/路由前缀）。
3. **定价根选择**：若 `canonicalProvider` 命中 `model.providers[]` 则取该渠道节点；否则若 `model.providerOnly === true` 返回 `provider-required`；否则回退模型根默认价。最终定价根进入下方三层定价规则。

## 三层定价（互斥命中，唯一单价）

```
1. 容器：命中 timeRules（绝对日期）→ 否则模型根
2. 节点：在容器内 resolveTier(contextTiers) → 否则容器根价
3. 峰谷：在已选节点上匹配 dailySlots → 否则该节点谷价
```

- 节点自身四维单价 = **谷价 / 其他时间**
- `dailySlots` = 该节点的峰时覆盖，**禁止**再嵌套 `contextTiers`
- 命中档位后只用该档的 `dailySlots`，不借用根峰价

## 时间区间 `timeRules[]`

| 字段 | 说明 |
|------|------|
| `label` | 展示名 |
| `startTime` / `endTime` | Unix 秒，闭区间 |
| 四维单价 | 该规则根谷价 |
| `dailySlots` | 可选，规则根峰谷 |
| `contextTiers` | 可选，规则内上下文档位（每档也可挂 `dailySlots`） |

同模型内多条 `timeRules` 的日期区间**不得重叠**。

## 上下文区间 `contextTiers[]`

| 字段 | 说明 |
|------|------|
| `threshold` | 上下文边界（tokens），`contextSize = input + cacheRead` |
| 四维单价 | 该档谷价 |
| `dailySlots` | 可选，该档峰谷 |

选档规则：`threshold <= contextSize` 的最大档。

## 峰谷 `dailySlots[]`

挂在：**模型根** / **任一 contextTier** / **任一 timeRule 根**。

```json
{
  "label": "峰时",
  "windows": [
    { "startMinute": 480, "endMinute": 720 },
    { "startMinute": 840, "endMinute": 1080 }
  ],
  "daysOfWeek": [1, 2, 3, 4, 5],
  "calendar": "cn-holidays",
  "inputCostPerMillion": 20.0,
  "outputCostPerMillion": 120.0,
  "cacheReadCostPerMillion": 2.0,
  "cacheCreationCostPerMillion": 25.0
}
```

| 字段 | 说明 |
|------|------|
| `windows[].startMinute` / `endMinute` | 当天分钟 `0..1440`，半开区间 `[start, end)` |
| `daysOfWeek` | 可选，本槽适用的 ISO 星期几：`1`=周一 … `7`=周日；缺省 = 每天 |
| `calendar` | 可选，引用顶层 `calendars` 中的日历键，对特定日期覆盖 `daysOfWeek` |
| 四维单价 | 峰时价 |

### 节假日/例外日历 `calendars`

每个日历对象结构：

| 字段 | 说明 |
|------|------|
| `label` | 可选，展示名（如 `中国法定节假日`） |
| `timeZone` | 可选，IANA 时区，默认 `Asia/Shanghai`（UTC+08:00） |
| `offDays` | 可选，去重 `YYYY-MM-DD` 日期列表；命中当日强制全天谷价（不进入峰槽，优先级最高） |
| `workDays` | 可选，去重 `YYYY-MM-DD` 日期列表；命中当日跳过 `daysOfWeek` 直接按 `windows` 判定（如未来需要调休补班峰时） |

日期匹配优先级（与 `windows` 同一时钟下取 `YYYY-MM-DD`）：

1. 命中 `calendar.offDays` → **不进入峰槽**（全天谷价）
2. 否则命中 `calendar.workDays` → **跳过 `daysOfWeek`**，按 `windows` 匹配
3. 否则回退到 `daysOfWeek`（缺省 = 每天）+ `windows`

约束：

- 同一价格节点内，可能在同一日期生效的槽位（`daysOfWeek` 有交集，或通过 `calendar.workDays` 同日生效）其 windows **不得重叠**
- 每个 `dailySlots[].calendar` 引用的键必须存在于顶层 `calendars` 中；`offDays` / `workDays` 内日期须为合法公历日且两者不得有交集
- 不支持单窗口跨午夜（拆成两段，如 `22:00-24:00` + `00:00-02:00`）
- 未写 `daysOfWeek` 的槽位按每天生效；星期几与 `windows` 使用同一时钟
- 空数组 = 该节点全天谷价
- **向后兼容**：不识别 `calendar` 字段的旧消费端自动退化为仅按 `daysOfWeek` 判断；DeepSeek 的非工作日免峰规则仅填写 `offDays`（周六、周日无论是否调休均保持全天谷价）

分钟换算：`08:00 → 480`，`12:00 → 720`，`14:00 → 840`，`18:00 → 1080`。

## 最全示例（时间 + 上下文 + 峰谷）

精简结构示例如下：

```json
{
  "modelId": "gpt-5.6-terra",
  "inputCostPerMillion": 14.0,
  "outputCostPerMillion": 84.0,
  "cacheReadCostPerMillion": 1.4,
  "cacheCreationCostPerMillion": 17.5,
  "dailySlots": [{ "label": "模型根-峰时", "windows": [{ "startMinute": 480, "endMinute": 720 }], "daysOfWeek": [1, 2, 3, 4, 5], "inputCostPerMillion": 16.0, "outputCostPerMillion": 96.0, "cacheReadCostPerMillion": 1.6, "cacheCreationCostPerMillion": 20.0 }],
  "contextTiers": [{
    "threshold": 128000,
    "inputCostPerMillion": 28.0,
    "outputCostPerMillion": 168.0,
    "cacheReadCostPerMillion": 2.8,
    "cacheCreationCostPerMillion": 35.0,
    "dailySlots": [{ "label": "模型128K-峰时", "windows": [{ "startMinute": 480, "endMinute": 720 }], "inputCostPerMillion": 32.0, "outputCostPerMillion": 192.0, "cacheReadCostPerMillion": 3.2, "cacheCreationCostPerMillion": 40.0 }]
  }],
  "timeRules": [{
    "label": "原价",
    "startTime": 0,
    "endTime": 1769875199,
    "inputCostPerMillion": 17.5,
    "outputCostPerMillion": 105.0,
    "cacheReadCostPerMillion": 1.75,
    "cacheCreationCostPerMillion": 21.875,
    "dailySlots": [{ "label": "原价根-峰时", "windows": [{ "startMinute": 480, "endMinute": 720 }, { "startMinute": 840, "endMinute": 1080 }], "inputCostPerMillion": 20.0, "outputCostPerMillion": 120.0, "cacheReadCostPerMillion": 2.0, "cacheCreationCostPerMillion": 25.0 }],
    "contextTiers": [{
      "threshold": 128000,
      "inputCostPerMillion": 35.0,
      "outputCostPerMillion": 210.0,
      "cacheReadCostPerMillion": 3.5,
      "cacheCreationCostPerMillion": 43.75,
      "dailySlots": [{ "label": "原价128K-峰时", "windows": [{ "startMinute": 480, "endMinute": 720 }, { "startMinute": 840, "endMinute": 1080 }], "inputCostPerMillion": 40.0, "outputCostPerMillion": 240.0, "cacheReadCostPerMillion": 4.0, "cacheCreationCostPerMillion": 50.0 }]
    }]
  }],
  "aliases": [],
  "aliasPatterns": ["^gpt-5\\.6-terra(-(low|medium|high))?$"],
  "family": "gpt"
}
```

此示例将 `gpt-5.6-terra` 和 `GPT-5.6-TERRA-HIGH` 识别为同一个模型；`i` 标志由消费端传入，JSON 不新增 flags 字段。

## 编写建议

1. 新模型写全建议字段（含空 `dailySlots: []` 和 `aliasPatterns: []`），便于 diff 与审阅；已废弃的 `aliases` 可省略或为空数组
2. 存量模型可不补 `dailySlots`，按缺省空数组处理
3. 需要长期峰谷时，用长区间 `timeRules`（如 `startTime: 0`）承载，不必只靠模型根
4. 仅部分星期生效的峰谷（如周末全天谷价）用槽位上的 `daysOfWeek` 表达，如 `[1, 2, 3, 4, 5]`；此前"每天峰谷"的历史期用专门的 `timeRules` 还原
5. 修改后递增 `version` 与 `updatedAt`
6. 保留历史 `aliases` 不变，后续所有新别名名称统一维护到 `aliasPatterns`
