import assert from 'node:assert/strict';
import test from 'node:test';
import { readValidatedSource, validatePricing } from '../scripts/validate-data.mjs';

const table = JSON.parse(readValidatedSource());
const fixture = () => ({ version: 1, updatedAt: 0, currency: 'RMB', models: [{ modelId: 'a', inputCostPerMillion: 1, outputCostPerMillion: 2, cacheReadCostPerMillion: 0, cacheCreationCostPerMillion: 0 }] });
const daily = daysOfWeek => ({ label: 'peak', windows: [{ startMinute: 480, endMinute: 720 }], ...(daysOfWeek ? { daysOfWeek } : {}), inputCostPerMillion: 2, outputCostPerMillion: 3, cacheReadCostPerMillion: 0, cacheCreationCostPerMillion: 0 });

test('the source validates and strict schema rejects added fields and missing costs', () => {
  assert.equal(validatePricing(table), table);
  const extra = fixture(); extra.models[0].price = 42;
  assert.throws(() => validatePricing(extra), /additional properties/);
  const missing = fixture(); delete missing.models[0].inputCostPerMillion;
  assert.throws(() => validatePricing(missing), /required property/);
});

test('overlapping schedules fail only when their weekdays intersect', () => {
  const value = fixture();
  value.models[0].dailySlots = [daily([1]), daily([2])];
  assert.doesNotThrow(() => validatePricing(value));
  value.models[0].dailySlots[1].daysOfWeek = [1];
  assert.throws(() => validatePricing(value), /overlapping daily windows/);
  value.models[0].dailySlots = [daily(), daily([7])];
  assert.throws(() => validatePricing(value), /overlapping daily windows/);
});

test('invalid windows, duplicate thresholds, and overlapping closed periods are rejected', () => {
  const value = fixture();
  value.models[0].dailySlots = [daily()];
  value.models[0].dailySlots[0].windows[0].endMinute = 480;
  assert.throws(() => validatePricing(value), /invalid daily window/);
  delete value.models[0].dailySlots;
  const cost = { inputCostPerMillion: 1, outputCostPerMillion: 2, cacheReadCostPerMillion: 0, cacheCreationCostPerMillion: 0 };
  value.models[0].contextTiers = [{ threshold: 100, ...cost }, { threshold: 100, ...cost }];
  assert.throws(() => validatePricing(value), /duplicate values/);
  delete value.models[0].contextTiers;
  value.models[0].timeRules = [{ label: 'one', startTime: 0, endTime: 100, ...cost }, { label: 'two', startTime: 100, endTime: 200, ...cost }];
  assert.throws(() => validatePricing(value), /overlapping absolute time ranges/);
});

test('case collisions, nonportable patterns, and cross-model alias matches are rejected', () => {
  const value = fixture();
  value.models.push({ ...value.models[0], modelId: 'A' });
  assert.throws(() => validatePricing(value), /duplicate values/);
  value.models[1].modelId = 'b';
  value.models[1].aliasPatterns = ['^a$'];
  assert.throws(() => validatePricing(value), /Cross-model alias pattern/);
  value.models[1].aliasPatterns = ['^b.*$'];
  assert.throws(() => validatePricing(value), /Nonportable/);
  value.models[1].aliasPatterns = [];
  value.models[0].aliases = ['shared']; value.models[1].aliases = ['SHARED'];
  assert.throws(() => validatePricing(value), /Ambiguous historical alias/);
});

test('a zero exchange rate cannot reach the currency conversion UI', () => {
  const value = fixture(); value.usdExchangeRate = 0;
  assert.throws(() => validatePricing(value), /must be positive/);
});

test('calendar references, date validity, disjointness, and workDay overlap are validated', () => {
  const unknownRef = fixture();
  unknownRef.models[0].dailySlots = [{ ...daily([1, 2, 3, 4, 5]), calendar: 'missing-cal' }];
  assert.throws(() => validatePricing(unknownRef), /unknown calendar reference/);

  const badDate = fixture();
  badDate.calendars = { demo: { offDays: ['2026-02-30'] } };
  assert.throws(() => validatePricing(badDate), /invalid calendar date/);

  const conflict = fixture();
  conflict.calendars = { demo: { offDays: ['2026-10-01'], workDays: ['2026-10-01'] } };
  assert.throws(() => validatePricing(conflict), /both offDays and workDays/);

  const workDayOverlap = fixture();
  workDayOverlap.calendars = { sat: { workDays: ['2026-10-10'] } };
  workDayOverlap.models[0].dailySlots = [
    { ...daily([1, 2, 3, 4, 5]), calendar: 'sat' },
    daily([6]),
  ];
  assert.throws(() => validatePricing(workDayOverlap), /overlapping daily windows/);
});

test('providers registry, provider references, aliases, and providerOnly constraints are validated', () => {
  const zeroCost = { inputCostPerMillion: 0, outputCostPerMillion: 0, cacheReadCostPerMillion: 0, cacheCreationCostPerMillion: 0 };
  const paidCost = { inputCostPerMillion: 1, outputCostPerMillion: 4, cacheReadCostPerMillion: 0.1, cacheCreationCostPerMillion: 0 };

  const valid = fixture();
  valid.providers = {
    commandcode: { label: 'Command Code', kind: 'gateway', aliases: ['command-code'], url: 'https://commandcode.ai' },
  };
  valid.models[0] = { modelId: 'fast-only', ...zeroCost, providerOnly: true, providers: [{ providerId: 'commandcode', ...paidCost }] };
  assert.doesNotThrow(() => validatePricing(valid));

  const unknownProvider = structuredClone(valid);
  unknownProvider.models[0].providers[0].providerId = 'missing-provider';
  assert.throws(() => validatePricing(unknownProvider), /unknown provider reference/);

  const dupProvider = structuredClone(valid);
  dupProvider.models[0].providers.push({ providerId: 'commandcode', ...paidCost });
  assert.throws(() => validatePricing(dupProvider), /duplicate provider pricing/);

  const ambiguousAlias = structuredClone(valid);
  ambiguousAlias.providers.other = { label: 'Other', aliases: ['COMMAND-CODE'] };
  assert.throws(() => validatePricing(ambiguousAlias), /Ambiguous provider alias/);

  const emptyProviderOnly = structuredClone(valid);
  emptyProviderOnly.models[0].providers = [];
  assert.throws(() => validatePricing(emptyProviderOnly), /at least one provider entry/);

  const nonzeroRoot = structuredClone(valid);
  nonzeroRoot.models[0].inputCostPerMillion = 1;
  assert.throws(() => validatePricing(nonzeroRoot), /root costs must be 0/);

  const rootSlots = structuredClone(valid);
  rootSlots.models[0].dailySlots = [daily([1])];
  assert.throws(() => validatePricing(rootSlots), /must not define root pricing rules/);

  const providerOverlap = structuredClone(valid);
  providerOverlap.models[0].providers[0].dailySlots = [daily([1]), daily([1])];
  assert.throws(() => validatePricing(providerOverlap), /overlapping daily windows/);
});
