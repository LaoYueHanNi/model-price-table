<script setup lang="ts">
import { computed, ref } from 'vue';
import RuleTable from './RuleTable.vue';
import ScheduleTimeline from './ScheduleTimeline.vue';
import AppIcon from './AppIcon.vue';
import { activeContainer, activePeakSlot, compactPeakText, compactPriceText, contextNodes, costFields, dateText, peakText, priceText } from '../lib/pricing.ts';
import type { CostField, Currency, Language, Model, PricingCalendar, PricingRoot, ProviderKind, ProviderMeta, TimeRule } from '../lib/pricing.ts';
import { ruleLabel, text } from '../lib/i18n.ts';

const props = defineProps<{
  model: Model;
  calendars?: Record<string, PricingCalendar>;
  providers?: Record<string, ProviderMeta>;
  selectedProviderId?: string;
  language: Language;
  currency: Currency;
  rate: number;
  now: number;
  exact?: boolean;
}>();

const emit = defineEmits<{
  selectProvider: [providerId: string];
}>();

const t = (key: Parameters<typeof text>[1]) => text(props.language, key);
const providerEntries = computed(() => props.model.providers ?? []);
const selectedEntry = computed(() =>
  props.selectedProviderId
    ? providerEntries.value.find(entry => entry.providerId === props.selectedProviderId)
    : undefined
);
const activeRoot = computed<PricingRoot>(() => selectedEntry.value ?? props.model);
const selectedMeta = computed(() => selectedEntry.value ? props.providers?.[selectedEntry.value.providerId] : undefined);
const current = computed(() => activeContainer(activeRoot.value, props.now));
const currentBands = computed(() => contextNodes(current.value));
const primarySlots = computed(() => currentBands.value.flatMap(band => band.node.dailySlots ?? []));
const livePeakSlot = computed(() => activePeakSlot(currentBands.value[0]!.node, props.now, props.calendars));
const periods = computed(() => [...(activeRoot.value.timeRules ?? [])].sort((a, b) => b.startTime - a.startTime));
const periodRange = (rule: TimeRule) => `${rule.startTime === 0 ? t('fromBeginning') : dateText(rule.startTime, props.language)} ${t('through')} ${dateText(rule.endTime, props.language)}`;

const fmt = (value: number) => props.exact ? priceText(value, props.currency, props.rate) : compactPriceText(value, props.currency, props.rate);
const fmtPeak = (node: PricingRoot, field: CostField) =>
  props.exact ? peakText(node, field, props.currency, props.rate) : compactPeakText(node, field, props.currency, props.rate);

function providerName(id: string) {
  return props.providers?.[id]?.label ?? id;
}

function kindLabel(kind?: ProviderKind) {
  if (kind === 'official') return t('providerKindOfficial');
  if (kind === 'gateway') return t('providerKindGateway');
  if (kind === 'host') return t('providerKindHost');
  if (kind === 'subscription') return t('providerKindSubscription');
  return '';
}

const providerRows = computed(() => {
  const list: Array<{ id: string; label: string; kind?: ProviderKind; node: PricingRoot }> = [];
  if (!props.model.providerOnly) {
    const base = contextNodes(activeContainer(props.model, props.now))[0]!.node;
    list.push({ id: '', label: t('officialDefault'), node: base });
  }
  for (const entry of providerEntries.value) {
    const base = contextNodes(activeContainer(entry, props.now))[0]!.node;
    const meta = props.providers?.[entry.providerId];
    list.push({ id: entry.providerId, label: providerName(entry.providerId), kind: meta?.kind, node: base });
  }
  return list;
});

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
    <!-- Provider / subscription switcher & comparison -->
    <section v-if="providerEntries.length" class="detail-section provider-section">
      <div class="detail-heading">
        <h3>{{ t('providerPricingTitle') }}</h3>
        <a
          v-if="selectedMeta?.url"
          :href="selectedMeta.url"
          target="_blank"
          rel="noopener noreferrer"
          class="provider-doc-link"
        >
          <span>{{ t('providerDocs') }}</span>
          <AppIcon name="arrow" />
        </a>
      </div>

      <p v-if="model.providerOnly" class="provider-only-banner">
        <AppIcon name="info" />
        <span>{{ t('providerOnlyNote') }}</span>
      </p>
      <p v-else class="detail-note">{{ t('providerPricingNote') }}</p>

      <div class="provider-switcher" role="tablist" :aria-label="t('providerPricingTitle')">
        <button
          v-if="!model.providerOnly"
          type="button"
          role="tab"
          class="provider-pill"
          :class="{ active: !selectedEntry }"
          :aria-selected="!selectedEntry"
          @click="emit('selectProvider', '')"
        >
          <span>{{ t('officialDefault') }}</span>
        </button>
        <button
          v-for="entry in providerEntries"
          :key="entry.providerId"
          type="button"
          role="tab"
          class="provider-pill"
          :class="{ active: selectedEntry?.providerId === entry.providerId }"
          :aria-selected="selectedEntry?.providerId === entry.providerId"
          @click="emit('selectProvider', entry.providerId)"
        >
          <span>{{ providerName(entry.providerId) }}</span>
          <span v-if="kindLabel(providers?.[entry.providerId]?.kind)" class="provider-kind-tag">
            {{ kindLabel(providers?.[entry.providerId]?.kind) }}
          </span>
        </button>
      </div>

      <div class="provider-compare-wrap">
        <table class="rule-table provider-compare-table">
          <thead>
            <tr>
              <th scope="col">{{ t('providerColumn') }}</th>
              <th scope="col" class="numeric">{{ t('input') }}</th>
              <th scope="col" class="numeric">{{ t('output') }}</th>
              <th scope="col" class="numeric">{{ t('cacheRead') }}</th>
              <th scope="col" class="numeric">{{ t('cacheCreation') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in providerRows"
              :key="row.id || '__default'"
              class="provider-compare-row"
              :class="{ active: (selectedEntry?.providerId ?? '') === row.id }"
              @click="emit('selectProvider', row.id)"
            >
              <th scope="row">
                <span class="provider-row-name">{{ row.label }}</span>
                <span v-if="kindLabel(row.kind)" class="provider-kind-tag">{{ kindLabel(row.kind) }}</span>
              </th>
              <td v-for="field in costFields" :key="field" class="numeric">
                <span class="mono-val" :title="`${priceText(row.node[field], currency, rate)} ${currency} / 1M`">
                  {{ fmt(row.node[field]) }}
                </span>
                <span
                  v-if="row.node.dailySlots?.length"
                  class="provider-row-peak"
                  :title="`${t('peak')}: ${peakText(row.node, field, currency, rate)} ${currency} / 1M`"
                >
                  /{{ fmtPeak(row.node, field) }}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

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
        <h3>
          {{ t('currentRules') }}
          <span v-if="selectedEntry" class="status-badge">{{ providerName(selectedEntry.providerId) }}</span>
        </h3>
        <span class="detail-unit">{{ currency }} / {{ t('perMillion') }}</span>
      </div>
      <p v-if="current !== activeRoot" class="period-summary">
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
        <h4>{{ t('basePeriod') }} <span v-if="current === activeRoot" class="status-badge">{{ t('current') }}</span></h4>
        <p>{{ t('outsidePeriods') }}</p>
        <RuleTable :container="activeRoot" :calendars="calendars" :language="language" :currency="currency" :rate="rate" :exact="exact" />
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
