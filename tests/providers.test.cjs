'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const pricing = JSON.parse(fs.readFileSync(path.join(root, 'model_pricing.json'), 'utf8'));

const fold = value => value.replace(/[A-Z]/g, letter => letter.toLowerCase());

function buildProviderIndex(providers = {}) {
  const index = new Map();
  for (const [id, meta] of Object.entries(providers)) {
    index.set(fold(id), id);
    for (const alias of meta.aliases ?? []) {
      index.set(fold(alias), id);
    }
  }
  return index;
}

function resolveModelExact(models, name) {
  const folded = fold(name);
  const stages = [
    model => fold(model.modelId) === folded,
    model => (model.aliases ?? []).some(alias => fold(alias) === folded),
    model => (model.aliasPatterns ?? []).some(pattern => {
      const match = new RegExp(pattern, 'i').exec(name);
      return match && match.index === 0 && match[0].length === name.length;
    }),
  ];
  for (const matches of stages) {
    const hits = models.filter(matches);
    if (hits.length > 1) throw new Error(`ambiguous model name: ${name}`);
    if (hits.length === 1) return hits[0];
  }
  return null;
}

// Reference implementation of the documented two-dimensional resolution contract.
function resolvePricing(table, rawModel, rawProvider) {
  const providerIndex = buildProviderIndex(table.providers);
  let canonicalProvider = rawProvider ? providerIndex.get(fold(rawProvider)) : undefined;

  let model = resolveModelExact(table.models, rawModel);
  if (!model && rawModel.includes('/')) {
    const segments = rawModel.split('/');
    if (segments.length > 1 && segments.every(seg => seg !== '')) {
      let rest;
      const firstProvider = providerIndex.get(fold(segments[0]));
      if (firstProvider) {
        if (!canonicalProvider) canonicalProvider = firstProvider;
        rest = segments.slice(1).join('/');
      }
      if (rest) model = resolveModelExact(table.models, rest);
      if (!model) model = resolveModelExact(table.models, segments[segments.length - 1]);
    }
  }

  if (!model) return { status: 'unmatched' };

  if (canonicalProvider) {
    const providerEntry = (model.providers ?? []).find(entry => entry.providerId === canonicalProvider);
    if (providerEntry) {
      return {
        status: 'matched',
        pricingSource: 'provider',
        modelId: model.modelId,
        providerId: canonicalProvider,
        node: providerEntry,
      };
    }
  }

  if (model.providerOnly) {
    return {
      status: 'provider-required',
      modelId: model.modelId,
      availableProviders: (model.providers ?? []).map(entry => entry.providerId),
    };
  }

  return {
    status: 'matched',
    pricingSource: 'default',
    modelId: model.modelId,
    node: model,
  };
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

function evalNodeAt(node, iso, calendars) {
  const { dayKey, minute, weekday } = chinaClockAndDate(iso);
  for (const slot of node.dailySlots ?? []) {
    const cal = slot.calendar ? calendars?.[slot.calendar] : undefined;
    let dayActive;
    if (cal) {
      if (cal.offDays?.includes(dayKey)) dayActive = false;
      else if (cal.workDays?.includes(dayKey)) dayActive = true;
      else dayActive = (slot.daysOfWeek ?? [1, 2, 3, 4, 5, 6, 7]).includes(weekday);
    } else {
      dayActive = (slot.daysOfWeek ?? [1, 2, 3, 4, 5, 6, 7]).includes(weekday);
    }
    if (dayActive && slot.windows.some(w => w.startMinute <= minute && minute < w.endMinute)) {
      return slot;
    }
  }
  return node;
}

test('top-level providers registry is valid and globally unambiguous under ASCII case folding', () => {
  assert.ok(pricing.providers && typeof pricing.providers === 'object');
  const owners = new Map();
  const allowedKinds = new Set(['official', 'gateway', 'host', 'subscription']);

  for (const [id, meta] of Object.entries(pricing.providers)) {
    assert.match(id, /^[a-z0-9][a-z0-9-]*$/);
    assert.equal(typeof meta.label, 'string');
    assert.ok(meta.label.length > 0);
    if (meta.kind !== undefined) assert.ok(allowedKinds.has(meta.kind), `invalid kind for ${id}: ${meta.kind}`);
    if (meta.url !== undefined) assert.match(meta.url, /^https:\/\//);

    const foldedId = fold(id);
    assert.equal(owners.has(foldedId), false, `duplicate provider id: ${id}`);
    owners.set(foldedId, id);

    for (const alias of meta.aliases ?? []) {
      assert.doesNotMatch(alias, /[\/\s]/, `invalid provider alias: ${alias}`);
      const foldedAlias = fold(alias);
      assert.equal(owners.has(foldedAlias), false, `ambiguous provider alias: ${alias}`);
      owners.set(foldedAlias, id);
    }
  }

  for (const model of pricing.models) {
    const seen = new Set();
    const entries = model.providers ?? [];
    for (const entry of entries) {
      assert.ok(Object.prototype.hasOwnProperty.call(pricing.providers, entry.providerId), `${model.modelId}: unknown provider ${entry.providerId}`);
      assert.equal(seen.has(entry.providerId), false, `${model.modelId}: duplicate provider ${entry.providerId}`);
      seen.add(entry.providerId);
    }
    if (model.providerOnly) {
      assert.ok(entries.length > 0, `${model.modelId}: providerOnly model needs providers`);
      assert.equal(model.inputCostPerMillion, 0);
      assert.equal(model.outputCostPerMillion, 0);
      assert.equal(model.cacheReadCostPerMillion, 0);
      assert.equal(model.cacheCreationCostPerMillion, 0);
      assert.equal(model.dailySlots?.length ?? 0, 0);
      assert.equal(model.contextTiers?.length ?? 0, 0);
      assert.equal(model.timeRules?.length ?? 0, 0);
    }
  }
});

test('two-dimensional resolution covers explicit providers, route prefixes, aliases, fallbacks, and provider-required', () => {
  // 1. DSH direct routes with explicit pi-ai provider IDs
  const og = resolvePricing(pricing, 'deepseek-v4.1-flash-fast', 'opencode-go');
  assert.equal(og.status, 'matched');
  assert.equal(og.pricingSource, 'provider');
  assert.equal(og.providerId, 'opencode-go');
  assert.equal(og.node.inputCostPerMillion, 2.1);
  assert.equal(og.node.outputCostPerMillion, 8.4);
  assert.equal(og.node.cacheReadCostPerMillion, 0.042);

  // 2. Identically priced subscription tier aliases normalize to opencode-go
  for (const alias of ['opencode-go-plus', 'OPENCODE-GO-TEAMS']) {
    const hit = resolvePricing(pricing, 'deepseek-v4.1-flash-fast', alias);
    assert.equal(hit.status, 'matched');
    assert.equal(hit.providerId, 'opencode-go');
    assert.equal(hit.node.inputCostPerMillion, 2.1);
  }

  // 3. OpenCode Console (fixed rate, no peak)
  const oc = resolvePricing(pricing, 'deepseek-v4.1-flash-fast', 'opencode');
  assert.equal(oc.status, 'matched');
  assert.equal(oc.providerId, 'opencode');
  assert.equal(oc.node.inputCostPerMillion, 4.2);
  assert.equal(oc.node.outputCostPerMillion, 16.8);
  assert.equal(oc.node.cacheReadCostPerMillion, 0.084);
  assert.equal(oc.node.dailySlots.length, 0);

  // 4. Command Code direct with vendor prefix & alias
  for (const prov of ['commandcode', 'command-code', 'COMMANDCODE']) {
    const cc = resolvePricing(pricing, 'deepseek/deepseek-v4.1-flash-fast', prov);
    assert.equal(cc.status, 'matched');
    assert.equal(cc.providerId, 'commandcode');
    assert.equal(cc.node.inputCostPerMillion, 1.12);
    assert.equal(cc.node.outputCostPerMillion, 4.06);
    assert.equal(cc.node.cacheReadCostPerMillion, 0.112);
  }

  // 5. GitHub Issue #11 full route string without explicit provider (and with generic collector provider "DSH")
  for (const [rawModel, rawProvider] of [
    ['commandcode/deepseek/deepseek-v4.1-flash-fast', undefined],
    ['Command-Code/deepseek/DEEPSEEK-V4.1-FLASH-1214-FAST', undefined],
    ['commandcode/deepseek/deepseek-v4.1-flash-fast', 'DSH'],
  ]) {
    const hit = resolvePricing(pricing, rawModel, rawProvider);
    assert.equal(hit.status, 'matched', rawModel);
    assert.equal(hit.modelId, 'deepseek-v4.1-flash-fast');
    assert.equal(hit.providerId, 'commandcode');
    assert.equal(hit.node.inputCostPerMillion, 1.12);
  }

  // 6. Vercel AI Gateway with dated 1214-fast alias & provider aliases
  for (const prov of ['vercel-ai-gateway', 'vercel', 'VERCEL-GATEWAY']) {
    const vg = resolvePricing(pricing, 'deepseek/deepseek-v4.1-flash-1214-fast', prov);
    assert.equal(vg.status, 'matched');
    assert.equal(vg.modelId, 'deepseek-v4.1-flash-fast');
    assert.equal(vg.providerId, 'vercel-ai-gateway');
    assert.equal(vg.node.inputCostPerMillion, 3.5);
    assert.equal(vg.node.outputCostPerMillion, 14);
    assert.equal(vg.node.cacheReadCostPerMillion, 0.07);
  }

  // 7. Existing slash-bearing model IDs stay intact and are never stripped
  const freeRoute = resolvePricing(pricing, 'openrouter/free', undefined);
  assert.equal(freeRoute.status, 'matched');
  assert.equal(freeRoute.pricingSource, 'default');
  assert.equal(freeRoute.modelId, 'openrouter/free');

  // 8. providerOnly models without a matching provider report provider-required instead of returning root 0
  for (const [rawModel, rawProvider] of [
    ['deepseek-v4.1-flash-fast', undefined],
    ['deepseek-v4.1-flash-fast', 'my-custom-proxy'],
    ['deepseek/deepseek-v4.1-flash-1214-fast', 'DSH'],
  ]) {
    const missing = resolvePricing(pricing, rawModel, rawProvider);
    assert.equal(missing.status, 'provider-required', `${rawModel} (${rawProvider})`);
    assert.equal(missing.modelId, 'deepseek-v4.1-flash-fast');
    assert.deepEqual(missing.availableProviders, ['commandcode', 'opencode', 'opencode-go', 'vercel-ai-gateway']);
  }

  // 9. Standard models without an override for the given provider fall back cleanly to official root pricing
  const fallback = resolvePricing(pricing, 'deepseek-v4.1-flash', 'opencode-go');
  assert.equal(fallback.status, 'matched');
  assert.equal(fallback.pricingSource, 'default');
  assert.equal(fallback.modelId, 'deepseek-v4.1-flash');
  assert.equal(fallback.node.inputCostPerMillion, 1);
});

test('Command Code and OpenCode Go peak hours follow UTC Mon-Fri 01-04 / 06-10 without Chinese holiday exemptions', () => {
  const cc = resolvePricing(pricing, 'deepseek-v4.1-flash-fast', 'commandcode').node;
  const og = resolvePricing(pricing, 'deepseek-v4.1-flash-fast', 'opencode-go').node;
  const oc = resolvePricing(pricing, 'deepseek-v4.1-flash-fast', 'opencode').node;
  const vg = resolvePricing(pricing, 'deepseek-v4.1-flash-fast', 'vercel-ai-gateway').node;

  // Regular weekday peak windows (Beijing 09:00-12:00 & 14:00-18:00)
  for (const peakIso of ['2026-10-08T09:00:00+08:00', '2026-10-08T11:59:59+08:00', '2026-10-08T14:00:00+08:00', '2026-10-08T17:59:59+08:00']) {
    assert.equal(evalNodeAt(cc, peakIso, pricing.calendars).inputCostPerMillion, 2.24, peakIso);
    assert.equal(evalNodeAt(cc, peakIso, pricing.calendars).outputCostPerMillion, 8.12, peakIso);
    assert.equal(evalNodeAt(cc, peakIso, pricing.calendars).cacheReadCostPerMillion, 0.224, peakIso);
    assert.equal(evalNodeAt(og, peakIso, pricing.calendars).inputCostPerMillion, 4.2, peakIso);
    assert.equal(evalNodeAt(og, peakIso, pricing.calendars).outputCostPerMillion, 16.8, peakIso);
    assert.equal(evalNodeAt(og, peakIso, pricing.calendars).cacheReadCostPerMillion, 0.084, peakIso);
    assert.equal(evalNodeAt(oc, peakIso, pricing.calendars).inputCostPerMillion, 4.2, peakIso);
    assert.equal(evalNodeAt(vg, peakIso, pricing.calendars).inputCostPerMillion, 3.5, peakIso);
  }

  // Chinese National Day Thursday (2026-10-01): NO cn-holidays exemption for Command Code / OpenCode Go
  assert.equal(evalNodeAt(cc, '2026-10-01T10:00:00+08:00', pricing.calendars).inputCostPerMillion, 2.24);
  assert.equal(evalNodeAt(og, '2026-10-01T10:00:00+08:00', pricing.calendars).inputCostPerMillion, 4.2);

  // Off-peak windows (lunch gap, boundary end, weekend)
  for (const offIso of ['2026-10-08T08:59:59+08:00', '2026-10-08T12:00:00+08:00', '2026-10-08T13:59:59+08:00', '2026-10-08T18:00:00+08:00', '2026-10-10T10:00:00+08:00']) {
    assert.equal(evalNodeAt(cc, offIso, pricing.calendars).inputCostPerMillion, 1.12, offIso);
    assert.equal(evalNodeAt(og, offIso, pricing.calendars).inputCostPerMillion, 2.1, offIso);
  }
});
