import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateManifest } from '../src/manifest.js';

const load = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));

test('valid manifest passes', () => {
  const r = validateManifest(load('valid'));
  assert.deepEqual(r.errors, []);
  assert.equal(r.ok, true);
});

test('unknown setting in sample fails', () => {
  const r = validateManifest(load('invalid-unknown-setting'));
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /NOPE/);
});

test('width rule to missing variant fails', () => {
  const r = validateManifest(load('invalid-width-variant'));
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /missing/);
});

test('width rule on unknown setting fails', () => {
  const r = validateManifest(load('invalid-width-setting'));
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /PR_GIT_NOPE/);
});

test('duplicate variant id fails', () => {
  const r = validateManifest(load('invalid-duplicate-variant'));
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /clean/);
});

test('extra top-level key fails', () => {
  const r = validateManifest(load('invalid-extra-key'));
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /extra/);
});
