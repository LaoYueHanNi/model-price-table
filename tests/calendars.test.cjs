'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const pricing = JSON.parse(fs.readFileSync(path.join(root, 'model_pricing.json'), 'utf8'));

function isValidDateKey(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
}

function chinaClockAndDate(iso) {
  const unixSeconds = Date.parse(iso) / 1000;
  const shifted = new Date((unixSeconds + 8 * 3600) * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  const minute = shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
  const w = shifted.getUTCDay();
  return { dayKey: `${y}-${m}-${d}`, minute, weekday: w === 0 ? 7 : w };
}

function slotMatchesAt(slot, iso, calendars) {
  const { dayKey, minute, weekday } = chinaClockAndDate(iso);
  const cal = slot.calendar ? calendars?.[slot.calendar] : undefined;
  let dayActive;
  if (cal) {
    if (cal.offDays?.includes(dayKey)) return false;
    dayActive = cal.workDays?.includes(dayKey) ? true : (slot.daysOfWeek ?? [1, 2, 3, 4, 5, 6, 7]).includes(weekday);
  } else {
    dayActive = (slot.daysOfWeek ?? [1, 2, 3, 4, 5, 6, 7]).includes(weekday);
  }
  return dayActive && slot.windows.some((w) => w.startMinute <= minute && minute < w.endMinute);
}

test('calendars entries are valid, sorted, deduplicated, and disjoint between offDays and workDays', () => {
  assert.ok(pricing.calendars && typeof pricing.calendars === 'object');
  assert.ok(pricing.calendars['cn-holidays'], 'missing cn-holidays calendar');
  for (const [id, cal] of Object.entries(pricing.calendars)) {
    assert.match(id, /^[a-z0-9-]+$/);
    const offDays = cal.offDays ?? [];
    const workDays = cal.workDays ?? [];
    for (const day of offDays) assert.ok(isValidDateKey(day), `${id}.offDays invalid: ${day}`);
    for (const day of workDays) assert.ok(isValidDateKey(day), `${id}.workDays invalid: ${day}`);
    assert.equal(new Set(offDays).size, offDays.length, `${id}.offDays duplicate`);
    assert.equal(new Set(workDays).size, workDays.length, `${id}.workDays duplicate`);
    assert.deepEqual([...offDays].sort(), offDays, `${id}.offDays should stay sorted`);
    assert.deepEqual([...workDays].sort(), workDays, `${id}.workDays should stay sorted`);
    const offSet = new Set(offDays);
    for (const day of workDays) {
      assert.ok(!offSet.has(day), `${id}: ${day} appears in both offDays and workDays`);
    }
  }
  const cn = pricing.calendars['cn-holidays'];
  assert.equal(cn.workDays, undefined, 'cn-holidays keeps weekends off-peak even on make-up workdays');
  assert.equal(cn.offDays.length, 62);
});

test('every dailySlot.calendar reference exists and DeepSeek weekday slots bind cn-holidays', () => {
  const calendars = pricing.calendars ?? {};
  const deepseekWeekdayModels = new Set([
    'deepseek-v4-flash',
    'deepseek-v4-flash-vision-exp',
    'deepseek-v4.1-flash',
    'deepseek-v4-pro',
  ]);
  let deepseekBoundSlots = 0;

  function checkNode(modelId, node) {
    for (const slot of node.dailySlots ?? []) {
      if (slot.calendar !== undefined) {
        assert.ok(Object.prototype.hasOwnProperty.call(calendars, slot.calendar), `${modelId}: unknown calendar ${slot.calendar}`);
      }
      if (deepseekWeekdayModels.has(modelId) && Array.isArray(slot.daysOfWeek)) {
        assert.equal(slot.calendar, 'cn-holidays', `${modelId}: weekday peak slot must reference cn-holidays`);
        deepseekBoundSlots++;
      }
    }
    for (const tier of node.contextTiers ?? []) checkNode(modelId, tier);
  }

  for (const model of pricing.models) {
    checkNode(model.modelId, model);
    for (const rule of model.timeRules ?? []) checkNode(model.modelId, rule);
  }
  assert.equal(deepseekBoundSlots, 7);
});

test('DeepSeek V4 holiday policy: statutory holidays and make-up weekends are off-peak, regular weekdays are peak', () => {
  const model = pricing.models.find((m) => m.modelId === 'deepseek-v4.1-flash');
  assert.ok(model);
  const slot = model.dailySlots[0];
  assert.equal(slotMatchesAt(slot, '2026-10-01T10:00:00+08:00', pricing.calendars), false);
  assert.equal(slotMatchesAt(slot, '2026-10-05T15:00:00+08:00', pricing.calendars), false);
  assert.equal(slotMatchesAt(slot, '2026-10-10T10:00:00+08:00', pricing.calendars), false);
  assert.equal(slotMatchesAt(slot, '2026-10-08T10:00:00+08:00', pricing.calendars), true);
  assert.equal(slotMatchesAt(slot, '2027-02-08T10:00:00+08:00', pricing.calendars), false);
  assert.equal(slotMatchesAt(slot, '2027-02-14T10:00:00+08:00', pricing.calendars), false);
  assert.equal(slotMatchesAt(slot, '2027-02-15T10:00:00+08:00', pricing.calendars), true);
});
