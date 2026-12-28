# model-price-table — AI Agent Guide

This repository maintains **`model_pricing.json`**, a machine-readable pricing table for LLM models. Schema compatibility is a hard requirement: never rename fields, change value types, or alter rule semantics.

## Reference documents
- [`README.md`](./README.md) — full English schema specification
- [`README_zh.md`](./README_zh.md) — identical specification in Chinese

## Repository rules
1. `model_pricing.json` is the **only source of truth** for model pricing.
2. Currency: **RMB**. Unit price: **per million tokens**.
3. Top-level fields: `version` (int), `updatedAt` (Unix seconds), `currency` (`"RMB"`), `usdExchangeRate` (number, RMB per USD, default `7`, used for USD-denominated pricing), optional `families`, optional `calendars` (named holiday/exception calendars), optional `providers` (canonical provider/channel/subscription registry), and `models` (array of model entries).
4. Every model entry requires `modelId` plus the four cost fields:
   - `inputCostPerMillion`
   - `outputCostPerMillion`
   - `cacheReadCostPerMillion`
   - `cacheCreationCostPerMillion`
5. Optional per model: `dailySlots`, `contextTiers`, `timeRules`, `aliases`, `aliasPatterns`, `family`, `providerOnly`, `providers`.
6. All JSON must parse and strictly match the documented shape (exact field names, casing, and types).

## Model identification (before pricing)
- Resolve across the entire table: exact `modelId`, then exact `aliases`, then optional `aliasPatterns` regex fallback. All three stages ignore ASCII letter case (A-Z/a-z); preserve stored IDs/aliases and do not strip prefixes or suffixes. Compare exact names with ASCII case folding; compile regex patterns with the ECMAScript i flag (no other flags).
- `aliases` is deprecated and frozen for backward compatibility: preserve existing fields and all values unchanged; do not add, update, or delete values. New models may omit it or use `[]`. Maintain all new alias names exclusively in `aliasPatterns`, using anchored escaped literal patterns for single exact names. Consumers must continue historical exact-alias matching.
- `aliasPatterns` is an optional array of unique, non-empty regex strings on the model root; omitted means `[]`. Any pattern can match; multiple patterns for one model count as one match.
- Require `^` and `$`, no delimiters or flags in stored strings (the consumer supplies i), and a match spanning the entire input (reject trailing newlines). Use portable ECMAScript literals (bare characters limited to `[A-Za-z0-9_/:-]`; escape other punctuation such as `@`, JSON `\\@`), grouping, alternation, and optional `?` components; prohibit wildcards, unbounded quantifiers, lookarounds, backreferences, and inline flags. Invalid patterns are validation errors.
- Multiple models matching at the same stage are an ambiguity error; never resolve by array order. Unknown names have no inferred price. After identification, apply the existing three-layer pricing rules.
- `fast`, `pro`, `mini`, and other identity components are mandatory parts of distinct model IDs, not reasoning levels. Ordinary-model patterns must reject these variants; Fast-model patterns must require `fast`, including names with effort before `fast`. Preserve identity components such as `max` in `gpt-5.1-codex-max`.
- Only group names confirmed to share the entire pricing rules. Retain existing IDs and aliases. Old strict-schema consumers must update their schema; regex fallback requires consumer support.

## Provider / channel / subscription pricing (`providers` + `providerOnly`)
- Top-level `providers` is an optional dictionary keyed by canonical `providerId` (`^[a-z0-9][a-z0-9-]*$`). **Prefer exact provider IDs from the `pi-ai` package used by DSH** (e.g. `opencode`, `opencode-go`, `vercel-ai-gateway`, `qwen-token-plan-individual-cn`, `zai-coding-cn`); for providers absent from `pi-ai`, use the established lowercase community slug (e.g. `commandcode`).
- Each top-level provider entry requires `label` and accepts optional `kind` (`official` | `gateway` | `host` | `subscription`), `aliases` (ASCII case-insensitive exact strings without `/` or whitespace, globally unique across all provider IDs and aliases), and `url` (`https://...`).
- Model-level `providers[]` holds per-provider pricing overrides. Each item carries `providerId` (must exist in top-level `providers`, unique within the model) plus the full three-layer pricing structure (`inputCostPerMillion`, `outputCostPerMillion`, `cacheReadCostPerMillion`, `cacheCreationCostPerMillion`, optional `dailySlots`, `contextTiers`, `timeRules`). Never put `aliasPatterns` inside `providers[]`.
- When a model has no official vendor pricing yet (e.g. `deepseek-v4.1-flash-fast`), set `"providerOnly": true`, keep all four root cost fields at `0` for older-consumer compatibility, leave root `dailySlots`/`contextTiers`/`timeRules` empty, and define at least one entry in `providers[]`. New consumers must never fall back to root `0` when `providerOnly` is `true` and instead return `provider-required`.
- Consumer resolution order for `(rawModel, rawProvider?)`: normalize explicit `rawProvider` via top-level `providers` (keys + `aliases`, ASCII case-insensitive); resolve full `rawModel` first (so `openrouter/free` stays intact); only if unmatched and `rawModel` contains `/`, extract a leading registered provider segment when explicit `rawProvider` was absent/unregistered and fall back to the remaining name then final segment; select `model.providers[]` match if present, else `provider-required` when `providerOnly: true`, else model root, then evaluate the three-layer rules unchanged.

## Pricing rules (three layers, mutually exclusive — exactly one price wins)
1. **Container** — match `timeRules` (absolute Unix date ranges); else use the model root.
2. **Node** — inside the container, resolve `contextTiers` (pick the largest tier with `threshold <= contextSize`, where `contextSize = input + cacheRead`); else use the container root price.
3. **Peak/off-peak** — on the chosen node, match `dailySlots`; else use that node's off-peak price.

Constraints:
- A node's own four prices are its **off-peak / other-time** price.
- `dailySlots` is the node's peak-time override and **must not** nest another `contextTiers`.
- Once a tier matches, only that tier's `dailySlots` apply (never borrow the root peak price).
- `dailySlots.windows[]` use minutes of day `0..1440`, half-open interval `[start, end)`; windows within one pricing node must not overlap; a window may not cross midnight (split into two). A slot may carry optional `daysOfWeek` (ISO `1`=Monday … `7`=Sunday; omitted = every day) and optional `calendar` (referencing a key in top-level `calendars`). Date matching precedence in `Asia/Shanghai` (or the calendar's `timeZone`): `calendar.offDays` forces all-day off-peak > `calendar.workDays` bypasses `daysOfWeek` > `daysOfWeek`. Every `dailySlots[].calendar` key must exist in `calendars`; every date in `offDays`/`workDays` must be a valid Gregorian `YYYY-MM-DD`; `offDays` and `workDays` within one calendar must be disjoint; slots that can apply on the same date must not have overlapping windows.
- `dailySlots` may attach to: model root, any `contextTier`, or any `timeRule` root.
- Multiple `timeRules` in the same model must not have overlapping date ranges.

## Authoring rules
1. **New models**: write every recommended field, including empty arrays (`"dailySlots": []`, `"contextTiers": []`, `"timeRules": []`, `"aliasPatterns": []`) for clean diffs.
2. **Existing models**: `dailySlots` may be omitted (defaults to an empty array).
3. **Never invent prices.** Only set values you can attribute to a reliable source; otherwise state that data is missing and ask.
4. Keep `modelId` stable and deprecated `aliases` frozen. Add new aliases only through `aliasPatterns`, grouping names confirmed to share the entire pricing rules. Avoid duplicate `modelId`s.
5. When conventions change, keep the full example JSON in `README.md` / `README_zh.md` in sync.

## Update / release checklist
1. Refresh `updatedAt` to the current Unix time in seconds on every data change. Bump `version` (increment the integer) **only when the change can affect pricing resolution** — consumers use `version` to decide whether to re-fetch the table:
   - **Must bump**: adding/removing/renaming a `modelId`; adding/removing `aliases`; adding/removing/changing `aliasPatterns`; changing any of the four cost fields; adding/removing/changing `contextTiers`, `timeRules`, `dailySlots`, `calendars`, `providers` (top-level keys/`aliases` or model-level entries), or `providerOnly`; changing `usdExchangeRate`; changing model-identification semantics such as case sensitivity.
   - **May skip bump** (refresh `updatedAt` only): changes that cannot affect which price a request resolves to, e.g. display-only fields such as `families[].label`, `providers.<id>.label`/`url`/`kind`, or a model's `family` value/rename.
2. Validate the JSON: parses cleanly, matches the schema, all ranges/types correct. Compile patterns, check all known IDs/aliases for case-insensitive collisions and cross-model matches, and run `node --test tests/alias_patterns.test.cjs tests/calendars.test.cjs tests/providers.test.cjs` plus `npm --prefix website run check && npm --prefix website test`.
3. If pricing semantics changed, update this guide and the README specs (both languages) plus the full example.
4. Commit with a focused message, e.g.:
   - `pricing: add Model-X`
   - `pricing: update output price of Model-Y`
   - `docs: ...`

## Interaction conventions
- This is a **data repository**: be precise and minimal, change only what is asked.
- Before adding or updating a model, find the existing entry and diff against the new values.
- When data is ambiguous or missing, ask instead of guessing.

非平凡变更须在同一个提交里新增或更新 docs/decisions/ 下的决策记录，规范见 docs/decisions/README.md

豁免：简单新增或更新模型定价属于机械性数据编辑，**不写决策记录**。典型场景——新增一个模型的条目、按官方口径调整四项单价、补齐该模型的 `aliasPatterns`、刷新 `version`/`updatedAt`，以及配套的测试用例。判断依据是"是否改变本仓库的规则、契约或工具链"，而不是"改动行数多寡"；只有动到这些时才需要决策记录。
