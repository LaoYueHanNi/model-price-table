<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import AppIcon from './AppIcon.vue';
import { formatTokenInput, parseTokenCount, parseTokenInputs, tokenFields, tokenInputs, usagePresets } from '../lib/calculator.ts';
import type { TokenField, TokenInputs } from '../lib/calculator.ts';
import { dateText } from '../lib/pricing.ts';
import type { Language } from '../lib/pricing.ts';
import { text } from '../lib/i18n.ts';

const props = defineProps<{ expanded: boolean; language: Language; now: number }>();
const emit = defineEmits<{ minimize: []; disable: [] }>();
const panel = ref<HTMLElement>();
const inputs = defineModel<TokenInputs>({ required: true });
const t = (key: Parameters<typeof text>[1]) => text(props.language, key);
const usage = computed(() => parseTokenInputs(inputs.value));
const totalTokens = computed(() => {
  const current = usage.value;
  return current ? tokenFields.reduce((sum, field) => sum + current[field], 0) : undefined;
});
const number = (value: number) => new Intl.NumberFormat('en-US').format(value);
const activePreset = computed(() => usagePresets.find(preset => tokenFields.every(field => usage.value?.[field] === preset.tokens[field]))?.id);
const presetLabel = {
  translation: 'translationPreset',
  codingLargeContext: 'codingLargeContextPreset',
  codingHigh: 'codingHighPreset',
  codingLow: 'codingLowPreset',
} as const;
const codingPresets = usagePresets.filter(preset => preset.id !== 'translation');
const activeCoding = computed(() => codingPresets.find(preset => preset.id === activePreset.value));
const codingDialog = ref<HTMLDialogElement>();
const codingTrigger = ref<HTMLButtonElement>();
const codingOpen = ref(false);

const bucketDotClass: Record<TokenField, string> = {
  input: 'bucket-dot-input',
  output: 'bucket-dot-output',
  cacheRead: 'bucket-dot-cache-read',
  cacheCreation: 'bucket-dot-cache-write',
};

watch(() => props.expanded, async expanded => {
  if (expanded) {
    await nextTick();
    panel.value?.focus({ preventScroll: true });
  } else {
    codingDialog.value?.close();
  }
});

function updateInput(field: TokenField, event: Event) {
  if ((event as InputEvent).isComposing) return;
  const input = event.target as HTMLInputElement;
  const raw = input.value;
  const formatted = formatTokenInput(raw);
  const start = input.selectionStart ?? raw.length;
  const end = input.selectionEnd ?? start;
  const caret = (offset: number) => {
    const characters = raw.slice(0, offset).replaceAll(',', '').length;
    let position = 0;
    let counted = 0;
    while (position < formatted.length && counted < characters) {
      if (formatted[position] !== ',') counted++;
      position++;
    }
    return position;
  };
  inputs.value = { ...inputs.value, [field]: formatted };
  if (formatted !== raw) {
    input.value = formatted;
    input.setSelectionRange(caret(start), caret(end));
  }
}

function skipSeparator(event: KeyboardEvent) {
  const input = event.target as HTMLInputElement;
  const position = input.selectionStart;
  if (position === null || position !== input.selectionEnd || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === 'Backspace' && input.value[position - 1] === ',') input.setSelectionRange(position - 1, position - 1);
  if (event.key === 'Delete' && input.value[position] === ',') input.setSelectionRange(position + 1, position + 1);
}

function minimizeOnEscape() {
  if (!codingOpen.value) emit('minimize');
}

function compactTokens(value: number) {
  if (value >= 1000000) return `${Math.floor(value / 10000) / 100}M`;
  if (value >= 1000) return `${Math.floor(value / 100) / 10}K`;
  return String(value);
}

function presetName(preset: typeof codingPresets[number]) {
  const inputTotal = preset.tokens.input + preset.tokens.cacheRead + preset.tokens.cacheCreation;
  const hitRate = preset.tokens.cacheRead / inputTotal * 100;
  return t(presetLabel[preset.id]).replace('{hitRate}', hitRate.toFixed(1));
}

function openCoding() {
  codingTrigger.value?.focus();
  codingDialog.value?.showModal();
  codingOpen.value = true;
}

function selectCoding(preset: typeof codingPresets[number]) {
  inputs.value = tokenInputs(preset.tokens);
  codingDialog.value?.close();
}

function closeBackdrop(event: MouseEvent) {
  if (event.target !== codingDialog.value) return;
  const bounds = codingDialog.value.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) {
    codingDialog.value.close();
  }
}
</script>

<template>
  <section
    id="cost-calculator"
    ref="panel"
    class="cost-studio surface"
    tabindex="-1"
    aria-labelledby="calculator-heading"
    @keydown.esc="minimizeOnEscape"
  >
    <div class="studio-head">
      <div class="studio-title-group">
        <h2 id="calculator-heading"><AppIcon name="calculator" />{{ t('calculatorTitle') }}</h2>
        <span class="studio-badge">{{ t('baseRate') }}</span>
      </div>
      <div class="studio-head-actions">
        <span class="studio-total">
          {{ t('estimatedTokens') }}
          <b>{{ totalTokens !== undefined ? number(totalTokens) : '—' }}</b>
          <small>tokens</small>
        </span>
        <button class="studio-action-btn" type="button" :title="t('minimizeCalculator')" @click="emit('minimize')">
          {{ t('doneCalculator') }}
        </button>
        <button class="studio-action-btn studio-action-danger" type="button" @click="emit('disable')">
          {{ t('hideCalculator') }}
        </button>
      </div>
    </div>

    <!-- Scenario chips inspired by dsh-token-usage PricingOverviewDialog -->
    <div class="scenario-row" role="group" :aria-label="t('exampleCases')">
      <button
        type="button"
        class="scenario-chip"
        :aria-pressed="activePreset === 'translation'"
        @click="inputs = tokenInputs(usagePresets[0].tokens)"
      >
        <span class="scenario-dot" aria-hidden="true"></span>
        <span class="scenario-name">{{ t('translationPreset') }}</span>
        <span class="scenario-desc">{{ t('translationDescription') }}</span>
      </button>

      <button
        v-for="preset in codingPresets"
        :key="preset.id"
        type="button"
        class="scenario-chip"
        :aria-pressed="activePreset === preset.id"
        @click="inputs = tokenInputs(preset.tokens)"
      >
        <span class="scenario-dot" aria-hidden="true"></span>
        <span class="scenario-name">Coding · {{ presetName(preset) }}</span>
        <span class="scenario-desc">{{ compactTokens(preset.tokens.cacheRead) }} read</span>
      </button>

      <button
        ref="codingTrigger"
        type="button"
        class="scenario-chip scenario-more"
        :aria-pressed="!!activeCoding"
        :aria-expanded="codingOpen"
        aria-controls="coding-presets"
        aria-haspopup="dialog"
        @click="openCoding"
      >
        <span class="scenario-name">{{ t('codingScenario') }}</span>
        <AppIcon name="chevron" />
      </button>
    </div>

    <!-- Flat 4-bucket inline capsule inspired by token-usage .buckets -->
    <div class="bucket-capsule">
      <label v-for="field in tokenFields" :key="field" class="bucket-cell" :for="`tokens-${field}`">
        <span class="bucket-label">
          <i class="bucket-dot" :class="bucketDotClass[field]" aria-hidden="true"></i>
          <span>{{ t(field) }}</span>
          <small v-if="usage && usage[field] >= 1000" class="bucket-compact">{{ compactTokens(usage[field]) }}</small>
        </span>
        <input
          :id="`tokens-${field}`"
          class="bucket-input"
          :value="inputs[field]"
          type="text"
          inputmode="numeric"
          autocomplete="off"
          spellcheck="false"
          :aria-invalid="parseTokenCount(inputs[field]) === undefined"
          :aria-describedby="usage ? 'token-count-note' : 'token-count-note token-count-error'"
          @input="updateInput(field, $event)"
          @compositionend="updateInput(field, $event)"
          @keydown="skipSeparator"
        />
      </label>
    </div>

    <p v-if="!usage" id="token-count-error" class="studio-error" role="status">{{ t('invalidTokenCount') }}</p>

    <details class="studio-help">
      <summary>
        <span>{{ t('calculatorHelp') }}</span>
        <span class="studio-time">
          {{ t('estimateTime') }}
          <time :datetime="new Date(now * 1000).toISOString()">{{ dateText(now, language) }}</time>
          UTC+08:00
        </span>
      </summary>
      <div class="studio-help-body">
        <p id="token-count-note">{{ t('tokenCountNote') }}</p>
        <p>{{ t('baseEstimateNote') }}</p>
        <p>{{ t('presetNote') }}</p>
      </div>
    </details>

    <dialog
      id="coding-presets"
      ref="codingDialog"
      class="geek-dialog"
      aria-labelledby="coding-dialog-heading"
      aria-describedby="coding-dialog-note"
      @close="codingOpen = false"
      @click="closeBackdrop"
    >
      <div class="dialog-head">
        <div>
          <h3 id="coding-dialog-heading">{{ t('codingOptions') }}</h3>
          <p id="coding-dialog-note" class="dialog-sub">{{ t('codingOptionsNote') }}</p>
        </div>
        <button class="dialog-close" type="button" :aria-label="t('closeCases')" @click="codingDialog?.close()">
          <AppIcon name="close" />
        </button>
      </div>
      <div class="coding-options">
        <button
          v-for="preset in codingPresets"
          :key="preset.id"
          type="button"
          class="coding-option-card surface"
          :class="{ selected: activePreset === preset.id }"
          :aria-pressed="activePreset === preset.id"
          @click="selectCoding(preset)"
        >
          <span class="coding-option-title">{{ presetName(preset) }}</span>
          <div class="coding-option-grid">
            <small v-for="field in tokenFields" :key="field">
              <span><i class="bucket-dot" :class="bucketDotClass[field]" aria-hidden="true"></i>{{ t(field) }}</span>
              <b :title="number(preset.tokens[field])" :aria-label="number(preset.tokens[field])">{{ compactTokens(preset.tokens[field]) }}</b>
            </small>
          </div>
        </button>
      </div>
    </dialog>
  </section>
</template>
