<script setup lang="ts">
import AppIcon from './AppIcon.vue';
import type { Currency, Language } from '../lib/pricing.ts';
import { text } from '../lib/i18n.ts';

export type ThemeMode = 'dark' | 'light' | 'system';

const props = defineProps<{
  language: Language;
  currency: Currency;
  theme: ThemeMode;
  version?: number;
  sourceUrl: string;
  tokenUsageUrl: string;
  dataUrl: string;
}>();

const emit = defineEmits<{
  'update:language': [value: Language];
  'update:currency': [value: Currency];
  'update:theme': [value: ThemeMode];
}>();

const t = (key: Parameters<typeof text>[1]) => text(props.language, key);

function cycleTheme() {
  const order: ThemeMode[] = ['dark', 'light', 'system'];
  const next = order[(order.indexOf(props.theme) + 1) % order.length]!;
  emit('update:theme', next);
}
</script>

<template>
  <header class="site-header">
    <div class="header-inner">
      <div class="header-left">
        <a class="brand" href="#top">
          <span class="brand-mark" aria-hidden="true">
            <AppIcon name="table" />
          </span>
          <span class="brand-text">{{ t('brand') }}</span>
        </a>
        <span v-if="version !== undefined" class="version-pill" :title="`${t('version')} v${version}`">
          <span class="live-pulse" aria-hidden="true"></span>
          v{{ version }}
        </span>
      </div>

      <div class="header-actions">
        <div class="segmented" role="group" :aria-label="t('currency')">
          <button type="button" :class="{ selected: currency === 'RMB' }" :aria-pressed="currency === 'RMB'" @click="emit('update:currency', 'RMB')">¥ RMB</button>
          <button type="button" :class="{ selected: currency === 'USD' }" :aria-pressed="currency === 'USD'" @click="emit('update:currency', 'USD')">$ USD</button>
        </div>

        <div class="segmented" role="group" :aria-label="t('language')">
          <button type="button" :class="{ selected: language === 'zh' }" :aria-pressed="language === 'zh'" lang="zh-CN" @click="emit('update:language', 'zh')">中</button>
          <button type="button" :class="{ selected: language === 'en' }" :aria-pressed="language === 'en'" lang="en" @click="emit('update:language', 'en')">EN</button>
        </div>

        <button
          type="button"
          class="icon-pill"
          :aria-label="`${t('theme')}: ${theme === 'dark' ? t('themeDark') : theme === 'light' ? t('themeLight') : t('themeSystem')}`"
          :title="`${t('theme')}: ${theme === 'dark' ? t('themeDark') : theme === 'light' ? t('themeLight') : t('themeSystem')}`"
          @click="cycleTheme"
        >
          <AppIcon :name="theme === 'dark' ? 'moon' : theme === 'light' ? 'sun' : 'monitor'" />
          <span class="pill-label">{{ theme === 'dark' ? t('themeDark') : theme === 'light' ? t('themeLight') : t('themeSystem') }}</span>
        </button>

        <a class="icon-pill icon-pill-eco" :href="tokenUsageUrl" target="_blank" rel="noopener noreferrer" :title="t('tokenUsageTitle')">
          <AppIcon name="spark" />
          <span class="pill-label">dsh-token-usage</span>
        </a>

        <a class="icon-pill" :href="dataUrl" download="model_pricing.json" :title="t('download')">
          <AppIcon name="download" />
          <span class="pill-label">JSON</span>
        </a>

        <a class="icon-pill" :href="sourceUrl" target="_blank" rel="noopener noreferrer" aria-label="GitHub" title="GitHub">
          <AppIcon name="github" />
          <span class="pill-label">GitHub</span>
        </a>
      </div>
    </div>
  </header>
</template>
