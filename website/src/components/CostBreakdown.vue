<script setup lang="ts">
import { computed } from 'vue';
import { compactPriceText, costFields, priceText } from '../lib/pricing.ts';
import type { Currency, Language, TimeRule } from '../lib/pricing.ts';
import { tokenFields } from '../lib/calculator.ts';
import type { CostEstimate, TokenField, TokenUsage } from '../lib/calculator.ts';
import { ruleLabel, text } from '../lib/i18n.ts';

const props = defineProps<{
  estimate: CostEstimate;
  usage: TokenUsage;
  language: Language;
  currency: Currency;
  rate: number;
  exact?: boolean;
}>();

const number = (value: number) => new Intl.NumberFormat('en-US').format(value);
const fmt = (value: number) => props.exact ? priceText(value, props.currency, props.rate) : compactPriceText(value, props.currency, props.rate);

const dotClass: Record<TokenField, string> = {
  input: 'bucket-dot-input',
  output: 'bucket-dot-output',
  cacheRead: 'bucket-dot-cache-read',
  cacheCreation: 'bucket-dot-cache-write',
};
const segClass: Record<TokenField, string> = {
  input: 'mix-seg-input',
  output: 'mix-seg-output',
  cacheRead: 'mix-seg-cache-read',
  cacheCreation: 'mix-seg-cache-write',
};

const shares = computed(() => {
  const total = props.estimate.total;
  return tokenFields.map(field => {
    const amount = props.estimate.breakdown[field];
    const pct = total > 0 ? (amount / total) * 100 : 0;
    return { field, amount, pct };
  });
});
</script>

<template>
  <section class="cost-breakdown surface" :aria-label="text(language, 'costBreakdown')">
    <div class="detail-heading">
      <h3>{{ text(language, 'costBreakdown') }}</h3>
      <strong class="estimate-total" :title="`${text(language, 'exactValueHint')}: ${priceText(estimate.total, currency, rate)} ${currency}`">
        {{ currency === 'RMB' ? '¥' : '$' }}{{ fmt(estimate.total) }}
      </strong>
    </div>

    <p class="estimate-rule">
      {{ text(language, 'appliedRules') }}:
      <span>{{ 'label' in estimate.container ? ruleLabel((estimate.container as TimeRule).label, language) : text(language, 'basePeriod') }}</span>
      · <span>{{ text(language, 'baseRate') }}</span>
      · <span :class="estimate.slot ? 'peak-text-inline' : 'offpeak-text-inline'">{{ estimate.slot ? `${text(language, 'peak')} (${ruleLabel(estimate.slot.label, language)})` : estimate.container.dailySlots?.length ? text(language, 'offPeak') : text(language, 'allDay') }}</span>
    </p>

    <!-- Four-bucket cost mix stacked bar -->
    <div v-if="estimate.total > 0" class="cost-mix-wrap">
      <div class="cost-mix-track" role="img" :aria-label="text(language, 'costShare')">
        <span
          v-for="item in shares.filter(s => s.pct > 0)"
          :key="item.field"
          class="cost-mix-seg"
          :class="segClass[item.field]"
          :style="{ width: `${Math.max(1.5, item.pct)}%` }"
          :title="`${text(language, item.field)}: ${item.pct.toFixed(1)}%`"
        ></span>
      </div>
      <div class="cost-mix-legend">
        <span v-for="item in shares.filter(s => s.pct > 0)" :key="item.field" class="cost-mix-item">
          <i class="bucket-dot" :class="dotClass[item.field]" aria-hidden="true"></i>
          <span>{{ text(language, item.field) }}</span>
          <b>{{ item.pct < 0.1 ? '<0.1%' : `${item.pct.toFixed(1)}%` }}</b>
        </span>
      </div>
    </div>

    <div class="rule-table-scroll" tabindex="0" :aria-label="text(language, 'costBreakdown')">
      <table class="breakdown-table">
        <caption class="sr-only">{{ text(language, 'costFormula') }} {{ currency }}</caption>
        <thead>
          <tr>
            <th scope="col">{{ text(language, 'costItem') }}</th>
            <th scope="col" class="numeric">tokens</th>
            <th scope="col" class="numeric">{{ text(language, 'appliedRate') }}<small>{{ currency }} / 1M</small></th>
            <th scope="col" class="numeric">{{ text(language, 'subtotal') }}<small>{{ currency }}</small></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(field, index) in tokenFields" :key="field">
            <th scope="row">
              <span class="item-with-dot">
                <i class="bucket-dot" :class="dotClass[field]" aria-hidden="true"></i>
                {{ text(language, field) }}
              </span>
            </th>
            <td class="numeric">{{ number(usage[field]) }}</td>
            <td class="numeric" :title="priceText(estimate.price[costFields[index]!], currency, rate)">
              {{ fmt(estimate.price[costFields[index]!]) }}
            </td>
            <td class="numeric" :title="priceText(estimate.breakdown[field], currency, rate)">
              {{ fmt(estimate.breakdown[field]) }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p class="detail-note">{{ text(language, 'costFormula') }}</p>
  </section>
</template>
