<script setup lang="ts">
import { computed } from 'vue';
import { chinaClock, chinaTimeShort, minuteText } from '../lib/pricing.ts';
import type { DailySlot, Language } from '../lib/pricing.ts';
import { ruleLabel, text } from '../lib/i18n.ts';

const props = defineProps<{
  slots: DailySlot[];
  now: number;
  language: Language;
}>();

const t = (key: Parameters<typeof text>[1]) => text(props.language, key);
const nowMinute = computed(() => chinaClock(props.now).minute);
const nowPercent = computed(() => Math.min(100, Math.max(0, (nowMinute.value / 1440) * 100)));
const nowLabel = computed(() => chinaTimeShort(props.now));

const segments = computed(() =>
  props.slots.flatMap((slot, slotIdx) =>
    slot.windows.map((w, wIdx) => ({
      key: `${slotIdx}-${wIdx}`,
      left: `${(w.startMinute / 1440) * 100}%`,
      width: `${Math.max(0.6, ((w.endMinute - w.startMinute) / 1440) * 100)}%`,
      title: `${ruleLabel(slot.label, props.language)} · ${minuteText(w.startMinute)}–${minuteText(w.endMinute)}`,
    }))
  )
);
</script>

<template>
  <div class="timeline-card surface">
    <div class="timeline-head">
      <span class="timeline-title">{{ t('timelineTitle') }}</span>
      <div class="timeline-legend">
        <span><i class="swatch-peak"></i>{{ t('timelinePeakZone') }}</span>
        <span><i class="swatch-off"></i>{{ t('timelineOffPeakZone') }}</span>
        <span class="timeline-now-tag">{{ t('timelineNow') }} <b>{{ nowLabel }}</b></span>
      </div>
    </div>

    <div class="timeline-track" role="img" :aria-label="`${t('timelineTitle')} · ${t('timelineNow')} ${nowLabel}`">
      <div
        v-for="seg in segments"
        :key="seg.key"
        class="timeline-peak-seg"
        :style="{ left: seg.left, width: seg.width }"
        :title="seg.title"
      ></div>
      <div class="timeline-now-pin" :style="{ left: `${nowPercent}%` }" :title="`${t('timelineNow')}: ${nowLabel} UTC+08:00`"></div>
    </div>

    <div class="timeline-axis" aria-hidden="true">
      <span>00:00</span>
      <span>06:00</span>
      <span>12:00</span>
      <span>18:00</span>
      <span>24:00</span>
    </div>
  </div>
</template>
