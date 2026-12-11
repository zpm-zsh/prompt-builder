import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defaultFlags, effectiveVariant, renderSpans } from '../src/render.js';

const git = JSON.parse(readFileSync(new URL('./fixtures/valid.json', import.meta.url), 'utf8'));
const gitWithFlags = {
  ...git,
  variants: git.variants.map((v) => (['clean', 'dirty'].includes(v.id) ? { ...v, when: { git: v.id } } : v)),
};
const variantAt = (settings, width) => effectiveVariant(gitWithFlags, settings, width, { git: 'dirty' }).id;

test('width rules', () => {
  assert.equal(variantAt({}, 70), 'short');
  assert.equal(variantAt({}, 50), 'hidden');
  assert.equal(variantAt({}, 120), 'dirty');
  assert.equal(variantAt({ PR_GIT_MIN_WIDTH: 40 }, 50), 'short');
});

test('placeholder uses user value', () => {
  const dirty = git.variants.find((v) => v.id === 'dirty');
  assert.equal(renderSpans(git, dirty, {})[2].text, ' ±');
  assert.equal(renderSpans(git, dirty, { PR_GIT_STATUS_CHANGED: '~' })[2].text, ' ~');
});

test('leading space only for non-empty segments', () => {
  const byId = (id) => git.variants.find((v) => v.id === id);
  const clean = renderSpans(git, byId('clean'), {});
  assert.deepEqual(clean[0], { text: ' ', classes: [] });
  assert.deepEqual(clean[1], { text: 'main', classes: ['c-yellow', 'c-bold'] });
  assert.deepEqual(renderSpans(git, byId('hidden'), {}), []);
  const extra = { ...git, target: 'PROMPT2' };
  assert.equal(renderSpans(extra, byId('clean'), {})[0].text, 'main');
});

const seg = (variants, width) => ({
  settings: {},
  width,
  variants: variants.map(([id, when]) => ({ id, ...(when ? { when } : {}), sample: [] })),
});

test('default flags come from the registry', () => {
  const flags = defaultFlags();
  assert.equal(flags.git, 'clean');
  assert.deepEqual(flags.projects, ['node']);
});

test('flags pick the variant', () => {
  const m = seg([['dirty', { git: 'dirty' }], ['clean', { git: 'clean' }], ['none']]);
  assert.equal(effectiveVariant(m, {}, 120, { git: 'dirty' }).id, 'dirty');
  assert.equal(effectiveVariant(m, {}, 120, { git: 'none' }).id, 'none');
});

test('no match gives empty render', () => {
  const m = seg([['dirty', { git: 'dirty' }]]);
  const v = effectiveVariant(m, {}, 120, { git: 'none' });
  assert.equal(v, null);
  assert.deepEqual(renderSpans({ settings: {}, target: 'segment' }, v, {}), []);
});

test('width rule beats flags and its target is not flag-matched', () => {
  const m = { settings: { PR_W: { default: 80 } }, width: [{ below: 'PR_W', variant: 'short' }],
    variants: [{ id: 'short', sample: [] }, { id: 'dirty', when: { git: 'dirty' }, sample: [] }] };
  assert.equal(effectiveVariant(m, {}, 50, { git: 'dirty' }).id, 'short');
  assert.equal(effectiveVariant(m, {}, 120, { git: 'dirty' }).id, 'dirty');
  assert.equal(effectiveVariant(m, {}, 120, { git: 'clean' }), null);
});

test('set flag matches by membership', () => {
  const m = seg([['node', { projects: 'node' }], ['hidden']]);
  assert.equal(effectiveVariant(m, {}, 120, { projects: ['php', 'node'] }).id, 'node');
  assert.equal(effectiveVariant(m, {}, 120, { projects: ['php'] }).id, 'hidden');
});
