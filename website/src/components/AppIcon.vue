<script setup lang="ts">
export type IconName =
  | 'table'
  | 'search'
  | 'arrow'
  | 'download'
  | 'external'
  | 'chevron'
  | 'close'
  | 'clock'
  | 'info'
  | 'calculator'
  | 'github'
  | 'sun'
  | 'moon'
  | 'monitor'
  | 'copy'
  | 'check'
  | 'compare'
  | 'sliders'
  | 'spark'
  | 'layers'
  | 'link'
  | 'barChart';

defineProps<{ name: IconName }>();

const paths: Record<Exclude<IconName, 'github'>, string> = {
  table: 'M4 5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5z M4 10h16 M10 4v16 M4 15h16',
  search: 'M21 21l-4.4-4.4 M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0',
  arrow: 'M7 17L17 7 M8 7h9v9',
  download: 'M12 3v12 M7.5 10.5L12 15l4.5-4.5 M4 17v3h16v-3',
  external: 'M14 4h6v6 M20 4l-9 9 M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5',
  chevron: 'M9 5l7 7-7 7',
  close: 'M6 6l12 12 M6 18L18 6',
  clock: 'M12 7.5v4.5l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
  info: 'M12 11v5 M12 7.5h.01 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
  calculator: 'M5 3h14a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M8 7h8v3H8z M8 14h1 M12 14h1 M16 14h1 M8 18h1 M12 18h1 M16 18h1',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v2 M12 20v2 M4.93 4.93l1.41 1.41 M17.66 17.66l1.41 1.41 M2 12h2 M20 12h2 M4.93 19.07l1.41-1.41 M17.66 6.34l1.41-1.41',
  moon: 'M20.2 14.4A8.2 8.2 0 0 1 9.6 3.8a8.2 8.2 0 1 0 10.6 10.6z',
  monitor: 'M4 5h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z M8 20h8 M12 16v4',
  copy: 'M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  compare: 'M16 4h4v4 M15 9l5-5 M8 20H4v-4 M9 15l-5 5 M16 20h4v-4 M15 15l5 5 M8 4H4v4 M9 9L4 4',
  sliders: 'M4 7h16 M8 7a2 2 0 1 0 0-.01 M4 17h16 M16 17a2 2 0 1 0 0-.01',
  spark: 'M13 2L4.5 13H12l-1 9 8.5-11H12l1-9z',
  layers: 'M12 3L3 8l9 5 9-5-9-5z M3 13l9 5 9-5 M3 17.5l9 5 9-5',
  link: 'M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1.5 1.5 M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1.5-1.5',
  barChart: 'M5 20V13 M12 20V5 M19 20V9',
};
</script>

<template>
  <svg v-if="name === 'github'" class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 2C6.48 2 2 6.58 2 12.23c0 4.52 2.87 8.35 6.84 9.7.5.1.68-.22.68-.49 0-.24-.01-1.05-.01-1.9-2.78.62-3.37-1.22-3.37-1.22-.46-1.18-1.11-1.5-1.11-1.5-.91-.63.07-.62.07-.62 1 .07 1.53 1.06 1.53 1.06.9 1.57 2.35 1.12 2.92.86.09-.67.35-1.12.64-1.38-2.22-.26-4.56-1.14-4.56-5.08 0-1.12.39-2.04 1.03-2.76-.1-.26-.45-1.3.1-2.72 0 0 .84-.28 2.75 1.05a9.35 9.35 0 0 1 5 0c1.91-1.33 2.75-1.05 2.75-1.05.55 1.42.2 2.46.1 2.72.64.72 1.03 1.64 1.03 2.76 0 3.95-2.34 4.82-4.57 5.07.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.6.69.49A10.22 10.22 0 0 0 22 12.23C22 6.58 17.52 2 12 2Z" />
  </svg>
  <svg v-else class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path :d="paths[name]" />
  </svg>
</template>
