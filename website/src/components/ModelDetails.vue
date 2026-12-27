<script setup lang="ts">
import { computed, ref } from 'vue';
import RuleTable from './RuleTable.vue';
import ScheduleTimeline from './ScheduleTimeline.vue';
import AppIcon from './AppIcon.vue';
import { activeContainer, activePeakSlot, contextNodes, dateText } from '../lib/pricing.ts';
import type { Currency, Language, Model, PricingCalendar, TimeRule } from '../lib/pricing.ts';
import { ruleLabel, text } from '../lib/i18n.ts';

const props = defineProps<{
  model: Model;
  calendars?: Record<string, PricingCalendar>;
  language: Language;
  currency: Currency;
  rate: number;
  now: number;
  exact?: boolean;
}>();

const t = (key: Parameters<typeof text>[1]) => text(props.language, key);
const current = computed(() => activeContainer(props.model, props.now));
const currentBands = computed(() => contextNodes(current.value));
const primarySlots = computed(() => {
  const seen = currentBands.value.flatMap(band => band.node.dailySlots ?? []);
  return seen;
});
const livePeakSlot = computed(() => activePeakSlot(currentBands.value[0]!.node, props.now, props.calendars));
const periods = computed(() => [...(props.model.timeRules ?? [])].sort((a, b) => b.startTime - a.startTime));
const periodRange = (rule: TimeRule) => `${rule.startTime === 0 ? t('fromBeginning') : dateText(rule.startTime, props.language)} ${t('through')} ${dateText(rule.endTime, props.language)}`;

const copiedKey = ref<string>('');
let copyTimer: ReturnType<typeof setTimeout> | undefined;

async function copyText(value: string, key: string) {
  try {
    await navigator.clipboard.writeText(value);
    copiedKey.value = key;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { copiedKey.value = ''; }, 1600);
  } catch { /* Clipboard unavailable */ }
}
</script>

<template>
  <div class="model-details">
    <!-- Live peak/off-peak status banner (inspired by dsh-token-usage CostPill) -->
    <div v-if="primarySlots.length" class="live-schedule-banner" :class="livePeakSlot ? 'banner-peak' : 'banner-offpeak'">
      <div class="banner-main">
        <span class="banner-state">
          <i class="status-dot" :class="livePeakSlot ? 'dot-peak' : 'dot-offpeak'" aria-hidden="true"></i>
          {{ livePeakSlot ? t('livePeakBanner') : t('liveOffPeakBanner') }}
        </span>
        <span v-if="livePeakSlot" class="banner-pill">{{ ruleLabel(livePeakSlot.label, language) }}</span>
      </div>
      <ScheduleTimeline :slots="primarySlots" :now="now" :language="language" />
    </div>

    <div class="detail-section">
      <div class="detail-heading">
        <h3>{{ t('currentRules') }}</h3>
        <span class="detail-unit">{{ currency }} / {{ t('perMillion') }}</span>
      </div>
      <p v-if="current !== model" class="period-summary">
        <span class="status-badge">{{ t('current') }}</span>
        {{ ruleLabel((current as TimeRule).label, language) }} · {{ periodRange(current as TimeRule) }}
      </p>
      <RuleTable :container="current" :calendars="calendars" :language="language" :currency="currency" :rate="rate" :exact="exact" />
      <p class="detail-note">{{ t('contextNote') }}</p>
      <p class="detail-note">{{ t('slotsNote') }}</p>
    </div>

    <details v-if="periods.length" class="sub-details">
      <summary>{{ t('periods') }} <span class="count-pill">{{ periods.length + 1 }}</span></summary>
      <div class="period-block">
        <h4>{{ t('basePeriod') }} <span v-if="current === model" class="status-badge">{{ t('current') }}</span></h4>
        <p>{{ t('outsidePeriods') }}</p>
        <RuleTable :container="model" :calendars="calendars" :language="language" :currency="currency" :rate="rate" :exact="exact" />
      </div>
      <div v-for="(period, index) in periods" :key="index" class="period-block">
        <h4>
          {{ ruleLabel(period.label, language) }}
          <span class="status-badge" :class="{ 'status-muted': current !== period }">
            {{ current === period ? t('current') : period.endTime < now ? t('past') : t('future') }}
          </span>
        </h4>
        <p>{{ periodRange(period) }} · UTC+08:00</p>
        <RuleTable :container="period" :calendars="calendars" :language="language" :currency="currency" :rate="rate" :exact="exact" />
      </div>
      <p class="detail-note">{{ t('periodNote') }}</p>
    </details>

    <details class="sub-details" :open="!periods.length">
      <summary>
        {{ t('apiNames') }}
        <span v-if="(model.aliases?.length ?? 0) + (model.aliasPatterns?.length ?? 0) > 0" class="count-pill">
          {{ (model.aliases?.length ?? 0) + (model.aliasPatterns?.length ?? 0) }}
        </span>
      </summary>
      <p class="detail-note">{{ t('aliasNote') }}</p>

      <div v-if="model.aliases?.length" class="name-section">
        <h4>{{ t('aliases') }}</h4>
        <div class="alias-list">
          <button
            v-for="alias in model.aliases"
            :key="alias"
            type="button"
            class="code-chip"
            :title="copiedKey === `a:${alias}` ? t('copied') : t('copyRule')"
            @click="copyText(alias, `a:${alias}`)"
          >
            <code>{{ alias }}</code>
            <AppIcon :name="copiedKey === `a:${alias}` ? 'check' : 'copy'" />
          </button>
        </div>
      </div>

      <div v-if="model.aliasPatterns?.length" class="name-section">
        <h4>{{ t('patterns') }}</h4>
        <div class="pattern-list">
          <button
            v-for="pattern in model.aliasPatterns"
            :key="pattern"
            type="button"
            class="pattern-chip"
            :title="copiedKey === `p:${pattern}` ? t('copied') : t('copyRule')"
            @click="copyText(pattern, `p:${pattern}`)"
          >
            <code>{{ pattern }}</code>
            <AppIcon :name="copiedKey === `p:${pattern}` ? 'check' : 'copy'" />
          </button>
        </div>
      </div>

      <p v-if="!model.aliases?.length && !model.aliasPatterns?.length" class="detail-note">{{ t('noAliases') }}</p>
    </details>
  </div>
</template>
