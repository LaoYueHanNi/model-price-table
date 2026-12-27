<script setup lang="ts">
import { computed } from 'vue';
import { compactPriceText, contextNodes, costFields, minuteText, priceText } from '../lib/pricing.ts';
import type { Container, Currency, DailySlot, Language, PricingCalendar } from '../lib/pricing.ts';
import { messages, ruleLabel, text } from '../lib/i18n.ts';

const props = defineProps<{
  container: Container;
  calendars?: Record<string, PricingCalendar>;
  language: Language;
  currency: Currency;
  rate: number;
  exact?: boolean;
}>();

const t = (key: Parameters<typeof text>[1]) => text(props.language, key);
const fields = ['input', 'output', 'cacheRead', 'cacheCreation'] as const;
const dotClasses = ['bucket-dot-input', 'bucket-dot-output', 'bucket-dot-cache-read', 'bucket-dot-cache-write'] as const;
const nodes = computed(() => contextNodes(props.container));
const number = (value: number) => new Intl.NumberFormat('en-US').format(value);
const fmt = (value: number) => props.exact ? priceText(value, props.currency, props.rate) : compactPriceText(value, props.currency, props.rate);

function days(slot: DailySlot) {
  const values = [...(slot.daysOfWeek ?? [1, 2, 3, 4, 5, 6, 7])].sort();
  let base: string;
  if (values.length === 7) base = t('everyDay');
  else if (values.join() === '1,2,3,4,5') base = t('weekdays');
  else if (values.join() === '6,7') base = t('weekends');
  else base = values.map(day => messages[props.language].days[day - 1]).join(props.language === 'zh' ? '、' : ', ');
  if (!slot.calendar) return base;
  const cal = props.calendars?.[slot.calendar];
  const hasOff = Boolean(cal?.offDays?.length);
  const hasWork = Boolean(cal?.workDays?.length);
  const note = hasOff && hasWork ? t('exclHolidaysInclWorkdays') : hasOff ? t('exclHolidays') : hasWork ? t('inclWorkdays') : undefined;
  if (!note) return base;
  return props.language === 'zh' ? `${base}（${note}）` : `${base} (${note})`;
}
</script>

<template>
  <div class="rule-table-scroll" tabindex="0" :aria-label="t('tableTitle')">
    <table class="rule-table">
      <caption class="sr-only">{{ t('contextNote') }} {{ currency }} / {{ t('perMillion') }}</caption>
      <thead>
        <tr>
          <th scope="col">{{ t('context') }}</th>
          <th scope="col">{{ t('schedule') }}</th>
          <th v-for="(field, idx) in fields" :key="field" scope="col" class="numeric">
            <span class="th-with-dot">
              <i class="bucket-dot" :class="dotClasses[idx]" aria-hidden="true"></i>
              {{ t(field) }}
            </span>
          </th>
        </tr>
      </thead>
      <tbody v-for="band in nodes" :key="band.minimum">
        <tr class="band-base">
          <th :rowspan="1 + (band.node.dailySlots?.length ?? 0)" scope="rowgroup" class="context-cell">
            <span>{{ number(band.minimum) }}<template v-if="band.maximum !== undefined"> ≤ C &lt; {{ number(band.maximum) }}</template><template v-else> ≤ C</template></span>
            <small>{{ t('tokens') }}</small>
          </th>
          <td>
            <span class="schedule-label">
              <i v-if="band.node.dailySlots?.length" class="status-dot dot-offpeak" aria-hidden="true"></i>
              {{ band.node.dailySlots?.length ? t('offPeak') : t('allDay') }}
            </span>
            <small v-if="band.node.dailySlots?.length">{{ t('otherTimes') }}</small>
          </td>
          <td v-for="field in costFields" :key="field" class="numeric" :title="priceText(band.node[field], currency, rate)">
            {{ fmt(band.node[field]) }}
          </td>
        </tr>
        <tr v-for="(slot, index) in band.node.dailySlots ?? []" :key="index" class="band-peak">
          <td>
            <span class="schedule-label peak-label">
              <i class="status-dot dot-peak" aria-hidden="true"></i>
              {{ ruleLabel(slot.label, language) }}
            </span>
            <small>{{ days(slot) }} · {{ slot.windows.map(window => `${minuteText(window.startMinute)}–${minuteText(window.endMinute)}`).join(' / ') }}</small>
          </td>
          <td v-for="field in costFields" :key="field" class="numeric" :title="priceText(slot[field], currency, rate)">
            {{ fmt(slot[field]) }}
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
