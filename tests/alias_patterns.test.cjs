const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const table = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'model_pricing.json'), 'utf8'));
const patterns = table.models.flatMap(model => (model.aliasPatterns ?? []).map(pattern => ({
  modelId: model.modelId,
  regex: new RegExp(pattern, 'i'),
  pattern,
})));
// Keep legacy aliases as regression inputs only for the two-stage acceptance path.
const modelsWithoutAliases = table.models.map(({ aliases, ...model }) => model);

// Consumer contract: anchors alone may accept a trailing newline in some engines.
function patternHits(name) {
  return [...new Set(patterns.filter(({ regex }) => {
    const match = regex.exec(name);
    return match && match.index === 0 && match[0].length === name.length;
  }).map(({ modelId }) => modelId))];
}

function caseVariants(name) {
  return [...new Set([name, name.toLowerCase(), name.toUpperCase(),
    name.replace(/[a-z]/gi, (letter, index) => index % 2 ? letter.toLowerCase() : letter.toUpperCase())])];
}

// Test the documented consumer contract; this data repository has no runtime resolver.
function resolveModel(name, models = table.models) {
  const fold = value => value.replace(/[A-Z]/g, letter => letter.toLowerCase());
  const stages = [
    model => fold(model.modelId) === fold(name),
    model => (model.aliases ?? []).some(alias => fold(alias) === fold(name)),
    model => (model.aliasPatterns ?? []).some(pattern => {
      const match = new RegExp(pattern, 'i').exec(name);
      return match && match.index === 0 && match[0].length === name.length;
    }),
  ];
  for (const matches of stages) {
    const hits = models.filter(matches);
    if (hits.length > 1) throw new Error('ambiguous model name');
    if (hits.length === 1) return hits[0].modelId;
  }
  return null;
}

test('model IDs and historical aliases resolve in any ASCII letter case without collisions', () => {
  for (const model of table.models) {
    for (const field of ['modelId', 'aliases']) {
      for (const name of field === 'modelId' ? [model.modelId] : model.aliases ?? []) {
        for (const variant of caseVariants(name)) {
          const owners = table.models.filter(candidate =>
            (field === 'modelId' ? [candidate.modelId] : candidate.aliases ?? [])
              .some(value => value.toLowerCase() === variant.toLowerCase()));
          assert.deepEqual(owners.map(owner => owner.modelId), [model.modelId], variant);
          assert.equal(resolveModel(variant), model.modelId, variant);
        }
      }
    }
  }
});

test('case-insensitive identification keeps global stage precedence and rejects ambiguity', () => {
  const models = [
    { modelId: 'Example', aliases: [], aliasPatterns: [] },
    { modelId: 'alias-owner', aliases: ['example'], aliasPatterns: [] },
    { modelId: 'pattern-owner', aliases: [], aliasPatterns: ['^example$'] },
  ];
  assert.equal(resolveModel('EXAMPLE', models.slice().reverse()), 'Example');
  assert.equal(resolveModel('EXAMPLE', models.slice(1).reverse()), 'alias-owner');
  assert.equal(resolveModel('EXAMPLE', models.slice(2)), 'pattern-owner');
  for (const [field, values] of [
    ['modelId', ['example', 'EXAMPLE']],
    ['aliases', [['example'], ['EXAMPLE']]],
    ['aliasPatterns', [['^example$'], ['^EXAMPLE$']]],
  ]) {
    assert.throws(() => resolveModel('ExAmPlE', values.map((value, index) => ({
      modelId: `owner-${index}`, [field]: value,
    }))), /ambiguous/);
  }
  assert.equal(resolveModel('provider/EXAMPLE', models), null);
  assert.equal(resolveModel('EXAMPLE\n', models), null);
});

test('regex aliases accept uppercase and mixed case, deduplicating patterns for one model', () => {
  for (const [name, modelId] of [
    ['claude-opus-5-5-thinking-high', 'Claude-Opus-5.5'],
    ['claude-opus-5-5-high', 'Claude-Opus-5.5'],
    ['gpt-5.6-sol-high', 'gpt-5.6-sol'],
    ['grok-4.7-high-fast', 'grok-4.7-fast'],
    ['gpt-5.1-codex-max-high', 'gpt-5.1-codex-max'],
    ['gemini-3.8-flash-n', 'gemini-3.8-flash'],
    ['muse-wonder-1.0', 'muse-wonder'],
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [modelId], variant);
      assert.equal(resolveModel(variant), modelId, variant);
    }
  }
  assert.equal(resolveModel('EXAMPLE', [{
    modelId: 'owner', aliasPatterns: ['^example$', '^EXAMPLE$'],
  }]), 'owner');
});

test('confirmed historical aliases work without the deprecated aliases stage', () => {
  // Mimic consumers using only modelId and aliasPatterns. Historical aliases
  // must not mask missing pattern coverage in these regression checks.
  const withoutAliases = table.models.map(model => ({ ...model, aliases: [] }));
  for (const [modelId, names] of [
    ['deepseek-v4-flash', ['deepseek-v4-flash', 'deepseek-v4-flash-0731']],
    ['deepseek-v4.1-flash', ['deepseek-flash']],
    ['ox-alpha', ['ox-alpha-free']],
  ]) {
    for (const name of names) {
      for (const variant of caseVariants(name)) {
        assert.deepEqual(patternHits(variant), [modelId], variant);
        assert.equal(resolveModel(variant, withoutAliases), modelId, variant);
        for (const suffix of ['-high', '-fast', '-mini', '-pro', '-unknown', 'x', '\n', '\r\n']) {
          const unknown = variant + suffix;
          assert.deepEqual(patternHits(unknown), [], JSON.stringify(unknown));
          assert.equal(resolveModel(unknown, withoutAliases), null, JSON.stringify(unknown));
        }
        assert.deepEqual(patternHits(`provider/${variant}`), [], variant);
        assert.equal(resolveModel(`provider/${variant}`, withoutAliases), null, variant);
      }
    }
  }
  for (const modelId of ['deepseek-v4.1-flash', 'ox-alpha']) {
    for (const variant of caseVariants(modelId)) {
      assert.equal(resolveModel(variant, withoutAliases), modelId, variant);
    }
  }
  for (const name of ['deepseek-v4-flash-0732', 'deepseek-v4.1-flash-0731']) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], variant);
      assert.equal(resolveModel(variant, withoutAliases), null, variant);
    }
  }
});

test('every historical alias and model ID resolves uniquely without aliases or prefix normalization', () => {
  for (const model of table.models) {
    for (const name of [model.modelId, ...(model.aliases ?? [])]) {
      for (const variant of caseVariants(name)) {
        assert.equal(resolveModel(variant, modelsWithoutAliases), model.modelId, variant);
        const hits = patternHits(variant);
        if (name.toLowerCase() !== model.modelId.toLowerCase()) {
          assert.deepEqual(hits, [model.modelId], variant);
        } else {
          // Exact-ID precedence must not hide a pattern capturing another model.
          for (const hit of hits) assert.equal(hit, model.modelId, variant);
        }
      }
    }
  }
});

test('all historical names reject unknown suffixes, prefixes and trailing newlines', () => {
  for (const model of table.models) {
    for (const name of [model.modelId, ...(model.aliases ?? [])]) {
      for (const variant of caseVariants(name)) {
        for (const unknown of [
          `${variant}-unconfirmed-suffix`, `${variant}-20991231`,
          `unknown-provider/${variant}`, `${variant}\n`, `${variant}\r\n`,
        ]) {
          assert.deepEqual(patternHits(unknown), [], JSON.stringify(unknown));
          assert.equal(resolveModel(unknown, modelsWithoutAliases), null, JSON.stringify(unknown));
        }
      }
    }
  }
});

test('historical literal aliases preserve punctuation and mandatory model variants', () => {
  for (const [name, modelId] of [
    ['claude-fable-5-1', 'Claude-Fable-5.1'],
    ['claude-opus-4-8', 'Claude-Opus-4.8'],
    ['claude-opus-5-5-fast', 'Claude-Opus-5.5-Fast'],
    ['deepseek-v4-pro-0813', 'deepseek-v4-pro'],
    ['nemotron-3-super-120b-a12b:free', 'nemotron-3-super'],
    ['stealth/ox-alpha', 'ox-alpha'],
    ['kwaipilot/kat-coder-pro-v2.5', 'kat-coder-pro-v2.5'],
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [modelId], variant);
      for (const suffix of ['-fast', '-mini', '-pro']) {
        assert.deepEqual(patternHits(variant + suffix), [], variant + suffix);
        assert.equal(resolveModel(variant + suffix, modelsWithoutAliases), null, variant + suffix);
      }
    }
  }
  for (const name of [
    'claude-fable-5-1-fast', 'claude-opus-4-8-fast',
    'deepseek-v4-0813', 'deepseek-v4-mini-0813',
    'nemotron-3-super-120b-a12b-free', 'nemotron-3-super-120b-a12b/free',
    'stealth-ox-alpha', 'kwaipilot/kat-coder-v2.5',
    'minimin-m2x7', 'deepseek-v4x1-flash-expires-on-0910',
    'muse-wonder-full', 'muse-wonder-full-1.0', 'muse-wonder-1.0-fast',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], variant);
      assert.equal(resolveModel(variant, modelsWithoutAliases), null, variant);
    }
  }
});

test('patterns are unique, anchored, and use bounded portable syntax', () => {
  assert.ok(patterns.length > 0);
  for (const model of table.models) {
    const values = model.aliasPatterns ?? [];
    assert.equal(new Set(values).size, values.length, model.modelId);
  }
  for (const { pattern } of patterns) {
    assert.ok(pattern.startsWith('^') && pattern.endsWith('$'), pattern);
    // Literal dots, hyphens and @ must be escaped; / and : are literal characters without delimiters.
    // No wildcard, unbounded quantifier or stored flags.
    const unescaped = pattern.replace(/\\[.\-@]/g, '');
    assert.match(unescaped, /^\^[a-z0-9\-/:()|?]+\$$/i, pattern);
    assert.ok(!pattern.includes('(?'), pattern);
  }
});

test('no known model ID or exact alias is captured by a different model', () => {
  for (const model of table.models) {
    for (const name of [model.modelId, ...(model.aliases ?? [])]) {
      for (const variant of caseVariants(name)) {
        for (const hit of patternHits(variant)) assert.equal(hit, model.modelId, variant);
      }
    }
  }
});

test('all existing thinking and effort aliases have regex coverage', () => {
  for (const model of table.models) {
    for (const name of model.aliases ?? []) {
      if (/(?:^|-)(?:think|thinking)(?:-|$)/.test(name)
        || /-(?:minimal|low|medium|high|extra-high|xhigh|max|ultra)(?:-fast)?$/.test(name)) {
        for (const variant of caseVariants(name)) {
          assert.deepEqual(patternHits(variant), [model.modelId], variant);
        }
      }
    }
  }
});

test('Gemini 4 Argon trial route is a routing type before thinking levels, not an effort', () => {
  for (const effort of ['low', 'medium', 'high']) {
    for (const name of [
      `gemini-4-argon-${effort}`,
      `gemini-4-argon-trial-${effort}`,
    ]) {
      for (const variant of caseVariants(name)) {
        assert.deepEqual(patternHits(variant), ['gemini-4-argon'], variant);
        assert.equal(resolveModel(variant), 'gemini-4-argon', variant);
      }
    }
  }
  for (const variant of caseVariants('gemini-4-argon-trial')) {
    assert.deepEqual(patternHits(variant), ['gemini-4-argon'], variant);
    assert.equal(resolveModel(variant), 'gemini-4-argon', variant);
  }
  for (const name of [
    'gemini-4-argon-fast', 'gemini-4-argon-pro', 'gemini-4-argon-mini',
    'gemini-4-argon-high-fast', 'gemini-4-argon-fast-high',
    'gemini-4-argon-xhigh', 'gemini-4-argon-max', 'gemini-4-argon-extra-high',
    'gemini-4-argon-minimal', 'gemini-4-argon-ultra', 'gemini-4-argon-n',
    'gemini-4-argon-thinking', 'gemini-4-argon-thinking-high',
    'gemini-4-argon-cyber-permissive', 'gemini-4-argon-high\n',
    'gemini-4-argon-high-trial', 'gemini-4-argon-medium-trial', 'gemini-4-argon-low-trial',
    'gemini-4-argon-trial-trial', 'gemini-4-argon-trials',
    'gemini-4-argon-trial-fast', 'gemini-4-argon-trial-pro', 'gemini-4-argon-trial-xhigh',
    'gemini-4-argon-trial-high-fast', 'gemini-4-argon-trial-high\n',
    'provider/gemini-4-argon-trial-high', 'gemini-4-argon-trial-high-2026-11-23',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant), null, JSON.stringify(variant));
    }
  }
});

test('Gemini 4 Carbon resolves only by its own model ID and stays isolated from Argon', () => {
  // Google has not published a Carbon model ID or thinking-level variants yet,
  // so it must resolve by exact model ID only.
  for (const variant of caseVariants('gemini-4-carbon')) {
    assert.equal(resolveModel(variant), 'gemini-4-carbon', variant);
    assert.deepEqual(patternHits(variant), [], variant);
  }
  // The two Gemini 4 models share pricing but keep distinct identities.
  for (const variant of caseVariants('gemini-4-argon')) {
    assert.equal(resolveModel(variant), 'gemini-4-argon', variant);
    assert.deepEqual(patternHits(variant), ['gemini-4-argon'], variant);
  }
  for (const name of [
    'gemini-4-carbon-fast', 'gemini-4-carbon-pro', 'gemini-4-carbon-mini',
    'gemini-4-carbon-high', 'gemini-4-carbon-low', 'gemini-4-carbon-medium',
    'gemini-4-carbon-max', 'gemini-4-carbon-thinking', 'gemini-4-carbon-n',
    'gemini-4-carbon-cyber-permissive', 'gemini-4-carbon\n',
    'provider/gemini-4-carbon', 'gemini-4-carbon-2026-10-28',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant), null, JSON.stringify(variant));
    }
  }
});

test('Gemini 4 Helium resolves gemini-4-helium and gemini-helium with thinking levels', () => {
  for (const base of ['gemini-4-helium', 'gemini-helium']) {
    for (const variant of caseVariants(base)) {
      assert.deepEqual(patternHits(variant), ['gemini-4-helium'], variant);
      assert.equal(resolveModel(variant, modelsWithoutAliases), 'gemini-4-helium', variant);
    }
    for (const variant of caseVariants(`${base}-tiered`)) {
      assert.deepEqual(patternHits(variant), ['gemini-4-helium'], variant);
      assert.equal(resolveModel(variant, modelsWithoutAliases), 'gemini-4-helium', variant);
    }
    for (const effort of ['minimal', 'low', 'medium', 'high', 'xhigh']) {
      for (const name of [`${base}-${effort}`, `${base}-tiered-${effort}`]) {
        for (const variant of caseVariants(name)) {
          assert.deepEqual(patternHits(variant), ['gemini-4-helium'], variant);
          assert.equal(resolveModel(variant, modelsWithoutAliases), 'gemini-4-helium', variant);
        }
      }
    }
  }
  for (const name of [
    'gemini-4-helium-fast', 'gemini-4-helium-tiered-fast',
    'gemini-4-helium-mini', 'gemini-4-helium-pro',
    'gemini-4-helium-high-tiered', 'gemini-4-helium-tiered-thinking',
    'gemini-4-helium-thinking', 'gemini-4-helium-tiered-high\n',
    'gemini-helium-fast', 'gemini-helium-pro', 'gemini-5-helium',
    'gemini-4--helium', 'provider/gemini-4-helium', 'provider/gemini-helium',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
    }
  }
});

test('Gemini 4 Hydrogen tiered names keep the model ID and thinking levels', () => {
  for (const effort of ['low', 'medium', 'high', 'xhigh']) {
    for (const name of [
      `gemini-4-hydrogen-${effort}`,
      `gemini-4-hydrogen-tiered-${effort}`,
    ]) {
      for (const variant of caseVariants(name)) {
        assert.deepEqual(patternHits(variant), ['gemini-4-hydrogen'], variant);
        assert.equal(resolveModel(variant, modelsWithoutAliases), 'gemini-4-hydrogen', variant);
      }
    }
  }
  for (const variant of caseVariants('gemini-4-hydrogen-tiered')) {
    assert.deepEqual(patternHits(variant), ['gemini-4-hydrogen'], variant);
    assert.equal(resolveModel(variant, modelsWithoutAliases), 'gemini-4-hydrogen', variant);
  }
  for (const name of [
    'gemini-4-hydrogen-minimal', 'gemini-4-hydrogen-tiered-minimal',
    'gemini-4-hydrogen-fast', 'gemini-4-hydrogen-tiered-fast',
    'gemini-4-hydrogen-mini', 'gemini-4-hydrogen-pro',
    'gemini-4-hydrogen-high-tiered', 'gemini-4-hydrogen-tiered-thinking',
    'gemini-4-hydrogen-thinking', 'gemini-4-hydrogen-tiered-high\n',
    'provider/gemini-4-hydrogen-tiered-high',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
    }
  }
});

test('Gemini 3.8 Flash tiered names accept the documented thinking levels', () => {
  for (const effort of ['low', 'medium', 'high']) {
    for (const variant of caseVariants(`gemini-3.8-flash-tiered-${effort}`)) {
      assert.deepEqual(patternHits(variant), ['gemini-3.8-flash'], variant);
      assert.equal(resolveModel(variant, modelsWithoutAliases), 'gemini-3.8-flash', variant);
    }
  }
  for (const variant of caseVariants('gemini-3.8-flash-tiered')) {
    assert.deepEqual(patternHits(variant), ['gemini-3.8-flash'], variant);
    assert.equal(resolveModel(variant, modelsWithoutAliases), 'gemini-3.8-flash', variant);
  }
  for (const name of [
    'gemini-3.8-flash-tiered-minimal', 'gemini-3.8-flash-tiered-xhigh',
    'gemini-3.8-flash-tiered-n', 'gemini-3.8-flash-tiered-fast',
    'gemini-3.8-flash-tiered-thinking', 'gemini-3.8-flash-tiered-high\n',
    'gemini-3.8-flash-n-high', 'provider/gemini-3.8-flash-tiered-high',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
    }
  }
});

test('GPT OSS 120B accepts reasoning effort suffixes and the gemini-3.8-flash-control alias resolves', () => {
  for (const name of ['gpt-oss-120b', 'gpt-oss-120b-low', 'gpt-oss-120b-medium', 'gpt-oss-120b-high']) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), ['gpt-oss-120b'], variant);
      assert.equal(resolveModel(variant, modelsWithoutAliases), 'gpt-oss-120b', variant);
    }
  }
  for (const variant of caseVariants('gemini-3.8-flash-control')) {
    assert.deepEqual(patternHits(variant), ['gemini-3.8-flash'], variant);
    assert.equal(resolveModel(variant, modelsWithoutAliases), 'gemini-3.8-flash', variant);
  }
  for (const name of [
    'gpt-oss-120b-xhigh', 'gpt-oss-120b-fast', 'gpt-oss-120b-pro', 'gpt-oss-20b',
    'gpt-oss-120b-medium\n', 'openai/gpt-oss-120b', 'gemini-3.8-flash-control-high',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
    }
  }
});
test('Gemini 3.5 Flash Lite is a separate model with its own thinking levels', () => {
  for (const effort of ['minimal', 'low', 'medium', 'high']) {
    for (const variant of caseVariants(`gemini-3.5-flash-lite-${effort}`)) {
      assert.deepEqual(patternHits(variant), ['gemini-3.5-flash-lite'], variant);
      assert.equal(resolveModel(variant, modelsWithoutAliases), 'gemini-3.5-flash-lite', variant);
    }
  }
  for (const variant of caseVariants('gemini-3.5-flash-lite')) {
    assert.deepEqual(patternHits(variant), ['gemini-3.5-flash-lite'], variant);
    assert.equal(resolveModel(variant), 'gemini-3.5-flash-lite', variant);
  }
  for (const variant of caseVariants('gemini-3.5-flash')) {
    assert.equal(resolveModel(variant), 'gemini-3.5-flash', variant);
  }
  for (const name of [
    'gemini-3.5-flash-lite-fast', 'gemini-3.5-flash-lite-mini',
    'gemini-3.5-flash-lite-pro', 'gemini-3.5-flash-lite-xhigh',
    'gemini-3.5-flash-lite-tiered', 'gemini-3.5-flash-lites',
    'gemini-3.5-flash-lite-high\n', 'provider/gemini-3.5-flash-lite-high',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
    }
  }
});

test('Claude thinking and plain effort forms exclude Fast and unknown variants', () => {
  for (const family of ['haiku', 'sonnet', 'opus']) {
    const modelId = `Claude-${family[0].toUpperCase() + family.slice(1)}-5.5`;
    const base = `claude-${family}-5-5`;
    for (const effort of ['low', 'medium', 'high', 'extra-high', 'xhigh', 'max']) {
      for (const name of [`${base}-${effort}`, `${base}-thinking-${effort}`]) {
        assert.deepEqual(patternHits(name), [modelId], name);
        assert.deepEqual(patternHits(`${name}-fast`), [], name);
      }
      assert.deepEqual(patternHits(`${base}-fast-${effort}`), []);
    }
    for (const suffix of ['fast', 'pro', 'mini', 'thinking', 'ultra', 'thinking-ultra']) {
      // The historically confirmed Opus Fast base now has its own literal rule;
      // it must identify the Fast model, never the ordinary Opus model.
      assert.deepEqual(patternHits(`${base}-${suffix}`),
        family === 'opus' && suffix === 'fast' ? ['Claude-Opus-5.5-Fast'] : []);
    }
  }
});

test('Grok Fast remains mandatory in both effort positions', () => {
  for (const effort of ['low', 'medium', 'high', 'xhigh']) {
    for (const name of [
      `grok-4.7-fast-${effort}`, `grok-4.7-${effort}-fast`,
      `cursor-grok-4.7-${effort}-fast`,
    ]) assert.deepEqual(patternHits(name), ['grok-4.7-fast'], name);
    for (const name of [`grok-4.7-${effort}`, `cursor-grok-4.7-${effort}`]) {
      assert.deepEqual(patternHits(name), ['grok-4.7'], name);
    }
  }
});

test('Grok 4.7 Build is the non-fast Grok 4.7 price', () => {
  for (const variant of caseVariants('grok-4.7-build')) {
    assert.deepEqual(patternHits(variant), ['grok-4.7'], variant);
    assert.equal(resolveModel(variant, modelsWithoutAliases), 'grok-4.7', variant);
  }
  for (const unknown of [
    'grok-4.7-build-fast', 'grok-4.7-build-high', 'grok-4.7-build-free',
    'grok-4.7-builds', 'provider/grok-4.7-build', 'grok-4.7-build\n',
  ]) {
    assert.deepEqual(patternHits(unknown), [], JSON.stringify(unknown));
    assert.equal(resolveModel(unknown, modelsWithoutAliases), null, JSON.stringify(unknown));
  }
});

test('Step 5 keeps its preview name as an alias after going GA', () => {
  for (const variant of caseVariants('step-5')) {
    assert.deepEqual(patternHits(variant), [], variant);
    assert.equal(resolveModel(variant, modelsWithoutAliases), 'step-5', variant);
  }
  for (const variant of caseVariants('step-5-preview')) {
    assert.deepEqual(patternHits(variant), ['step-5'], variant);
    assert.equal(resolveModel(variant, modelsWithoutAliases), 'step-5', variant);
  }
  for (const unknown of [
    'step-5-preview-high', 'step-5-preview-fast', 'step-5-preview-2601',
    'provider/step-5-preview', 'step-5-preview\n', 'step5', 'step-5-preview@256k',
  ]) {
    assert.deepEqual(patternHits(unknown), [], JSON.stringify(unknown));
    assert.equal(resolveModel(unknown, modelsWithoutAliases), null, JSON.stringify(unknown));
  }
});

test('Grok 4.7 context suffix and DeepSeek V4.1 Flash dated alias resolve', () => {
  for (const [name, modelId] of [
    ['grok-4.7@256k', 'grok-4.7'],
    ['deepseek-v41-flash-1017', 'deepseek-v4.1-flash'],
    ['deepseek-v4.1-flash-1017', 'deepseek-v4.1-flash'],
    ['deepseek-v4-1-flash-1017', 'deepseek-v4.1-flash'],
    ['deepseek-v41-flash-1214', 'deepseek-v4.1-flash'],
    ['deepseek-v4.1-flash-1214', 'deepseek-v4.1-flash'],
    ['deepseek-v4-1-flash-1214', 'deepseek-v4.1-flash'],
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [modelId], variant);
      assert.equal(resolveModel(variant, modelsWithoutAliases), modelId, variant);
    }
    for (const unknown of [
      ...(!name.endsWith('-1214') ? [`${name}-fast`] : []),
      `${name}-high`, `${name}@128k`,
      `provider/${name}`, `${name}\n`,
    ]) {
      assert.deepEqual(patternHits(unknown), [], JSON.stringify(unknown));
      assert.equal(resolveModel(unknown, modelsWithoutAliases), null, JSON.stringify(unknown));
    }
    if (name.endsWith('-1214')) {
      assert.deepEqual(patternHits(`${name}-fast`), ['deepseek-v4.1-flash-fast'], `${name}-fast`);
      assert.equal(resolveModel(`${name}-fast`, modelsWithoutAliases), 'deepseek-v4.1-flash-fast', `${name}-fast`);
    }
  }
  for (const unknown of [
    'deepseek-v4_1-flash-1017', 'deepseek-v4_1-flash-1214',
    'deepseek-v4--1-flash-1017', 'deepseek-v4--1-flash-1214',
    'deepseek-v4.1-flash-1O17', 'deepseek-v4.1-flash-1214-1017',
  ]) {
    assert.deepEqual(patternHits(unknown), [], JSON.stringify(unknown));
    assert.equal(resolveModel(unknown, modelsWithoutAliases), null, JSON.stringify(unknown));
  }
});

test('Qwen4 Max resolves preview names to the same entry', () => {
  for (const name of ['qwen4.0-max-preview', 'qwen4-max-preview']) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), ['qwen4-max'], variant);
      assert.equal(resolveModel(variant, modelsWithoutAliases), 'qwen4-max', variant);
    }
  }
  for (const unknown of [
    'qwen4.0-max-preview-fast', 'qwen4.0-max-preview-high', 'qwen4.0-max-preview@128k',
    'provider/qwen4.0-max-preview', 'qwen4.0-max-preview\n',
    'qwen4.0-max', 'qwen4.00-max-preview', 'qwen4.0-max-preview-1017',
    'qwen4-max-preview-fast', 'qwen4-max-previews',
  ]) {
    assert.deepEqual(patternHits(unknown), [], JSON.stringify(unknown));
    assert.equal(resolveModel(unknown, modelsWithoutAliases), null, JSON.stringify(unknown));
  }
});

test('GPT Fast, codex and mini/max identity components are preserved', () => {
  for (const variant of ['sol', 'terra', 'luna']) {
    assert.deepEqual(patternHits(`gpt-5.6-${variant}-high`), [`gpt-5.6-${variant}`]);
    assert.deepEqual(patternHits(`gpt-5.6-${variant}-fast-high`), [`gpt-5.6-${variant}-fast`]);
    assert.deepEqual(patternHits(`gpt-5.6-${variant}-high-fast`), []);
  }
  assert.deepEqual(patternHits('gpt-5-codex-high'), ['gpt-5-codex']);
  assert.deepEqual(patternHits('gpt-5-codex-mini-high'), ['gpt-5-codex-mini']);
  assert.deepEqual(patternHits('gpt-5.1-codex-max-high'), ['gpt-5.1-codex-max']);
  assert.deepEqual(patternHits('gpt-5.1-codex-high'), []);
});

test('Fast aliases never match ordinary models, even without exact-match precedence', () => {
  for (const model of table.models.filter(model => /-fast$/i.test(model.modelId))) {
    for (const name of [model.modelId, ...(model.aliases ?? [])]) {
      for (const hit of patternHits(name)) assert.equal(hit, model.modelId, name);
      const ordinary = name.replace(/-fast/g, '');
      assert.ok(!patternHits(ordinary).includes(model.modelId), ordinary);
    }
  }
});

test('MiniMax M3.1 Flash resolves its official ID and the retired Preview name', () => {
  for (const variant of caseVariants('MiniMax-M3.1-Flash')) {
    assert.equal(resolveModel(variant), 'MiniMax-M3.1-Flash', variant);
    assert.deepEqual(patternHits(variant), [], variant);
  }
  for (const name of ['MiniMax-M3.1-Flash-Preview', 'minimax-m3.1-flash-preview']) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), ['MiniMax-M3.1-Flash'], variant);
      assert.equal(resolveModel(variant, modelsWithoutAliases), 'MiniMax-M3.1-Flash', variant);
    }
  }
  for (const name of [
    'MiniMax-M3.1-Flash-fast', 'MiniMax-M3.1-Flash-high', 'MiniMax-M3.1-Flash-max',
    'MiniMax-M3.1-Flash-Preview-high', 'minimax-m3.1-flash-preview-fast',
    'provider/minimax-m3.1-flash-preview', 'MiniMax-M3.1-Flash-Preview\n',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
    }
  }
});

test('LongCat-2.5 resolves its official ID and the retired Preview name', () => {
  for (const variant of caseVariants('LongCat-2.5')) {
    assert.equal(resolveModel(variant), 'LongCat-2.5', variant);
    assert.deepEqual(patternHits(variant), [], variant);
  }
  for (const name of ['LongCat-2.5-Preview', 'longcat-2.5-preview']) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), ['LongCat-2.5'], variant);
      assert.equal(resolveModel(variant, modelsWithoutAliases), 'LongCat-2.5', variant);
    }
  }
  for (const name of [
    'LongCat-2.5-fast', 'LongCat-2.5-high', 'LongCat-2.5-max',
    'LongCat-2.5-Preview-high', 'longcat-2.5-preview-fast',
    'provider/longcat-2.5-preview', 'LongCat-2.5-Preview\n',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
    }
  }
});

test('Hy4 preview resolves its Preview name and the -f suffix on the same pricing', () => {
  for (const name of ['hy4-preview', 'hy4-preview-f']) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), ['hy4'], variant);
      assert.equal(resolveModel(variant), 'hy4', variant);
      assert.equal(resolveModel(variant, modelsWithoutAliases), 'hy4', variant);
    }
  }
  for (const name of [
    'hy4-preview-fast', 'hy4-preview-mini', 'hy4-preview-pro',
    'hy4-preview-f-f', 'provider/hy4-preview-f', 'hy4-preview-f\n',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
    }
  }
});

test('Hy4 free alias resolves with or without the hyphen', () => {
  for (const name of ['hy4-free', 'hy4free']) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), ['hy4'], variant);
      assert.equal(resolveModel(variant), 'hy4', variant);
      assert.equal(resolveModel(variant, modelsWithoutAliases), 'hy4', variant);
    }
  }
  for (const name of [
    'hy4-free-f', 'hy4-free-fast', 'hy4-free-preview', 'hy4free-preview',
    'provider/hy4-free', 'hy4-free\n', 'hy4free\n',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
    }
  }
});

test('Kimi K3.1 Pro and its Highspeed variant keep separate identities', () => {
  for (const modelId of ['kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed']) {
    for (const variant of caseVariants(modelId)) {
      assert.equal(resolveModel(variant), modelId, variant);
      assert.deepEqual(patternHits(variant), [], variant);
    }
  }
  for (const variant of caseVariants('kimi-k3')) {
    assert.equal(resolveModel(variant), 'kimi-k3', variant);
  }
  for (const name of [
    'kimi-k3.1', 'kimi-k3-1-pro', 'kimi-k3.1-pro-fast', 'kimi-k3.1-pro-mini',
    'kimi-k3.1-pro-highspeed-fast', 'provider/kimi-k3.1-pro', 'kimi-k3.1-pro\n',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
    }
  }
});

test('GPT-6.1 Terra and its Fast variant keep separate identities', () => {
  for (const modelId of ['gpt-6.1-terra', 'gpt-6.1-terra-fast']) {
    for (const variant of caseVariants(modelId)) {
      assert.equal(resolveModel(variant), modelId, variant);
    }
  }
  for (const effort of ['none', 'low', 'medium', 'high', 'xhigh', 'max']) {
    for (const variant of caseVariants(`gpt-6.1-terra-${effort}`)) {
      assert.deepEqual(patternHits(variant), ['gpt-6.1-terra'], variant);
      assert.equal(resolveModel(variant), 'gpt-6.1-terra', variant);
    }
    for (const variant of caseVariants(`gpt-6.1-terra-fast-${effort}`)) {
      assert.deepEqual(patternHits(variant), ['gpt-6.1-terra-fast'], variant);
      assert.equal(resolveModel(variant), 'gpt-6.1-terra-fast', variant);
    }
    for (const variant of caseVariants(`gpt-6.1-terra-${effort}-fast`)) {
      assert.deepEqual(patternHits(variant), ['gpt-6.1-terra-fast'], variant);
      assert.equal(resolveModel(variant), 'gpt-6.1-terra-fast', variant);
    }
  }
  for (const name of [
    'gpt-6.1-terra-mini', 'gpt-6.1-terra-pro', 'gpt-6.1-terra-ultra',
    'gpt-6.1-terra-thinking', 'gpt-6.1-terra-thinking-high',
    'gpt-6.1-terra-mini-fast', 'gpt-6.1-terra-fast-ultra',
    'provider/gpt-6.1-terra', 'gpt-6.1-terra\n', 'gpt-6.1-terra-fast\r\n',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
    }
  }
});

test('GPT-6.2 Astra and Sol keep Fast variants distinct and reject none/minimal efforts', () => {
  for (const modelId of ['gpt-6.2-astra', 'gpt-6.2-astra-fast', 'gpt-6.2-sol', 'gpt-6.2-sol-fast']) {
    for (const variant of caseVariants(modelId)) {
      assert.equal(resolveModel(variant), modelId, variant);
    }
  }
  for (const name of ['gpt-6.2-astra', 'gpt-6.2-sol']) {
    for (const effort of ['low', 'medium', 'high', 'xhigh', 'max']) {
      for (const variant of caseVariants(`${name}-${effort}`)) {
        assert.deepEqual(patternHits(variant), [name], variant);
        assert.equal(resolveModel(variant), name, variant);
      }
      for (const variant of caseVariants(`${name}-fast-${effort}`)) {
        assert.deepEqual(patternHits(variant), [`${name}-fast`], variant);
        assert.equal(resolveModel(variant), `${name}-fast`, variant);
      }
      for (const variant of caseVariants(`${name}-${effort}-fast`)) {
        assert.deepEqual(patternHits(variant), [`${name}-fast`], variant);
        assert.equal(resolveModel(variant), `${name}-fast`, variant);
      }
    }
    for (const unsupported of [
      'none', 'minimal', 'mini', 'pro', 'ultra', 'thinking', 'thinking-high',
    ]) {
      for (const unknown of [
        `${name}-${unsupported}`,
        `${name}-${unsupported}-fast`,
        `${name}-fast-${unsupported}`,
      ]) {
        for (const variant of caseVariants(unknown)) {
          assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
          assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
        }
      }
    }
    for (const unknown of [
      `provider/${name}`, `${name}\n`, `${name}-fast\r\n`,
      'gpt-6.2-terra', 'gpt-6.2-luna', 'gpt-6.2-astra-max-fast-ultra',
    ]) {
      for (const variant of caseVariants(unknown)) {
        assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
        assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
      }
    }
  }
});

test('Claude Fable 5.2 and Mythos 5.2 keep Fast variants distinct', () => {
  for (const [base, standardId, fastId] of [
    ['claude-fable-5-2', 'Claude-Fable-5.2', 'Claude-Fable-5.2-Fast'],
    ['claude-mythos-5-2', 'Claude-Mythos-5.2', 'Claude-Mythos-5.2-Fast'],
  ]) {
    for (const variant of caseVariants(base)) {
      assert.deepEqual(patternHits(variant), [standardId], variant);
      assert.equal(resolveModel(variant, modelsWithoutAliases), standardId, variant);
    }
    for (const variant of caseVariants(`${base}-fast`)) {
      assert.deepEqual(patternHits(variant), [fastId], variant);
      assert.equal(resolveModel(variant, modelsWithoutAliases), fastId, variant);
    }
    for (const unknown of [
      `${base}-mini`, `${base}-pro`, `${base}-ultra`, `${base}-thinking`,
      `${base}-fast-fast`, `provider/${base}`, `${base}\n`, `${base}-fast\r\n`,
    ]) {
      for (const variant of caseVariants(unknown)) {
        assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
        assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
      }
    }
  }
});

test('GPT-6 Cyber resolves alone and cannot borrow GPT-6 or GPT-5.6 identities', () => {
  for (const modelId of ['gpt-6-cyber', 'gpt-6.2-cyber']) {
    for (const variant of caseVariants(modelId)) {
      assert.deepEqual(patternHits(variant), [modelId], variant);
      assert.equal(resolveModel(variant, modelsWithoutAliases), modelId, variant);
    }
  }
  for (const name of [
    'gpt-6-cyber-fast', 'gpt-6-cyber-mini', 'gpt-6-cyber-pro', 'gpt-6-cyber-ultra',
    'gpt-6-cyber-thinking', 'gpt-6-cybers', 'provider/gpt-6-cyber',
    'gpt-6-cyber\n', 'gpt-6-cyber\r\n',
    'gpt-6.2-cyber-fast', 'gpt-6.2-cyber-mini', 'gpt-6.2-cyber-pro', 'gpt-6.2-cyber-ultra',
    'gpt-6.2-cyber-thinking', 'gpt-6.2-cybers', 'provider/gpt-6.2-cyber',
    'gpt-6.2-cyber\n', 'gpt-6.2-cyber\r\n',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
    }
  }
});

test('MAI Code 2 and Code 2 Flash keep separate identities', () => {
  for (const modelId of ['mai-code-2', 'mai-code-2-flash']) {
    for (const variant of caseVariants(modelId)) {
      assert.equal(resolveModel(variant), modelId, variant);
      assert.deepEqual(patternHits(variant), [modelId], variant);
    }
  }
  for (const variant of caseVariants('mai-code-1.1-flash')) {
    assert.equal(resolveModel(variant), 'mai-code-1.1-flash', variant);
    assert.deepEqual(patternHits(variant), ['mai-code-1.1-flash'], variant);
  }
  for (const effort of ['low', 'medium', 'high']) {
    for (const variant of caseVariants(`mai-code-1.1-flash-${effort}`)) {
      assert.deepEqual(patternHits(variant), ['mai-code-1.1-flash'], variant);
      assert.equal(resolveModel(variant), 'mai-code-1.1-flash', variant);
    }
  }
  for (const effort of ['low', 'medium', 'high', 'xhigh', 'max']) {
    for (const variant of caseVariants(`mai-code-2-${effort}`)) {
      assert.deepEqual(patternHits(variant), ['mai-code-2'], variant);
      assert.equal(resolveModel(variant), 'mai-code-2', variant);
    }
    for (const variant of caseVariants(`mai-code-2-flash-${effort}`)) {
      assert.deepEqual(patternHits(variant), ['mai-code-2-flash'], variant);
      assert.equal(resolveModel(variant), 'mai-code-2-flash', variant);
    }
    for (const variant of caseVariants(`mai-code-2-${effort}-flash`)) {
      assert.deepEqual(patternHits(variant), ['mai-code-2-flash'], variant);
      assert.equal(resolveModel(variant), 'mai-code-2-flash', variant);
    }
  }
  for (const name of [
    'mai-code-1.1-flash-xhigh', 'mai-code-1.1-flash-max', 'mai-code-1.1-flash-mini',
    'mai-code-1.1-flash-fast', 'mai-code-1.1', 'mai-code-1.1-flash-unknown',
    'mai-code-2-fast', 'mai-code-2-mini', 'mai-code-2-pro', 'mai-code-2-ultra',
    'mai-code-2-thinking', 'mai-code-2-none', 'mai-code-2-minimal', 'mai-code-2-flash-fast',
    'mai-code-2-fast-flash', 'mai-code-1.1-flash-pro', 'mai-code-3',
    'provider/mai-code-2', 'mai-code-2\n', 'mai-code-2-flash\r\n',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
    }
  }
});

test('unknown prefixes, suffixes, versions and punctuation do not match in any case', () => {
  for (const name of [
    'claude-opus-5-50-high', 'claude-opus-6-high', 'claude-opus-5-5-high-fast',
    'gpt-5x6-sol-high', 'grok-4x7-high', 'grok-4.7-ultra', 'grok-4.7-fast-ultra',
    'provider/grok-4.7-high', 'prefix-claude-opus-5-5-high',
    'claude-opus-5-5-high-pro', 'claude-opus-5-5-high-mini',
    'gpt-5.1-codex-high', 'claude-opus-5-5-high\n', 'claude-opus-5-5-high\r\n',
    'gemini-3.8-flash-n-high', 'gemini-3.8-flash-n-fast', 'gemini-3.8-flash-nx',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant), null, JSON.stringify(variant));
    }
  }
});

test('Amazon Ergo 1.0 resolves its global identity and rejects the pricier US profile', () => {
  // AWS lists the global cross-Region profile at $1/$3 per 1M tokens; the US
  // profile costs 10% more, so it must not borrow the global entry.
  for (const name of [
    'ergo', 'ergo-1.0', 'amazon-ergo-1.0', 'amazon.ergo-1.0', 'global.amazon.ergo-1.0',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), ['Ergo-1.0'], variant);
      assert.equal(resolveModel(variant, modelsWithoutAliases), 'Ergo-1.0', variant);
    }
  }
  for (const name of [
    'us.amazon.ergo-1.0', 'amazon.ergo-1.0-us', 'ergo-2', 'ergo-1.0-turbo',
    'ergo-1.0-fast', 'ergo-1.0-high', 'ergo-1.0-preview', 'ergo-1.0\n',
    'provider/ergo-1.0', 'global.amazon.ergo-2.0',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
    }
  }
});

test('SubQ Savant 1.4 resolves by its own model ID only', () => {
  // Subquadratic publishes subq-savant-1.4 plus the moving subq-savant-latest
  // alias, which follows future versions whose prices may differ. subq-preview
  // and subq-1p2-medium were shut down on 2026-11-25, and the free OpenCode
  // endpoint subq-savant-1.4-free is priced differently, so none of them may
  // borrow this entry.
  for (const variant of caseVariants('subq-savant-1.4')) {
    assert.equal(resolveModel(variant), 'subq-savant-1.4', variant);
    assert.equal(resolveModel(variant, modelsWithoutAliases), 'subq-savant-1.4', variant);
    assert.deepEqual(patternHits(variant), [], variant);
  }
  for (const name of [
    'subq-savant-latest', 'subq-preview', 'subq-1p2-medium',
    'subq-savant-1.4-free', 'subq-savant', 'subq-savant-1.5', 'subq-savant-1.4-high',
    'subq-savant-1.4-fast', 'subq-savant-1.4-mini', 'subq-savant-1.4-pro',
    'provider/subq-savant-1.4', 'subq-savant-1.4\n', 'subq-savant-1.4\r\n',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant), null, JSON.stringify(variant));
      assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
    }
  }
});

test('Meta Muse Ember 1.1 and 1.0 keep separate identities across versions and variants', () => {
  // Muse Ember 1.1 removed the >200K long-context surcharge and halved the
  // cache read price, so 1.0 and 1.1 resolve to different prices and must
  // never borrow each other; only the confirmed aggregator prefix is aliased.
  for (const modelId of ['muse-ember-1.1', 'muse-ember-1.0']) {
    for (const variant of caseVariants(modelId)) {
      assert.equal(resolveModel(variant), modelId, variant);
      assert.equal(resolveModel(variant, modelsWithoutAliases), modelId, variant);
    }
  }
  for (const variant of caseVariants('meta/muse-ember-1.1')) {
    assert.deepEqual(patternHits(variant), ['muse-ember-1.1'], variant);
    assert.equal(resolveModel(variant, modelsWithoutAliases), 'muse-ember-1.1', variant);
  }
  for (const name of [
    'muse-ember-1', 'muse-ember-1.2', 'muse-ember-1.1-free', 'muse-ember-1.1:free',
    'muse-ember-1.1-fast', 'muse-ember-1.1-high', 'muse-ember-1.1-mini',
    'muse-ember-1.0-fast', 'muse-ember-1.0-pro', 'muse-ember-1.0-preview',
    'provider/muse-ember-1.1', 'meta/muse-ember-1.0', 'meta/muse-ember-1.1-fast',
    'muse-ember-1.1\n', 'muse-ember-1.0\r\n',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant), null, JSON.stringify(variant));
      assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
    }
  }
});

test('Perplexity Guardian 1 Decider resolves its official ID and latest aliases only', () => {
  for (const name of [
    'guardian-1-decider',
    'perplexity/guardian-1-decider',
    'guardian-decider-latest',
    'perplexity/guardian-decider-latest',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.equal(resolveModel(variant), 'guardian-1-decider', variant);
      assert.equal(resolveModel(variant, modelsWithoutAliases), 'guardian-1-decider', variant);
    }
  }
  for (const name of [
    'guardian-1-decider-fast',
    'guardian-2-decider',
    'guardian-decider',
    'provider/guardian-1-decider',
    'guardian-1-decider\n',
    'guardian-decider-latest\r\n',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant), null, JSON.stringify(variant));
      assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
    }
  }
});

test('TypeSafe Jev 1.16.0 keeps separate identity from Jev 1.13', () => {
  for (const variant of caseVariants('jev-1.13')) {
    assert.equal(resolveModel(variant), 'jev-1.13', variant);
    assert.equal(resolveModel(variant, modelsWithoutAliases), 'jev-1.13', variant);
  }
  for (const name of [
    'jev-1.16.0',
    'jev-1.16',
    'typesafe/jev-1.16',
    'typesafe/jev-1.16.0',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.equal(resolveModel(variant), 'jev-1.16.0', variant);
      assert.equal(resolveModel(variant, modelsWithoutAliases), 'jev-1.16.0', variant);
    }
  }
  for (const name of [
    'jev-1.16.1',
    'jev-1.16-fast',
    'jev-1.14',
    'jev-1.15',
    'provider/jev-1.16.0',
    'jev-1.16.0\n',
    'jev-1.16\r\n',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant), null, JSON.stringify(variant));
      assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
    }
  }
});

test('DeepSeek V4.1 Flash Fast stays isolated from standard V4.1 Flash and resolves 1214-fast aliases', () => {
  for (const name of [
    'deepseek-v4.1-flash-fast',
    'deepseek-v41-flash-1214-fast',
    'deepseek-v4.1-flash-1214-fast',
    'deepseek-v4-1-flash-1214-fast',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.equal(resolveModel(variant), 'deepseek-v4.1-flash-fast', variant);
      assert.equal(resolveModel(variant, modelsWithoutAliases), 'deepseek-v4.1-flash-fast', variant);
    }
  }
  for (const name of [
    'deepseek-v4.1-flash',
    'deepseek-v4.1-flash-1214',
    'deepseek-v4.1-flash-1017',
    'deepseek-v4-1-flash-1214',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.equal(resolveModel(variant), 'deepseek-v4.1-flash', variant);
    }
  }
  for (const name of [
    'deepseek-v4.1-flash-1017-fast',
    'deepseek-v4.1-flash-fast-high',
    'deepseek-v4.1-flash-ultrafast',
    'deepseek-v4-flash-0731-fast',
    'commandcode/deepseek/deepseek-v4.1-flash-fast',
    'deepseek-v4.1-flash-fast\n',
    'deepseek-v4.1-flash-1214-fast\r\n',
  ]) {
    for (const variant of caseVariants(name)) {
      assert.deepEqual(patternHits(variant), [], JSON.stringify(variant));
      assert.equal(resolveModel(variant), null, JSON.stringify(variant));
      assert.equal(resolveModel(variant, modelsWithoutAliases), null, JSON.stringify(variant));
    }
  }
});


