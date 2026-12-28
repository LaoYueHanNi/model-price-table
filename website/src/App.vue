<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch, watchEffect } from 'vue';
import AppIcon from './components/AppIcon.vue';
import SiteHeader from './components/SiteHeader.vue';
import type { ThemeMode } from './components/SiteHeader.vue';
import FamilySidebar from './components/FamilySidebar.vue';
import CostCalculator from './components/CostCalculator.vue';
import ModelInspector from './components/ModelInspector.vue';
import CompareModal from './components/CompareModal.vue';
import { estimateCost, parseTokenInputs, tokenFields, tokenInputs, usagePresets } from './lib/calculator.ts';
import {
  activeContainer,
  activePeakSlot,
  chinaTimeShort,
  compactPeakText,
  compactPriceText,
  contextNodes,
  costFields,
  dateText,
  foldAscii,
  peakText,
  priceText,
  providerDisplayRoots,
  resolvePricingRoute,
  searchModels,
} from './lib/pricing.ts';
import type { CostField, Currency, Language, Model, PricingNode, PricingTable } from './lib/pricing.ts';
import { familyColor } from './lib/families.ts';
import { familyLabel, text } from './lib/i18n.ts';

type FeatureFilter = 'all' | 'free' | 'providers' | 'tiers' | 'periods' | 'peak';
type SortKey =
  | 'source'
  | 'name'
  | 'inputCostPerMillion'
  | 'inputCostPerMillion:desc'
  | 'outputCostPerMillion'
  | 'outputCostPerMillion:desc'
  | 'cacheReadCostPerMillion'
  | 'cacheReadCostPerMillion:desc'
  | 'cacheCreationCostPerMillion'
  | 'cacheCreationCostPerMillion:desc'
  | 'total'
  | 'totalDesc';

const parameters = new URLSearchParams(location.search);
function preference(key: string) {
  try { return parameters.get(key) ?? localStorage.getItem(`model-pricing-${key}`); } catch { return parameters.get(key); }
}

const preferredLanguage = preference('lang');
const language = ref<Language>(preferredLanguage === 'en' || preferredLanguage === 'zh' ? preferredLanguage : navigator.language.startsWith('zh') ? 'zh' : 'en');
const currency = ref<Currency>(preference('currency') === 'USD' ? 'USD' : 'RMB');

const savedTheme = (() => {
  try { return localStorage.getItem('model-pricing-theme'); } catch { return null; }
})();
const theme = ref<ThemeMode>(savedTheme === 'light' || savedTheme === 'dark' || savedTheme === 'system' ? savedTheme : 'dark');

const query = ref(parameters.get('q') ?? '');
const selectedFamily = ref(parameters.get('family') ?? '');
const featureFilter = ref<FeatureFilter>('all');
const sort = ref<SortKey>('source');

const showCalculator = ref(false);
const calculatorExpanded = ref(false);
const calculatorToggle = ref<HTMLButtonElement>();
const searchInput = ref<HTMLInputElement>();
const calculatorInputs = ref(tokenInputs(usagePresets[0]!.tokens));
const calculatorUsage = computed(() => showCalculator.value ? parseTokenInputs(calculatorInputs.value) : undefined);

const showBars = ref(true);
const exactPrecision = ref(false);

const inspectedId = ref<string>('');
const comparedIds = ref<string[]>([]);
const compareOpen = ref(false);
const copiedRowId = ref<string>('');

const table = ref<PricingTable>();
const loading = ref(true);
const loadFailed = ref(false);
const now = ref(Math.floor(Date.now() / 1000));

let timer: ReturnType<typeof setInterval>;
let copyTimer: ReturnType<typeof setTimeout> | undefined;
let request: AbortController | undefined;
let followingModelLink = false;
let mediaQuery: MediaQueryList | undefined;

const t = (key: Parameters<typeof text>[1]) => text(language.value, key);
const rate = computed(() => table.value?.usdExchangeRate ?? 7);
const sourceUrl = 'https://github.com/LaoYueHanNi/model-price-table';
const tokenUsageUrl = 'https://github.com/LaoYueHanNi/dsh-token-usage';
const dataUrl = `${import.meta.env.BASE_URL}model_pricing.json`;
const labels = ['input', 'output', 'cacheRead', 'cacheCreation'] as const;
const dotClasses = ['bucket-dot-input', 'bucket-dot-output', 'bucket-dot-cache-read', 'bucket-dot-cache-write'] as const;

function applyTheme() {
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true;
  const resolved = theme.value === 'system' ? (prefersDark ? 'dark' : 'light') : theme.value;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', resolved === 'dark' ? '#151517' : '#f5f7fa');
}

watchEffect(() => {
  applyTheme();
  document.documentElement.lang = language.value === 'zh' ? 'zh-CN' : 'en';
  document.title = language.value === 'zh' ? '模型定价表 · Model Price Table' : 'Model Price Table · LLM Pricing';
  try {
    localStorage.setItem('model-pricing-lang', language.value);
    localStorage.setItem('model-pricing-currency', currency.value);
    localStorage.setItem('model-pricing-theme', theme.value);
  } catch { /* Browsing still works when storage is disabled. */ }
});

watch([language, currency, query, selectedFamily], (values, previous) => {
  const url = new URL(location.href);
  url.searchParams.set('lang', language.value);
  url.searchParams.set('currency', currency.value);
  if (query.value) url.searchParams.set('q', query.value); else url.searchParams.delete('q');
  if (selectedFamily.value) url.searchParams.set('family', selectedFamily.value); else url.searchParams.delete('family');
  if (!followingModelLink && (values[2] !== previous[2] || values[3] !== previous[3]) && url.hash.startsWith('#model=')) url.hash = '';
  history.replaceState(null, '', url);
});

const families = computed(() => {
  const values = new Map((table.value?.families ?? []).map(family => [family.id, family.label]));
  for (const model of table.value?.models ?? []) {
    const id = model.family ?? 'unassigned';
    if (!values.has(id)) values.set(id, undefined);
  }
  return [...values].map(([id, label]) => ({
    id,
    label: familyLabel(id, label, language.value),
    count: table.value?.models.filter(model => (model.family ?? 'unassigned') === id).length ?? 0,
  }));
});

const familyName = (model: Model) => families.value.find(family => family.id === (model.family ?? 'unassigned'))?.label ?? model.family;

const searchResult = computed(() => {
  try { return { models: searchModels(table.value?.models ?? [], query.value, table.value?.providers), ambiguous: false }; }
  catch { return { models: [], ambiguous: true }; }
});

const exactMatch = computed(() => {
  if (!query.value || searchResult.value.ambiguous || !table.value) return undefined;
  const route = resolvePricingRoute(table.value, query.value);
  if (route.status === 'unmatched') return undefined;
  const matchedProviderId = route.status === 'matched' ? route.providerId : undefined;
  if (foldAscii(route.model.modelId) === foldAscii(query.value) && !matchedProviderId) return undefined;
  return {
    model: route.model,
    providerId: matchedProviderId,
    providerLabel: matchedProviderId ? (table.value.providers?.[matchedProviderId]?.label ?? matchedProviderId) : undefined,
  };
});

const preparedAll = computed(() =>
  (table.value?.models ?? []).map(model => {
    const providerCount = model.providers?.length ?? 0;
    if (model.providerOnly && providerCount > 0) {
      const pRows = providerDisplayRoots(model, now.value);
      const ranges = {} as Record<CostField, { min: number; max: number; peakMin?: number; peakMax?: number }>;
      const sortNode: PricingNode = {
        inputCostPerMillion: 0,
        outputCostPerMillion: 0,
        cacheReadCostPerMillion: 0,
        cacheCreationCostPerMillion: 0,
      };
      for (const field of costFields) {
        const vals = pRows.map(item => item.node[field]);
        const min = Math.min(...vals);
        const max = Math.max(...vals);
        const peakVals = pRows.flatMap(item => (item.node.dailySlots ?? []).map(slot => slot[field]));
        ranges[field] = {
          min,
          max,
          ...(peakVals.length ? { peakMin: Math.min(...peakVals), peakMax: Math.max(...peakVals) } : {}),
        };
        sortNode[field] = min;
      }
      const hasTiers = pRows.some(item => item.hasTiers);
      const hasPeak = pRows.some(item => item.hasPeak);
      const hasPeriods = (model.providers ?? []).some(entry => Boolean(entry.timeRules?.length));
      const livePeak = pRows.map(item => activePeakSlot(item.node, now.value, table.value?.calendars)).find(Boolean);
      const isFree = pRows.every(item => item.node.inputCostPerMillion === 0 && item.node.outputCostPerMillion === 0);
      let estimate;
      let estimateMax: number | undefined;
      if (calculatorUsage.value) {
        const estimates = (model.providers ?? []).map(entry => estimateCost(entry, calculatorUsage.value!, now.value, table.value?.calendars));
        estimates.sort((a, b) => a.total - b.total);
        estimate = estimates[0];
        estimateMax = estimates[estimates.length - 1]?.total;
      }
      return { model, node: sortNode, ranges, providerCount, hasTiers, hasPeak, hasPeriods, livePeak, isFree, estimate, estimateMax };
    }
    const container = activeContainer(model, now.value);
    const bands = contextNodes(container);
    const node = bands[0]!.node;
    const pRows = providerCount > 0 ? providerDisplayRoots(model, now.value) : [];
    const hasTiers = bands.length > 1 || pRows.some(item => item.hasTiers);
    const hasPeak = bands.some(band => Boolean(band.node.dailySlots?.length)) || pRows.some(item => item.hasPeak);
    const hasPeriods = Boolean(model.timeRules?.length) || (model.providers ?? []).some(entry => Boolean(entry.timeRules?.length));
    const livePeak = activePeakSlot(node, now.value, table.value?.calendars);
    const isFree = node.inputCostPerMillion === 0 && node.outputCostPerMillion === 0;
    const estimate = calculatorUsage.value ? estimateCost(model, calculatorUsage.value, now.value, table.value?.calendars) : undefined;
    return { model, node, ranges: undefined, providerCount, hasTiers, hasPeak, hasPeriods, livePeak, isFree, estimate, estimateMax: undefined };
  })
);

const featureCounts = computed(() => {
  const list = preparedAll.value;
  return {
    all: list.length,
    free: list.filter(r => r.isFree).length,
    providers: list.filter(r => r.providerCount > 0).length,
    tiers: list.filter(r => r.hasTiers).length,
    periods: list.filter(r => r.hasPeriods).length,
    peak: list.filter(r => r.hasPeak).length,
  };
});

const rows = computed(() => {
  const allowedIds = new Set(searchResult.value.models.map(m => m.modelId));
  const filtered = preparedAll.value.filter(row => {
    if (!allowedIds.has(row.model.modelId)) return false;
    if (selectedFamily.value && (row.model.family ?? 'unassigned') !== selectedFamily.value) return false;
    if (featureFilter.value === 'free') return row.isFree;
    if (featureFilter.value === 'providers') return row.providerCount > 0;
    if (featureFilter.value === 'tiers') return row.hasTiers;
    if (featureFilter.value === 'periods') return row.hasPeriods;
    if (featureFilter.value === 'peak') return row.hasPeak;
    return true;
  });

  const sorted = [...filtered];
  if (sort.value === 'name') {
    sorted.sort((a, b) => a.model.modelId.localeCompare(b.model.modelId, 'en'));
  } else if (sort.value === 'total' || sort.value === 'totalDesc') {
    const direction = sort.value === 'totalDesc' ? -1 : 1;
    sorted.sort((a, b) => direction * ((a.estimate?.total ?? 0) - (b.estimate?.total ?? 0)) || a.model.modelId.localeCompare(b.model.modelId, 'en'));
  } else if (sort.value !== 'source') {
    const desc = sort.value.endsWith(':desc');
    const field = (desc ? sort.value.slice(0, -5) : sort.value) as CostField;
    const direction = desc ? -1 : 1;
    sorted.sort((a, b) => direction * (a.node[field] - b.node[field]) || a.model.modelId.localeCompare(b.model.modelId, 'en'));
  }
  return sorted;
});

/* Reference maxima for subtle log-scale inline price bars */
const barScales = computed(() => {
  const scales: Record<string, number> = {};
  for (const field of costFields) {
    const maxVal = Math.max(0, ...rows.value.map(r => r.node[field]));
    scales[field] = Math.log10(maxVal + 1) || 1;
  }
  const maxEst = Math.max(0, ...rows.value.map(r => r.estimate?.total ?? 0));
  scales.estimate = Math.log10(maxEst + 1) || 1;
  return scales;
});

function barWidth(value: number, scaleKey: string) {
  if (value <= 0) return '0%';
  const pct = (Math.log10(value + 1) / (barScales.value[scaleKey] || 1)) * 100;
  return `${Math.min(100, Math.max(5, pct)).toFixed(1)}%`;
}

const fmt = (value: number) => exactPrecision.value ? priceText(value, currency.value, rate.value) : compactPriceText(value, currency.value, rate.value);
const fmtRange = (min: number, max: number) => min === max ? fmt(min) : `${fmt(min)}–${fmt(max)}`;
const fmtExactRange = (min: number, max: number) =>
  min === max ? priceText(min, currency.value, rate.value) : `${priceText(min, currency.value, rate.value)}–${priceText(max, currency.value, rate.value)}`;
const fmtPeak = (node: typeof rows.value[number]['node'], field: CostField) =>
  exactPrecision.value ? peakText(node, field, currency.value, rate.value) : compactPeakText(node, field, currency.value, rate.value);

const inspectedRow = computed(() => rows.value.find(r => r.model.modelId === inspectedId.value) ?? preparedAll.value.find(r => r.model.modelId === inspectedId.value));
const inspectedIndex = computed(() => rows.value.findIndex(r => r.model.modelId === inspectedId.value));

const comparedModels = computed(() =>
  comparedIds.value
    .map(id => table.value?.models.find(m => m.modelId === id))
    .filter((m): m is Model => Boolean(m))
);

const totalEnteredTokens = computed(() => {
  const u = calculatorUsage.value;
  return u ? tokenFields.reduce((sum, f) => sum + u[f], 0) : undefined;
});

const livePeakCount = computed(() => preparedAll.value.filter(r => Boolean(r.livePeak)).length);

const resultsText = computed(() => t('results').replace('{count}', String(rows.value.length)).replace('{total}', String(table.value?.models.length ?? 0)));

const sortOptions = computed(() => [
  { value: 'source', label: t('sourceOrder') },
  { value: 'name', label: t('nameOrder') },
  { value: 'inputCostPerMillion', label: t('inputOrder') },
  { value: 'inputCostPerMillion:desc', label: t('inputDescOrder') },
  { value: 'outputCostPerMillion', label: t('outputOrder') },
  { value: 'outputCostPerMillion:desc', label: t('outputDescOrder') },
  { value: 'cacheReadCostPerMillion', label: t('readOrder') },
  { value: 'cacheReadCostPerMillion:desc', label: t('readDescOrder') },
  { value: 'cacheCreationCostPerMillion', label: t('creationOrder') },
  { value: 'cacheCreationCostPerMillion:desc', label: t('creationDescOrder') },
  ...(showCalculator.value ? [{ value: 'total', label: t('estimateOrder') }, { value: 'totalDesc', label: t('estimateDescending') }] : []),
]);

function toggleFieldSort(field: CostField) {
  if (sort.value === field) sort.value = `${field}:desc` as SortKey;
  else if (sort.value === `${field}:desc`) sort.value = 'source';
  else sort.value = field;
}

function fieldSortDir(field: CostField): 'asc' | 'desc' | 'none' {
  if (sort.value === field) return 'asc';
  if (sort.value === `${field}:desc`) return 'desc';
  return 'none';
}

function toggleNameSort() {
  sort.value = sort.value === 'name' ? 'source' : 'name';
}

function toggleEstimateSort() {
  sort.value = sort.value === 'total' ? 'totalDesc' : 'total';
}

function toggleCalculatorPanel() {
  if (!showCalculator.value) {
    showCalculator.value = true;
    calculatorExpanded.value = true;
  } else {
    calculatorExpanded.value = !calculatorExpanded.value;
  }
}

function minimizeCalculator() {
  calculatorExpanded.value = false;
  calculatorToggle.value?.focus({ preventScroll: true });
}

function disableCalculator() {
  showCalculator.value = false;
  calculatorExpanded.value = false;
  if (sort.value === 'total' || sort.value === 'totalDesc') sort.value = 'source';
}

function inspectModel(id: string) {
  inspectedId.value = inspectedId.value === id ? '' : id;
}

function stepInspector(delta: number) {
  const idx = inspectedIndex.value;
  if (idx < 0) return;
  const next = rows.value[idx + delta];
  if (next) inspectedId.value = next.model.modelId;
}

function toggleCompare(id: string) {
  if (comparedIds.value.includes(id)) {
    comparedIds.value = comparedIds.value.filter(item => item !== id);
    if (comparedIds.value.length < 2) compareOpen.value = false;
  } else if (comparedIds.value.length < 4) {
    comparedIds.value = [...comparedIds.value, id];
  }
}

async function copyModelId(id: string) {
  try {
    await navigator.clipboard.writeText(id);
    copiedRowId.value = id;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { copiedRowId.value = ''; }, 1400);
  } catch { /* ignore */ }
}

function reset() {
  query.value = '';
  selectedFamily.value = '';
  featureFilter.value = 'all';
  sort.value = 'source';
}

async function followModelLink() {
  if (!location.hash.startsWith('#model=')) return;
  let id: string;
  try { id = decodeURIComponent(location.hash.slice(7)); } catch { return; }
  const model = table.value?.models.find(item => item.modelId === id);
  if (!model) return;
  followingModelLink = true;
  reset();
  inspectedId.value = id;
  await nextTick();
  document.getElementById(`model-${id}`)?.scrollIntoView({ block: 'center', behavior: 'instant' });
  followingModelLink = false;
}

function onGlobalKeydown(event: KeyboardEvent) {
  const tag = (event.target as HTMLElement | null)?.tagName;
  const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  if ((event.key === '/' && !isTyping && !event.metaKey && !event.ctrlKey) || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k')) {
    event.preventDefault();
    searchInput.value?.focus();
    searchInput.value?.select();
  }
}

async function loadData() {
  request?.abort();
  request = new AbortController();
  const controller = request;
  const timeout = setTimeout(() => controller.abort(), 15000);
  loading.value = true;
  loadFailed.value = false;
  try {
    const response = await fetch(dataUrl, { signal: controller.signal, cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json() as PricingTable;
    if (data.currency !== 'RMB' || !Number.isInteger(data.version) || !Number.isInteger(data.updatedAt) || !Array.isArray(data.models)
      || !Number.isFinite(data.usdExchangeRate ?? 7) || (data.usdExchangeRate ?? 7) <= 0) throw new Error('Invalid pricing data');
    for (const model of data.models) {
      if (typeof model.modelId !== 'string' || costFields.some(field => !Number.isFinite(model[field]) || model[field] < 0)) throw new Error('Invalid model');
      for (const entry of model.providers ?? []) {
        if (typeof entry.providerId !== 'string' || costFields.some(field => !Number.isFinite(entry[field]) || entry[field] < 0)) throw new Error('Invalid provider pricing');
      }
      for (const pattern of model.aliasPatterns ?? []) new RegExp(pattern, 'i');
    }
    table.value = data;
    if (!families.value.some(family => family.id === selectedFamily.value)) selectedFamily.value = '';
  } catch {
    if (request === controller) loadFailed.value = true;
  } finally {
    clearTimeout(timeout);
    if (request === controller) loading.value = false;
  }
  if (request === controller && !loadFailed.value) await followModelLink();
}

function onMediaChange() {
  if (theme.value === 'system') applyTheme();
}

onMounted(() => {
  void loadData();
  timer = setInterval(() => { now.value = Math.floor(Date.now() / 1000); }, 15000);
  window.addEventListener('hashchange', followModelLink);
  window.addEventListener('keydown', onGlobalKeydown);
  mediaQuery = window.matchMedia?.('(prefers-color-scheme: dark)');
  mediaQuery?.addEventListener?.('change', onMediaChange);
});

onUnmounted(() => {
  request?.abort();
  clearInterval(timer);
  clearTimeout(copyTimer);
  window.removeEventListener('hashchange', followModelLink);
  window.removeEventListener('keydown', onGlobalKeydown);
  mediaQuery?.removeEventListener?.('change', onMediaChange);
});

const number = (value: number) => new Intl.NumberFormat('en-US').format(value);
</script>

<template>
  <div id="top" aria-hidden="true"></div>
  <a class="skip-link" href="#pricing">{{ t('skip') }}</a>

  <SiteHeader
    :language="language"
    :currency="currency"
    :theme="theme"
    :version="table?.version"
    :source-url="sourceUrl"
    :token-usage-url="tokenUsageUrl"
    :data-url="dataUrl"
    @update:language="language = $event"
    @update:currency="currency = $event"
    @update:theme="theme = $event"
  />

  <main class="page-shell" :class="{ 'has-compare-tray': comparedIds.length > 0 }">
    <!-- Compact DSH-style telemetry header + KPI StatCards -->
    <section class="hero-strip" aria-labelledby="page-title">
      <div class="hero-title-row">
        <div class="hero-copy">
          <h1 id="page-title">{{ t('title') }}</h1>
          <p class="hero-subtitle">{{ t('introduction') }}</p>
        </div>
        <div v-if="table" class="hero-stamp">
          <span>{{ t('updated') }}</span>
          <time :datetime="new Date(table.updatedAt * 1000).toISOString()" :title="`${dateText(table.updatedAt, language)} · Asia/Shanghai`">
            {{ dateText(table.updatedAt, language, false) }}
          </time>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card surface">
          <span class="kpi-label">{{ t('models') }}</span>
          <strong class="kpi-value">{{ table?.models.length ?? '—' }}</strong>
          <span class="kpi-sub">{{ featureCounts.tiers }} {{ t('tierBadge') }} · {{ featureCounts.periods }} {{ t('periodBadge') }}</span>
        </div>

        <div class="kpi-card surface">
          <span class="kpi-label">{{ t('families') }}</span>
          <strong class="kpi-value">{{ families.length || '—' }}</strong>
          <span class="kpi-sub">{{ featureCounts.free }} {{ t('freeBadge') }}</span>
        </div>

        <div class="kpi-card surface kpi-accent-unit">
          <span class="kpi-label">{{ t('unit') }}</span>
          <strong class="kpi-value">
            <span class="unit-accent">{{ currency === 'RMB' ? '¥' : '$' }}</span> {{ currency }}
          </strong>
          <span class="kpi-sub">1 USD = {{ priceText(rate, 'RMB', rate) }} RMB · / 1M</span>
        </div>

        <div class="kpi-card surface" :class="livePeakCount > 0 ? 'kpi-accent-warn' : 'kpi-accent-ok'">
          <span class="kpi-label">
            <AppIcon name="clock" class="kpi-icon" />
            {{ t('china') }}
          </span>
          <strong class="kpi-value">
            {{ chinaTimeShort(now) }}
            <span class="kpi-tz">UTC+08</span>
          </strong>
          <span class="kpi-sub">
            <template v-if="livePeakCount > 0">{{ livePeakCount }} {{ t('peakActiveNow') }}</template>
            <template v-else>{{ featureCounts.peak }} {{ t('peakBadge') }} · {{ t('offPeakNow') }}</template>
          </span>
        </div>
      </div>
    </section>

    <section v-if="loading || loadFailed" class="loading-panel surface" role="status" aria-live="polite">
      <span v-if="loading" class="loader"></span>
      <AppIcon v-else name="info" />
      <h2>{{ loading ? t('loading') : t('loadError') }}</h2>
      <template v-if="loadFailed && !loading">
        <p>{{ t('loadErrorNote') }}</p>
        <div class="error-actions">
          <button class="primary-button" @click="loadData">{{ t('retry') }}</button>
          <a :href="dataUrl" download="model_pricing.json">{{ t('download') }}</a>
        </div>
      </template>
    </section>

    <div v-else-if="table" class="browse-layout">
      <FamilySidebar
        :families="families"
        :selected-family="selectedFamily"
        :total-models="table.models.length"
        :language="language"
        :data-url="dataUrl"
        @update:selected-family="selectedFamily = $event"
      />

      <section id="pricing" class="pricing-content" aria-labelledby="pricing-heading">
        <!-- Main Toolbar -->
        <div class="toolbar">
          <div class="search-field surface">
            <AppIcon name="search" />
            <input
              ref="searchInput"
              v-model="query"
              type="search"
              :placeholder="t('searchPlaceholder')"
              :aria-label="t('search')"
              autocomplete="off"
              spellcheck="false"
            />
            <kbd v-if="!query" class="search-kbd" aria-hidden="true">/</kbd>
            <button v-else type="button" class="clear-btn" :aria-label="t('clearSearch')" @click="query = ''">
              <AppIcon name="close" />
            </button>
          </div>

          <div class="toolbar-actions">
            <button
              ref="calculatorToggle"
              type="button"
              class="tool-btn tool-btn-primary"
              :class="{ active: showCalculator }"
              :aria-expanded="calculatorExpanded"
              aria-controls="cost-calculator"
              @click="toggleCalculatorPanel"
            >
              <AppIcon name="calculator" />
              <span>{{ showCalculator ? t('editCalculator') : t('showCalculator') }}</span>
              <span v-if="showCalculator" class="active-dot" :class="{ invalid: !calculatorUsage }"></span>
            </button>

            <button
              type="button"
              class="tool-btn"
              :class="{ active: showBars }"
              :aria-pressed="showBars"
              :title="t('priceBars')"
              @click="showBars = !showBars"
            >
              <AppIcon name="barChart" />
              <span class="tool-btn-text">{{ t('priceBars') }}</span>
            </button>

            <button
              type="button"
              class="tool-btn"
              :class="{ active: exactPrecision }"
              :aria-pressed="exactPrecision"
              :title="t('exactPrecision')"
              @click="exactPrecision = !exactPrecision"
            >
              <AppIcon name="sliders" />
              <span class="tool-btn-text">{{ t('exactPrecision') }}</span>
            </button>
          </div>
        </div>

        <!-- Inline non-blocking Cost Estimator Studio -->
        <CostCalculator
          v-show="calculatorExpanded"
          v-model="calculatorInputs"
          :expanded="calculatorExpanded"
          :language="language"
          :now="now"
          @minimize="minimizeCalculator"
          @disable="disableCalculator"
        />

        <!-- Collapsed single-line estimator summary strip (zero overlap!) -->
        <div v-if="showCalculator && !calculatorExpanded" class="estimator-strip surface">
          <div class="estimator-strip-left">
            <span class="strip-status" :class="{ invalid: !calculatorUsage }">
              <i class="status-dot" :class="calculatorUsage ? 'dot-offpeak' : 'dot-error'" aria-hidden="true"></i>
              {{ calculatorUsage ? t('calculatorActive') : t('calculatorInvalid') }}
            </span>
            <span class="strip-meta">
              {{ t('estimatedTokens') }}:
              <b>{{ totalEnteredTokens !== undefined ? number(totalEnteredTokens) : '—' }}</b>
              <small>· {{ t('baseRate') }}</small>
            </span>
          </div>
          <div class="estimator-strip-actions">
            <button type="button" class="studio-action-btn" @click="calculatorExpanded = true">{{ t('expandCalculator') }}</button>
            <button type="button" class="studio-action-btn studio-action-danger" @click="disableCalculator">{{ t('hideCalculator') }}</button>
          </div>
        </div>

        <!-- Feature Filter Chips + Results Count + Sort -->
        <div class="filter-bar">
          <div class="filter-chips" role="group" :aria-label="t('tableTitle')">
            <button type="button" class="filter-chip" :class="{ active: featureFilter === 'all' }" @click="featureFilter = 'all'">
              {{ t('filterAll') }} <span>{{ featureCounts.all }}</span>
            </button>
            <button type="button" class="filter-chip" :class="{ active: featureFilter === 'free' }" @click="featureFilter = 'free'">
              {{ t('filterFree') }} <span>{{ featureCounts.free }}</span>
            </button>
            <button v-if="featureCounts.providers > 0" type="button" class="filter-chip" :class="{ active: featureFilter === 'providers' }" @click="featureFilter = 'providers'">
              {{ t('filterProviders') }} <span>{{ featureCounts.providers }}</span>
            </button>
            <button type="button" class="filter-chip" :class="{ active: featureFilter === 'tiers' }" @click="featureFilter = 'tiers'">
              {{ t('filterTiers') }} <span>{{ featureCounts.tiers }}</span>
            </button>
            <button type="button" class="filter-chip" :class="{ active: featureFilter === 'periods' }" @click="featureFilter = 'periods'">
              {{ t('filterPeriods') }} <span>{{ featureCounts.periods }}</span>
            </button>
            <button type="button" class="filter-chip" :class="{ active: featureFilter === 'peak' }" @click="featureFilter = 'peak'">
              {{ t('filterPeak') }} <span>{{ featureCounts.peak }}</span>
            </button>
          </div>

          <div class="results-right">
            <span class="results-count" role="status" aria-live="polite">
              {{ resultsText }}
              <button v-if="query || selectedFamily || featureFilter !== 'all'" type="button" class="reset-link" @click="reset">{{ t('reset') }}</button>
            </span>
            <label class="sort-control">
              <span>{{ t('sort') }}</span>
              <select v-model="sort" :aria-label="t('sort')">
                <option v-for="option in sortOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
              </select>
            </label>
          </div>
        </div>

        <p v-if="exactMatch" class="match-note">
          <AppIcon name="spark" />
          <span>{{ t('exactMatch') }}</span>
          <code>{{ exactMatch.model.modelId }}</code>
          <template v-if="exactMatch.providerLabel">
            <span>· {{ t('providerResolvedVia') }}</span>
            <code>{{ exactMatch.providerLabel }}</code>
          </template>
        </p>

        <!-- Main Pricing Matrix -->
        <div class="table-panel surface">
          <div class="table-heading">
            <div>
              <h2 id="pricing-heading">{{ t('tableTitle') }}</h2>
              <p>{{ showCalculator ? t('estimateTableNote') : t('tableNote') }}</p>
            </div>
            <div class="price-legend">
              <span><i class="status-dot dot-offpeak"></i>{{ t('offPeak') }}</span>
              <span><i class="status-dot dot-peak"></i>{{ t('peak') }}</span>
            </div>
          </div>

          <table v-if="rows.length" class="pricing-table" :class="{ 'with-estimates': showCalculator }">
            <caption class="sr-only">{{ t('tableCaption') }} {{ currency }} / {{ t('perMillion') }}</caption>
            <thead>
              <tr>
                <th scope="col" class="col-model" :aria-sort="sort === 'name' ? 'ascending' : 'none'">
                  <button type="button" class="th-sort-btn th-sort-left" @click="toggleNameSort">
                    <span>{{ t('model') }}</span>
                    <span class="sort-glyph" :class="{ active: sort === 'name' }" aria-hidden="true">{{ sort === 'name' ? '↑' : '↕' }}</span>
                  </button>
                </th>
                <th
                  v-for="(field, idx) in costFields"
                  :key="field"
                  scope="col"
                  class="numeric col-rate"
                  :aria-sort="fieldSortDir(field) === 'asc' ? 'ascending' : fieldSortDir(field) === 'desc' ? 'descending' : 'none'"
                >
                  <button type="button" class="th-sort-btn" @click="toggleFieldSort(field)">
                    <i class="bucket-dot" :class="dotClasses[idx]" aria-hidden="true"></i>
                    <span>{{ t(labels[idx]!) }}</span>
                    <span class="sort-glyph" :class="{ active: fieldSortDir(field) !== 'none' }" aria-hidden="true">
                      {{ fieldSortDir(field) === 'asc' ? '↑' : fieldSortDir(field) === 'desc' ? '↓' : '↕' }}
                    </span>
                  </button>
                  <small>{{ currency }} / 1M</small>
                </th>
                <th
                  v-if="showCalculator"
                  scope="col"
                  class="numeric col-estimate"
                  :aria-sort="sort === 'total' ? 'ascending' : sort === 'totalDesc' ? 'descending' : 'none'"
                >
                  <button
                    type="button"
                    class="th-sort-btn estimate-sort-btn"
                    :title="sort === 'total' ? t('estimateDescending') : t('estimateOrder')"
                    @click="toggleEstimateSort"
                  >
                    <span>{{ t('estimatedAmount') }}</span>
                    <span class="sort-glyph" :class="{ active: sort === 'total' || sort === 'totalDesc' }" aria-hidden="true">
                      {{ sort === 'total' ? '↑' : sort === 'totalDesc' ? '↓' : '↕' }}
                    </span>
                  </button>
                  <small>{{ currency }} / {{ t('perUsage') }}</small>
                </th>
              </tr>
            </thead>

            <tbody>
              <tr
                v-for="row in rows"
                :id="`model-${row.model.modelId}`"
                :key="row.model.modelId"
                class="model-row"
                :class="{
                  active: inspectedId === row.model.modelId,
                  compared: comparedIds.includes(row.model.modelId),
                }"
                @click="inspectModel(row.model.modelId)"
              >
                <th scope="row" class="model-cell">
                  <div class="model-cell-top">
                    <button
                      type="button"
                      class="compare-check"
                      :class="{ checked: comparedIds.includes(row.model.modelId) }"
                      :disabled="!comparedIds.includes(row.model.modelId) && comparedIds.length >= 4"
                      :aria-pressed="comparedIds.includes(row.model.modelId)"
                      :title="comparedIds.includes(row.model.modelId) ? t('compareAdded') : comparedIds.length >= 4 ? t('compareFull') : t('compareAdd')"
                      @click.stop="toggleCompare(row.model.modelId)"
                    >
                      <AppIcon v-if="comparedIds.includes(row.model.modelId)" name="check" />
                    </button>

                    <button
                      type="button"
                      class="model-open-btn"
                      :aria-expanded="inspectedId === row.model.modelId"
                      @click.stop="inspectModel(row.model.modelId)"
                    >
                      <span class="model-name">{{ row.model.modelId }}</span>
                    </button>

                    <button
                      type="button"
                      class="row-copy-btn"
                      :title="copiedRowId === row.model.modelId ? t('copied') : t('copyId')"
                      :aria-label="`${t('copyId')}: ${row.model.modelId}`"
                      @click.stop="copyModelId(row.model.modelId)"
                    >
                      <AppIcon :name="copiedRowId === row.model.modelId ? 'check' : 'copy'" />
                    </button>
                  </div>

                  <div class="model-meta">
                    <span
                      class="family-tag"
                      :style="{ '--fam-dark': familyColor(row.model.family).color, '--fam-light': familyColor(row.model.family).lightColor }"
                    >
                      <i class="family-dot" aria-hidden="true"></i>
                      {{ familyName(row.model) }}
                    </span>
                    <span v-if="row.isFree" class="rule-badge badge-free">{{ t('freeBadge') }}</span>
                    <span v-if="row.model.providerOnly" class="rule-badge badge-provider" :title="t('providerOnlyRangeHint')">
                      {{ t('providerCountBadge').replace('{count}', String(row.providerCount)) }}
                    </span>
                    <span v-else-if="row.providerCount > 0" class="rule-badge badge-provider">
                      +{{ t('providerCountBadge').replace('{count}', String(row.providerCount)) }}
                    </span>
                    <span v-if="row.hasTiers" class="rule-badge badge-tier">{{ t('tierBadge') }}</span>
                    <span v-if="row.hasPeriods" class="rule-badge badge-period">{{ t('periodBadge') }}</span>
                    <span v-if="row.livePeak" class="rule-badge badge-peak-live">
                      <i class="status-dot dot-peak" aria-hidden="true"></i>{{ t('peakActiveNow') }}
                    </span>
                    <span v-else-if="row.hasPeak" class="rule-badge badge-offpeak-live">
                      <i class="status-dot dot-offpeak" aria-hidden="true"></i>{{ t('offPeakNow') }}
                    </span>
                  </div>
                </th>

                <td
                  v-for="(field, idx) in costFields"
                  :key="field"
                  class="numeric price-cell"
                  :data-label="t(labels[idx]!)"
                >
                  <template v-if="row.ranges">
                    <span
                      class="base-price"
                      :class="{ 'is-zero': row.ranges[field].max === 0 }"
                      :title="`${t('providerOnlyRangeHint')}: ${fmtExactRange(row.ranges[field].min, row.ranges[field].max)} ${currency} / 1M`"
                    >
                      {{ fmtRange(row.ranges[field].min, row.ranges[field].max) }}
                    </span>
                    <span
                      v-if="row.ranges[field].peakMin !== undefined"
                      class="peak-price"
                      :title="`${t('peak')}: ${fmtExactRange(row.ranges[field].peakMin!, row.ranges[field].peakMax!)} ${currency} / 1M`"
                    >
                      <i></i>{{ fmtRange(row.ranges[field].peakMin!, row.ranges[field].peakMax!) }}
                    </span>
                  </template>
                  <template v-else>
                    <span
                      class="base-price"
                      :class="{ 'is-zero': row.node[field] === 0 }"
                      :title="`${t('offPeak')}: ${priceText(row.node[field], currency, rate)} ${currency} / 1M`"
                    >
                      {{ fmt(row.node[field]) }}
                    </span>
                    <span
                      v-if="row.node.dailySlots?.length"
                      class="peak-price"
                      :title="`${t('peak')}: ${peakText(row.node, field, currency, rate)} ${currency} / 1M`"
                    >
                      <i></i>{{ fmtPeak(row.node, field) }}
                    </span>
                  </template>
                  <div v-if="showBars" class="price-bar-track" aria-hidden="true">
                    <span class="price-bar-fill" :class="`bar-${idx}`" :style="{ width: barWidth(row.node[field], field) }"></span>
                  </div>
                </td>

                <td
                  v-if="showCalculator"
                  class="numeric price-cell estimate-cell"
                  :data-label="`${t('estimatedAmount')} (${currency})`"
                >
                  <span
                    class="base-price estimate-val"
                    :title="row.estimate ? `${t('exactValueHint')}: ${row.estimateMax !== undefined ? fmtExactRange(row.estimate.total, row.estimateMax) : priceText(row.estimate.total, currency, rate)} ${currency}` : ''"
                  >
                    <template v-if="row.estimate">
                      {{ currency === 'RMB' ? '¥' : '$' }}{{ row.estimateMax !== undefined ? fmtRange(row.estimate.total, row.estimateMax) : fmt(row.estimate.total) }}
                    </template>
                    <template v-else>—</template>
                  </span>
                  <small v-if="row.model.providerOnly" class="tier-ignored-tag">{{ t('providerEstimateNote') }}</small>
                  <small v-else-if="row.hasTiers" class="tier-ignored-tag" :title="t('tierIgnoredHint')">{{ t('baseRate').split('（')[0]!.split('(')[0] }}</small>
                  <div v-if="showBars && row.estimate" class="price-bar-track" aria-hidden="true">
                    <span class="price-bar-fill bar-estimate" :style="{ width: barWidth(row.estimate.total, 'estimate') }"></span>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>

          <div v-else class="empty-state">
            <span class="empty-icon"><AppIcon name="search" /></span>
            <h3>{{ t('noResults') }}</h3>
            <p>{{ searchResult.ambiguous ? t('ambiguous') : t('noResultsNote') }}</p>
            <button class="primary-button" @click="reset">{{ t('reset') }}</button>
          </div>

          <div class="table-footnote">
            <AppIcon name="info" />
            <p>{{ t('zeroNote') }}</p>
          </div>
        </div>

        <p class="exchange-note">
          {{ t('exchange') }}: <b>1 USD = {{ priceText(rate, 'RMB', rate) }} RMB</b>
          <span>{{ t('exchangeNote') }}</span>
        </p>
      </section>
    </div>

    <section class="reading-guide" aria-labelledby="guide-heading">
      <div class="guide-heading">
        <p class="eyebrow">{{ t('eyebrow') }}</p>
        <h2 id="guide-heading">{{ t('guideTitle') }}</h2>
        <p>{{ t('guideIntro') }}</p>
      </div>
      <div class="guide-grid">
        <article class="guide-card surface">
          <span class="guide-number">01</span>
          <h3>{{ t('guidePeriodTitle') }}</h3>
          <p>{{ t('guidePeriod') }}</p>
        </article>
        <article class="guide-card surface">
          <span class="guide-number">02</span>
          <h3>{{ t('guideContextTitle') }}</h3>
          <p>{{ t('guideContext') }}</p>
        </article>
        <article class="guide-card surface">
          <span class="guide-number">03</span>
          <h3>{{ t('guideTimeTitle') }}</h3>
          <p>{{ t('guideTime') }}</p>
        </article>
      </div>
    </section>
  </main>

  <footer class="site-footer">
    <div>
      <a class="footer-brand" href="#top">{{ t('brand') }}</a>
      <p>{{ t('footerNote') }}</p>
    </div>
    <nav>
      <a :href="tokenUsageUrl" target="_blank" rel="noopener noreferrer" :title="t('tokenUsageTitle')">
        dsh-token-usage<AppIcon name="arrow" />
      </a>
      <a :href="`${sourceUrl}/blob/master/${language === 'zh' ? 'README_zh.md' : 'README.md'}`" target="_blank" rel="noopener noreferrer">
        {{ t('specification') }}<AppIcon name="arrow" />
      </a>
      <a :href="dataUrl" download="model_pricing.json">JSON<AppIcon name="download" /></a>
      <a href="#top">{{ t('backTop') }}<AppIcon name="arrow" /></a>
    </nav>
  </footer>

  <!-- Floating Compare Tray (appears only when >=1 model selected) -->
  <Transition name="tray-rise">
    <div v-if="comparedModels.length" class="compare-tray" role="region" :aria-label="t('compareTitle')">
      <div class="compare-tray-models">
        <span class="compare-tray-count">{{ t('compareBarCount').replace('{count}', String(comparedModels.length)) }}</span>
        <span v-for="m in comparedModels" :key="m.modelId" class="tray-chip">
          <i class="family-dot" :style="{ '--fam-dark': familyColor(m.family).color, '--fam-light': familyColor(m.family).lightColor }"></i>
          <span>{{ m.modelId }}</span>
          <button type="button" :aria-label="`${t('compareClear')} ${m.modelId}`" @click="toggleCompare(m.modelId)">
            <AppIcon name="close" />
          </button>
        </span>
      </div>
      <div class="compare-tray-actions">
        <button type="button" class="studio-action-btn" @click="comparedIds = []; compareOpen = false">{{ t('compareClear') }}</button>
        <button
          type="button"
          class="primary-button compare-launch-btn"
          :disabled="comparedModels.length < 2"
          :title="comparedModels.length < 2 ? t('compareNeedTwo') : t('compareOpen')"
          @click="compareOpen = true"
        >
          <AppIcon name="compare" />
          <span>{{ comparedModels.length < 2 ? t('compareNeedTwo') : t('compareOpen') }}</span>
        </button>
      </div>
    </div>
  </Transition>

  <!-- Right-side Model Inspector Drawer -->
  <ModelInspector
    :model="inspectedRow?.model"
    :family-label="inspectedRow ? familyName(inspectedRow.model) : undefined"
    :estimate="inspectedRow?.estimate"
    :usage="calculatorUsage"
    :calendars="table?.calendars"
    :providers="table?.providers"
    :initial-provider-id="exactMatch && exactMatch.model.modelId === inspectedRow?.model.modelId ? exactMatch.providerId : undefined"
    :language="language"
    :currency="currency"
    :rate="rate"
    :now="now"
    :exact="exactPrecision"
    :is-compared="inspectedRow ? comparedIds.includes(inspectedRow.model.modelId) : false"
    :compare-disabled="comparedIds.length >= 4"
    :has-prev="inspectedIndex > 0"
    :has-next="inspectedIndex >= 0 && inspectedIndex < rows.length - 1"
    @close="inspectedId = ''"
    @prev="stepInspector(-1)"
    @next="stepInspector(1)"
    @toggle-compare="toggleCompare"
  />

  <!-- Side-by-Side Compare Modal -->
  <CompareModal
    :open="compareOpen"
    :models="comparedModels"
    :family-name="familyName"
    :usage="calculatorUsage"
    :calendars="table?.calendars"
    :providers="table?.providers"
    :language="language"
    :currency="currency"
    :rate="rate"
    :now="now"
    :exact="exactPrecision"
    @close="compareOpen = false"
    @remove="toggleCompare"
    @inspect="id => { compareOpen = false; inspectedId = id; }"
  />
</template>
