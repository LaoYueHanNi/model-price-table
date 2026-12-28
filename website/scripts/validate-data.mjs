import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import Ajv from 'ajv';

const schema = JSON.parse(readFileSync(new URL('../../model_pricing.schema.json', import.meta.url), 'utf8'));
const ajv = new Ajv({ allErrors: true, strict: false });
ajv.addFormat('regex', value => { try { new RegExp(value, 'i'); return true; } catch { return false; } });
const schemaValid = ajv.compile(schema);
const fold = value => value.replace(/[A-Z]/g, letter => letter.toLowerCase());

function isValidDateKey(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
}

function isoWeekdayOfDateKey(dayKey) {
  const [y, m, d] = dayKey.split('-').map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

function slotAppliesOnDate(slot, dayKey, calendars) {
  const cal = slot.calendar ? calendars[slot.calendar] : undefined;
  if (cal?.offDays?.includes(dayKey)) return false;
  if (cal?.workDays?.includes(dayKey)) return true;
  return (slot.daysOfWeek ?? [1, 2, 3, 4, 5, 6, 7]).includes(isoWeekdayOfDateKey(dayKey));
}

function slotsCanCoincide(left, right, calendars) {
  const leftDays = left.daysOfWeek ?? [1, 2, 3, 4, 5, 6, 7];
  const rightDays = right.daysOfWeek ?? [1, 2, 3, 4, 5, 6, 7];
  if (rightDays.some(day => leftDays.includes(day))) return true;
  const workDays = new Set([
    ...(left.calendar ? calendars[left.calendar]?.workDays ?? [] : []),
    ...(right.calendar ? calendars[right.calendar]?.workDays ?? [] : []),
  ]);
  for (const dayKey of workDays) {
    if (slotAppliesOnDate(left, dayKey, calendars) && slotAppliesOnDate(right, dayKey, calendars)) return true;
  }
  return false;
}

export function validatePricing(table) {
  if (!schemaValid(table)) throw new Error(ajv.errorsText(schemaValid.errors, { separator: '\n' }));
  const fail = message => { throw new Error(message); };
  const unique = (values, path) => {
    if (new Set(values).size !== values.length) fail(`${path}: duplicate values`);
  };
  unique(table.models.map(model => fold(model.modelId)), 'models.modelId');
  unique((table.families ?? []).map(family => family.id), 'families.id');
  if (table.usdExchangeRate !== undefined && table.usdExchangeRate <= 0) fail('usdExchangeRate must be positive for currency conversion');
  const calendars = table.calendars ?? {};
  for (const [id, cal] of Object.entries(calendars)) {
    const offDays = cal.offDays ?? [];
    const workDays = cal.workDays ?? [];
    for (const day of offDays) if (!isValidDateKey(day)) fail(`calendars.${id}.offDays: invalid calendar date ${day}`);
    for (const day of workDays) if (!isValidDateKey(day)) fail(`calendars.${id}.workDays: invalid calendar date ${day}`);
    const offSet = new Set(offDays);
    for (const day of workDays) if (offSet.has(day)) fail(`calendars.${id}: ${day} cannot appear in both offDays and workDays`);
  }
  const providers = table.providers ?? {};
  const providerKeyOwners = new Map();
  for (const [id, provider] of Object.entries(providers)) {
    const foldedId = fold(id);
    if (providerKeyOwners.has(foldedId)) fail(`Duplicate provider key: ${id}`);
    providerKeyOwners.set(foldedId, id);
    for (const alias of provider.aliases ?? []) {
      if (/[\/\s]/.test(alias)) fail(`providers.${id}.aliases: invalid alias ${alias}`);
      const foldedAlias = fold(alias);
      if (providerKeyOwners.has(foldedAlias)) fail(`Ambiguous provider alias: ${alias}`);
      providerKeyOwners.set(foldedAlias, id);
    }
  }
  const aliasOwners = new Map();
  const patterns = [];
  function nodeValid(node, path) {
    const slots = node.dailySlots ?? [];
    for (const slot of slots) {
      if (slot.calendar !== undefined && !Object.prototype.hasOwnProperty.call(calendars, slot.calendar)) {
        fail(`${path}: unknown calendar reference ${slot.calendar}`);
      }
      for (const window of slot.windows) {
        if (window.startMinute >= window.endMinute) fail(`${path}: invalid daily window`);
      }
    }
    for (let a = 0; a < slots.length; a++) {
      for (let b = a; b < slots.length; b++) {
        const left = slots[a];
        const right = slots[b];
        if (!slotsCanCoincide(left, right, calendars)) continue;
        for (let i = 0; i < left.windows.length; i++) {
          for (let j = a === b ? i + 1 : 0; j < right.windows.length; j++) {
            const x = left.windows[i];
            const y = right.windows[j];
            if (x.startMinute < y.endMinute && y.startMinute < x.endMinute) fail(`${path}: overlapping daily windows`);
          }
        }
      }
    }
    unique((node.contextTiers ?? []).map(tier => tier.threshold), `${path}.contextTiers.threshold`);
    for (const tier of node.contextTiers ?? []) nodeValid(tier, `${path}.tier(${tier.threshold})`);
  }
  function containerValid(container, path) {
    nodeValid(container, path);
    const rules = [...(container.timeRules ?? [])].sort((a, b) => a.startTime - b.startTime);
    for (let index = 0; index < rules.length; index++) {
      const rule = rules[index];
      if (rule.startTime > rule.endTime) fail(`${path}: invalid absolute time range`);
      if (index && rules[index - 1].endTime >= rule.startTime) fail(`${path}: overlapping absolute time ranges`);
      nodeValid(rule, `${path}.timeRule(${index})`);
    }
  }
  for (const model of table.models) {
    containerValid(model, model.modelId);
    const providerEntries = model.providers ?? [];
    const seenProviders = new Set();
    for (const entry of providerEntries) {
      if (!Object.prototype.hasOwnProperty.call(providers, entry.providerId)) {
        fail(`${model.modelId}: unknown provider reference ${entry.providerId}`);
      }
      if (seenProviders.has(entry.providerId)) {
        fail(`${model.modelId}: duplicate provider pricing ${entry.providerId}`);
      }
      seenProviders.add(entry.providerId);
      containerValid(entry, `${model.modelId}.provider(${entry.providerId})`);
    }
    if (model.providerOnly) {
      if (providerEntries.length === 0) {
        fail(`${model.modelId}: providerOnly model must define at least one provider entry`);
      }
      const rootCosts = [
        model.inputCostPerMillion,
        model.outputCostPerMillion,
        model.cacheReadCostPerMillion,
        model.cacheCreationCostPerMillion,
      ];
      if (rootCosts.some(cost => cost !== 0)) {
        fail(`${model.modelId}: providerOnly model root costs must be 0`);
      }
      if ((model.dailySlots?.length ?? 0) > 0 || (model.contextTiers?.length ?? 0) > 0 || (model.timeRules?.length ?? 0) > 0) {
        fail(`${model.modelId}: providerOnly model must not define root pricing rules`);
      }
    }
    for (const alias of model.aliases ?? []) {
      const owner = aliasOwners.get(fold(alias));
      if (owner && owner !== model.modelId) fail(`Ambiguous historical alias: ${alias}`);
      aliasOwners.set(fold(alias), model.modelId);
    }
    for (const pattern of model.aliasPatterns ?? []) {
      const literals = pattern.replace(/\\[.\-@]/g, '');
      if (!/^\^[a-z0-9\-/:()|?]+\$$/i.test(literals) || pattern.includes('(?')) fail(`Nonportable alias pattern: ${pattern}`);
      patterns.push({ owner: model.modelId, regex: new RegExp(pattern, 'i') });
    }
  }
  for (const model of table.models) {
    for (const name of [model.modelId, ...(model.aliases ?? [])]) {
      const aliasOwner = aliasOwners.get(fold(name));
      if (aliasOwner && aliasOwner !== model.modelId) fail(`Cross-model exact name: ${name}`);
      for (const { owner, regex } of patterns) {
        const match = regex.exec(name);
        if (match?.index === 0 && match[0].length === name.length && owner !== model.modelId) fail(`Cross-model alias pattern: ${name}`);
      }
    }
  }
  return table;
}

export function readValidatedSource() {
  const source = readFileSync(new URL('../../model_pricing.json', import.meta.url), 'utf8');
  validatePricing(JSON.parse(source));
  return source;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const table = JSON.parse(readValidatedSource());
  console.log(`Pricing data validated: ${table.models.length} models, version ${table.version}`);
}
