# DR: 新增顶层 calendars 与峰槽 calendar 引用以支持法定节假日闲时

Status: implemented

## Problem

DeepSeek V4 系列（`deepseek-v4-flash`、`deepseek-v4-flash-vision-exp`、`deepseek-v4.1-flash`、`deepseek-v4-pro`）的工作日峰谷定价此前仅用 `dailySlots[].daysOfWeek: [1, 2, 3, 4, 5]` 表达“周一至周五峰时、周末全天闲时”，无法表达**法定节假日（落在周一至周五）全天闲时**的规则。结果国庆、春节、五一等法定节假日期间，所有消费端（含官网浏览页和 `dsh-token-usage` 插件）都会在 09:00–12:00 / 14:00–18:00 误按峰价计费。

DeepSeek 的实际口径为：**仅法定节假日免峰**——法定节假日全天闲时，且周六、周日无论是否属于调休补班日一律保持全天闲时。

## Decision

1. **Schema 扩展**：在 `model_pricing.schema.json` 顶层新增可选 `calendars` 字典（键匹配 `^[a-z0-9-]+$`），每项包含可选 `label`、`timeZone`（默认 `Asia/Shanghai`）、`offDays`（去重 `YYYY-MM-DD` 数组）与 `workDays`（去重 `YYYY-MM-DD` 数组）；同时在 `definitions.dailySlot` 新增可选 `calendar` 字符串引用顶层键。
2. **日期匹配优先级**：在 `Asia/Shanghai`（或日历指定时区）下取当日 `YYYY-MM-DD`，按 `offDays`（强制全天谷价，最高优先级）> `workDays`（跳过 `daysOfWeek` 直接按 `windows` 判定，留作未来调休补班需要）> `daysOfWeek`（缺省每天）判定。
3. **数据与校验**：
   - 在 `model_pricing.json`（v151）顶层新增 `calendars["cn-holidays"]`，录入国务院办公厅公布的 2026 年（33 天）与 2027 年（29 天）共 62 个法定放假日期至 `offDays`，不填 `workDays`（确保调休周六日保持全天谷价）；
   - 将 4 个 DeepSeek V4 系模型的 7 处工作日高峰槽位全部绑定 `"calendar": "cn-holidays"`（不改变早期“每日峰谷期”历史槽位，也不改变非工作日口径的 `ernie-5.5-flash`）；
   - `website/scripts/validate-data.mjs` 与新增的 `tests/calendars.test.cjs` 严格校验日期公历合法性、`offDays`/`workDays` 不相交、`dailySlots[].calendar` 引用存在，以及结合 `workDays` 后的槽位重叠；
   - `website/` 计算逻辑与规则表 UI 透传 `calendars`，在槽位条件处附注“法定节假日除外 / excl. public holidays”。

## Alternatives considered

- **把节假日拆成每逢节假日就新增一条 `timeRules` 覆盖**：每年 7 个节假日需要给 4 个模型各写 7 条绝对时间段，两年就要重复近 60 条规则，极难维护且严重污染历史时期列表。
- **在每个 `dailySlot` 内部直接内联 `excludeDates` 数组**：4 个模型共 7 处工作日峰槽需要重复拷贝 62 个日期共 400+ 行，未来跨年更新极易漏改。顶层 `calendars` 单点维护、槽位按 key 引用彻底消除重复。
- **把调休补班周六日也写进 `cn-holidays.workDays`**：不符合 DeepSeek 实际规则（周六日一律闲时）。但 Schema 仍保留可选 `workDays`，以便未来其他厂商需要“按法定工作日/调休补班”时无需再次改动 Schema。

## Consequences

- **向后兼容**：不识别 `calendar` 字段的旧消费端会自动忽略并回退到 `daysOfWeek`；使用严格 Schema（`additionalProperties: false`）的消费端需同步升级 Schema 后再消费 v151+。
- **持续维护成本**：每年国务院公布次年放假安排后，在 `calendars["cn-holidays"].offDays` 追加一年日期并递增 `version`、`updatedAt` 即可，所有引用该日历的模型自动生效。
- **换来**：DeepSeek 法定节假日与周末全天闲时口径在定价表源头得到单一、可验证、可复用的表达。
