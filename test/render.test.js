import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { effectiveVariant, renderSpans } from '../src/render.js';

const git = JSON.parse(readFileSync(new URL('./fixtures/valid.json', import.meta.url), 'utf8'));
const variantAt = (settings, width) => effectiveVariant(git, 'dirty', settings, width).id;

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
