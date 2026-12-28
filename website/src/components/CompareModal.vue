<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import AppIcon from './AppIcon.vue';
import { familyColor } from '../lib/families.ts';
import { activeContainer, compactPriceText, contextNodes, costFields, priceText } from '../lib/pricing.ts';
import type { CostField, Currency, Language, Model, PricingCalendar, PricingRoot, ProviderMeta, TimeRule } from '../lib/pricing.ts';
import { estimateCost } from '../lib/calculator.ts';
import type { TokenUsage } from '../lib/calculator.ts';
import { ruleLabel, text } from '../lib/i18n.ts';

const props = defineProps<{
  open: boolean;
  models: Model[];
  familyName: (model: Model) => string | undefined;
  usage?: TokenUsage;
  calendars?: Record<string, PricingCalendar>;
  providers?: Record<string, ProviderMeta>;
  language: Language;
  currency: Currency;
  rate: number;
  now: number;
  exact: boolean;
}>();

const emit = defineEmits<{
  close: [];
  remove: [modelId: string];
  inspect: [modelId: string];
}>();

const dialogEl = ref<HTMLDialogElement>();
const t = (key: Parameters<typeof text>[1]) => text(props.language, key);
const fmt = (value: number) => props.exact ? priceText(value, props.currency, props.rate) : compactPriceText(value, props.currency, props.rate);
const fieldKeys = ['input', 'output', 'cacheRead', 'cacheCreation'] as const;
const dotClasses = ['bucket-dot-input', 'bucket-dot-output', 'bucket-dot-cache-read', 'bucket-dot-cache-write'] as const;

watch(() => props.open, isOpen => {
  if (isOpen) {
    if (!dialogEl.value?.open) dialogEl.value?.showModal();
  } else {
    if (dialogEl.value?.open) dialogEl.value?.close();
  }
});

const items = computed(() =>
  props.models.map(model => {
    let source: PricingRoot = model;
    let providerLabel = t('officialDefault');
    if (model.providerOnly && model.providers?.length) {
      let best = model.providers[0]!;
      let bestScore = Infinity;
      for (const entry of model.providers) {
        const score = props.usage
          ? estimateCost(entry, props.usage, props.now, props.calendars).total
          : contextNodes(activeContainer(entry, props.now))[0]!.node.inputCostPerMillion;
        if (score < bestScore) {
          bestScore = score;
          best = entry;
        }
      }
      source = best;
      providerLabel = props.providers?.[best.providerId]?.label ?? best.providerId;
    }
    const container = activeContainer(source, props.now);
    const bands = contextNodes(container);
    const baseNode = bands[0]!.node;
    const estimate = props.usage ? estimateCost(source, props.usage, props.now, props.calendars) : undefined;
    const hasPeak = bands.some(b => b.node.dailySlots?.length);
    const periodLabel = 'label' in container ? ruleLabel((container as TimeRule).label, props.language) : t('basePeriod');
    return { model, bands, baseNode, estimate, hasPeak, periodLabel, providerLabel };
  })
);

const hasAnyProvider = computed(() => items.value.some(item => Boolean(item.model.providers?.length)));

function minForField(field: CostField) {
  if (!items.value.length) return Infinity;
  return Math.min(...items.value.map(item => item.baseNode[field]));
}

const minEstimate = computed(() => {
  const totals = items.value.map(item => item.estimate?.total).filter((v): v is number => v !== undefined);
  return totals.length ? Math.min(...totals) : undefined;
});

function ratioLabel(total: number) {
  const min = minEstimate.value;
  if (min === undefined) return '';
  if (total === min) return t('compareCheapest');
  if (min === 0) return '';
  const ratio = total / min;
  return `×${ratio < 10 ? ratio.toFixed(2) : ratio.toFixed(1)}`;
}

function onBackdropClick(event: MouseEvent) {
  if (event.target !== dialogEl.value) return;
  const bounds = dialogEl.value.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) {
    emit('close');
  }
}
</script>

<template>
  <dialog
    ref="dialogEl"
    class="geek-dialog compare-dialog"
    aria-labelledby="compare-dialog-title"
    @close="emit('close')"
    @click="onBackdropClick"
  >
    <div class="dialog-head">
      <div>
        <h3 id="compare-dialog-title">{{ t('compareTitle') }}</h3>
        <p class="dialog-sub">{{ t('compareSubtitle') }}</p>
      </div>
      <button type="button" class="dialog-close" :aria-label="t('closeDetails')" @click="emit('close')">
        <AppIcon name="close" />
      </button>
    </div>

    <div v-if="items.length" class="compare-scroll">
      <table class="compare-table">
        <thead>
          <tr>
            <th scope="col" class="compare-metric-col">{{ t('unit') }}: {{ currency }} / 1M</th>
            <th v-for="item in items" :key="item.model.modelId" scope="col" class="compare-model-col">
              <div class="compare-col-head">
                <span
                  class="family-pill"
                  :style="{ '--fam-dark': familyColor(item.model.family).color, '--fam-light': familyColor(item.model.family).lightColor }"
                >
                  <i class="family-dot" aria-hidden="true"></i>
                  {{ familyName(item.model) }}
                </span>
                <button
                  type="button"
                  class="icon-btn-sm"
                  :title="`${t('compareRemove')} ${item.model.modelId}`"
                  :aria-label="`${t('compareRemove')} ${item.model.modelId}`"
                  @click="emit('remove', item.model.modelId)"
                >
                  <AppIcon name="close" />
                </button>
              </div>
              <button type="button" class="compare-model-link" @click="emit('inspect', item.model.modelId)">
                {{ item.model.modelId }}
              </button>
            </th>
          </tr>
        </thead>

        <tbody>
          <tr v-if="usage" class="compare-highlight-row">
            <th scope="row">
              <strong>{{ t('compareRowEstimate') }}</strong>
              <small>{{ currency }} / {{ t('perUsage') }}</small>
            </th>
            <td v-for="item in items" :key="item.model.modelId" class="numeric">
              <template v-if="item.estimate">
                <div class="compare-est-val" :class="{ cheapest: item.estimate.total === minEstimate }" :title="priceText(item.estimate.total, currency, rate)">
                  {{ currency === 'RMB' ? '¥' : '$' }}{{ fmt(item.estimate.total) }}
                </div>
                <span v-if="ratioLabel(item.estimate.total)" class="ratio-pill" :class="{ cheapest: item.estimate.total === minEstimate }">
                  {{ ratioLabel(item.estimate.total) }}
                </span>
              </template>
              <template v-else>—</template>
            </td>
          </tr>

          <tr v-for="(field, idx) in costFields" :key="field">
            <th scope="row">
              <span class="item-with-dot">
                <i class="bucket-dot" :class="dotClasses[idx]" aria-hidden="true"></i>
                {{ t(fieldKeys[idx]!) }}
              </span>
            </th>
            <td
              v-for="item in items"
              :key="item.model.modelId"
              class="numeric"
              :class="{ cheapest: items.length > 1 && item.baseNode[field] === minForField(field) }"
              :title="priceText(item.baseNode[field], currency, rate)"
            >
              <span class="mono-val">{{ fmt(item.baseNode[field]) }}</span>
              <span v-if="items.length > 1 && item.baseNode[field] === minForField(field)" class="min-dot" :title="t('compareCheapest')"></span>
            </td>
          </tr>

          <tr v-if="hasAnyProvider">
            <th scope="row">{{ t('compareRowProvider') }}</th>
            <td v-for="item in items" :key="item.model.modelId">
              <span class="rule-badge" :class="item.model.providerOnly ? 'badge-provider' : ''">{{ item.providerLabel }}</span>
            </td>
          </tr>

          <tr>
            <th scope="row">{{ t('compareRowTiers') }}</th>
            <td v-for="item in items" :key="item.model.modelId">
              <span v-if="item.bands.length > 1" class="rule-badge badge-tier">
                {{ t('tierCountLabel').replace('{count}', String(item.bands.length)) }}
              </span>
              <span v-else class="muted-text">{{ t('compareNoTier') }}</span>
            </td>
          </tr>

          <tr>
            <th scope="row">{{ t('compareRowPeak') }}</th>
            <td v-for="item in items" :key="item.model.modelId">
              <span v-if="item.hasPeak" class="rule-badge badge-peak">{{ t('peakBadge') }}</span>
              <span v-else class="muted-text">{{ t('compareNoPeak') }}</span>
            </td>
          </tr>

          <tr>
            <th scope="row">{{ t('compareRowPeriod') }}</th>
            <td v-for="item in items" :key="item.model.modelId">
              <span class="period-text">{{ item.periodLabel }}</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <p v-if="!usage" class="compare-hint">
      <AppIcon name="info" />
      <span>{{ t('compareOpenEstimateHint') }}</span>
    </p>
  </dialog>
</template>
