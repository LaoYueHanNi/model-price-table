<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import AppIcon from './AppIcon.vue';
import CostBreakdown from './CostBreakdown.vue';
import ModelDetails from './ModelDetails.vue';
import { familyColor } from '../lib/families.ts';
import { estimateCost } from '../lib/calculator.ts';
import type { CostEstimate, TokenUsage } from '../lib/calculator.ts';
import type { Currency, Language, Model, PricingCalendar, PricingRoot, ProviderMeta } from '../lib/pricing.ts';
import { text } from '../lib/i18n.ts';

const props = defineProps<{
  model?: Model;
  familyLabel?: string;
  estimate?: CostEstimate;
  usage?: TokenUsage;
  calendars?: Record<string, PricingCalendar>;
  providers?: Record<string, ProviderMeta>;
  initialProviderId?: string;
  language: Language;
  currency: Currency;
  rate: number;
  now: number;
  exact: boolean;
  isCompared: boolean;
  compareDisabled: boolean;
  hasPrev: boolean;
  hasNext: boolean;
}>();

const emit = defineEmits<{
  close: [];
  prev: [];
  next: [];
  toggleCompare: [modelId: string];
}>();

const t = (key: Parameters<typeof text>[1]) => text(props.language, key);
const drawerEl = ref<HTMLElement>();
const copied = ref<'id' | 'link' | ''>('');
const selectedProviderId = ref<string>('');
let timer: ReturnType<typeof setTimeout> | undefined;

function resolveInitialProvider(model?: Model, preferred?: string) {
  if (!model) return '';
  const entries = model.providers ?? [];
  if (preferred && entries.some(entry => entry.providerId === preferred)) return preferred;
  if (model.providerOnly && entries.length > 0) return entries[0]!.providerId;
  return '';
}

const activeRoot = computed<PricingRoot | undefined>(() => {
  if (!props.model) return undefined;
  if (selectedProviderId.value) {
    const match = (props.model.providers ?? []).find(entry => entry.providerId === selectedProviderId.value);
    if (match) return match;
  }
  return props.model;
});

const activeEstimate = computed<CostEstimate | undefined>(() => {
  if (!props.usage || !activeRoot.value) return props.estimate;
  return estimateCost(activeRoot.value, props.usage, props.now, props.calendars);
});

function flashCopied(kind: 'id' | 'link') {
  copied.value = kind;
  clearTimeout(timer);
  timer = setTimeout(() => { copied.value = ''; }, 1600);
}

async function copyId() {
  if (!props.model) return;
  try {
    await navigator.clipboard.writeText(props.model.modelId);
    flashCopied('id');
  } catch { /* ignore */ }
}

async function copyPermalink() {
  if (!props.model) return;
  const url = new URL(location.href);
  url.searchParams.set('lang', props.language);
  url.searchParams.set('currency', props.currency);
  url.hash = `#model=${encodeURIComponent(props.model.modelId)}`;
  try {
    await navigator.clipboard.writeText(url.toString());
    flashCopied('link');
  } catch { /* ignore */ }
}

function onKeydown(event: KeyboardEvent) {
  if (!props.model) return;
  if (event.key === 'Escape') {
    const activeDialog = document.querySelector('dialog[open]');
    if (activeDialog) return;
    event.preventDefault();
    emit('close');
  }
}

watch([() => props.model?.modelId, () => props.initialProviderId], async ([id, preferred]) => {
  selectedProviderId.value = resolveInitialProvider(props.model, preferred);
  if (id) {
    await nextTick();
    drawerEl.value?.scrollTo({ top: 0 });
  }
}, { immediate: true });

onMounted(() => window.addEventListener('keydown', onKeydown));
onUnmounted(() => { window.removeEventListener('keydown', onKeydown); clearTimeout(timer); });
</script>

<template>
  <Teleport to="body">
    <Transition name="inspector-fade">
      <div v-if="model" class="inspector-backdrop" @click="emit('close')"></div>
    </Transition>

    <Transition name="inspector-slide">
      <aside
        v-if="model"
        ref="drawerEl"
        class="inspector-drawer"
        role="dialog"
        aria-modal="false"
        :aria-label="`${t('inspectorTitle')}: ${model.modelId}`"
      >
        <div class="inspector-header">
          <div class="inspector-head-top">
            <span
              class="family-pill"
              :style="{ '--fam-dark': familyColor(model.family).color, '--fam-light': familyColor(model.family).lightColor }"
            >
              <i class="family-dot" aria-hidden="true"></i>
              {{ familyLabel }}
            </span>

            <div class="inspector-nav">
              <button type="button" class="icon-btn" :disabled="!hasPrev" :title="t('prevModel')" :aria-label="t('prevModel')" @click="emit('prev')">
                <AppIcon name="chevron" class="icon-up" />
              </button>
              <button type="button" class="icon-btn" :disabled="!hasNext" :title="t('nextModel')" :aria-label="t('nextModel')" @click="emit('next')">
                <AppIcon name="chevron" class="icon-down" />
              </button>
              <button type="button" class="icon-btn" :title="t('closeDetails')" :aria-label="t('closeDetails')" @click="emit('close')">
                <AppIcon name="close" />
              </button>
            </div>
          </div>

          <h2 class="inspector-model-id">{{ model.modelId }}</h2>

          <div class="inspector-actions">
            <button type="button" class="action-chip" @click="copyId">
              <AppIcon :name="copied === 'id' ? 'check' : 'copy'" />
              <span>{{ copied === 'id' ? t('copied') : t('copyId') }}</span>
            </button>
            <button type="button" class="action-chip" @click="copyPermalink">
              <AppIcon :name="copied === 'link' ? 'check' : 'link'" />
              <span>{{ copied === 'link' ? t('copied') : t('directLink') }}</span>
            </button>
            <button
              type="button"
              class="action-chip"
              :class="{ active: isCompared }"
              :disabled="!isCompared && compareDisabled"
              @click="emit('toggleCompare', model.modelId)"
            >
              <AppIcon :name="isCompared ? 'check' : 'compare'" />
              <span>{{ isCompared ? t('compareAdded') : t('compareAdd') }}</span>
            </button>
          </div>
        </div>

        <div class="inspector-body">
          <CostBreakdown
            v-if="activeEstimate && usage"
            :estimate="activeEstimate"
            :usage="usage"
            :language="language"
            :currency="currency"
            :rate="rate"
            :exact="exact"
          />
          <ModelDetails
            :model="model"
            :calendars="calendars"
            :providers="providers"
            :selected-provider-id="selectedProviderId"
            :language="language"
            :currency="currency"
            :rate="rate"
            :now="now"
            :exact="exact"
            @select-provider="selectedProviderId = $event"
          />
        </div>
      </aside>
    </Transition>
  </Teleport>
</template>
