<script setup lang="ts">
import AppIcon from './AppIcon.vue';
import { familyColor } from '../lib/families.ts';
import type { Language } from '../lib/pricing.ts';
import { text } from '../lib/i18n.ts';

export type FamilyEntry = { id: string; label: string; count: number };

const props = defineProps<{
  families: FamilyEntry[];
  selectedFamily: string;
  totalModels: number;
  language: Language;
  dataUrl: string;
}>();

const emit = defineEmits<{ 'update:selectedFamily': [value: string] }>();
const t = (key: Parameters<typeof text>[1]) => text(props.language, key);
</script>

<template>
  <aside class="family-sidebar" :aria-label="t('family')">
    <div class="sidebar-header">
      <p class="sidebar-heading">{{ t('family') }}</p>
      <span class="sidebar-total">{{ families.length }}</span>
    </div>

    <nav class="family-nav">
      <button
        type="button"
        class="family-item"
        :class="{ active: !selectedFamily }"
        :aria-pressed="!selectedFamily"
        @click="emit('update:selectedFamily', '')"
      >
        <span class="family-item-main">
          <span class="family-dot all-dot" aria-hidden="true"></span>
          <span class="family-label">{{ t('all') }}</span>
        </span>
        <span class="family-count">{{ totalModels }}</span>
      </button>

      <button
        v-for="family in families"
        :key="family.id"
        type="button"
        class="family-item"
        :class="{ active: selectedFamily === family.id }"
        :aria-pressed="selectedFamily === family.id"
        :style="{ '--fam-dark': familyColor(family.id).color, '--fam-light': familyColor(family.id).lightColor }"
        @click="emit('update:selectedFamily', family.id)"
      >
        <span class="family-item-main">
          <span class="family-dot" aria-hidden="true"></span>
          <span class="family-label">{{ family.label }}</span>
        </span>
        <span class="family-count">{{ family.count }}</span>
      </button>
    </nav>

    <a class="sidebar-download" :href="dataUrl" download="model_pricing.json">
      <AppIcon name="download" />
      <span>{{ t('download') }}</span>
    </a>
  </aside>
</template>
