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

test('side is allowed on segments only', () => {
  const ok = load('valid');
  ok.side = 'left';
  assert.deepEqual(validateManifest(ok).errors, []);
  const bad = { ...load('valid'), side: 'left', target: 'PROMPT2' };
  const r = validateManifest(bad);
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /side/);
  assert.equal(validateManifest({ ...load('valid'), side: 'middle' }).ok, false);
});

const withWhen = (when) => {
  const m = load('valid');
  m.variants[0].when = when;
  return validateManifest(m);
};

test('valid when passes', () => {
  assert.deepEqual(withWhen({ git: 'dirty', jobs: true, projects: 'node' }).errors, []);
});

test('when with unknown flag fails', () => {
  const r = withWhen({ nope: 'x' });
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /nope/);
});

test('when with bad value fails', () => {
  const r = withWhen({ git: 'weird' });
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /git.*weird/);
  assert.equal(withWhen({ root: 'yes' }).ok, false);
});
