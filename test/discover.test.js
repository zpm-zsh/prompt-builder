import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { discover } from '../src/discover.js';

const valid = readFileSync(new URL('./fixtures/valid.json', import.meta.url), 'utf8');
const invalid = readFileSync(new URL('./fixtures/invalid-extra-key.json', import.meta.url), 'utf8');

const GITHUB_LIST = 'https://api.github.com/orgs/zpm-zsh/repos?per_page=100';
const raw = (repo) => `https://raw.githubusercontent.com/zpm-zsh/${repo}/HEAD/prompt.json`;

function fakeFetch(routes) {
  const calls = [];
  const impl = async (url) => {
    calls.push(url);
    if (!(url in routes)) return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
    const body = routes[url];
    return { ok: true, status: 200, json: async () => JSON.parse(body), text: async () => body };
  };
  impl.calls = calls;
  return impl;
}

test('discover lists pr- repos only', async () => {
  const fetchImpl = fakeFetch({
    [GITHUB_LIST]: JSON.stringify([{ name: 'pr-git' }, { name: 'colors' }, { name: 'helpers' }]),
    [raw('pr-git')]: valid,
  });
  const { manifests, skipped } = await discover(fetchImpl, 'github');
  assert.deepEqual([...manifests.keys()], ['zpm-zsh/pr-git']);
  assert.equal(manifests.get('zpm-zsh/pr-git').name, 'Git');
  assert.deepEqual(skipped, []);
  assert.ok(!fetchImpl.calls.some((url) => url.includes('/colors/') || url.includes('/helpers/')));
});

test('discover skips invalid', async () => {
  const fetchImpl = fakeFetch({
    [GITHUB_LIST]: JSON.stringify([{ name: 'pr-git' }, { name: 'pr-missing' }, { name: 'pr-bad' }, { name: 'pr-garbage' }]),
    [raw('pr-git')]: valid,
    [raw('pr-bad')]: invalid,
    [raw('pr-garbage')]: '{not json',
  });
  const { manifests, skipped } = await discover(fetchImpl, 'github');
  assert.deepEqual([...manifests.keys()], ['zpm-zsh/pr-git']);
  const byRepo = Object.fromEntries(skipped.map((s) => [s.repo, s.reason]));
  assert.deepEqual(Object.keys(byRepo).sort(), ['pr-bad', 'pr-garbage', 'pr-missing']);
  assert.match(byRepo['pr-missing'], /404/);
  assert.match(byRepo['pr-bad'], /must NOT have additional properties/);
  assert.match(byRepo['pr-garbage'], /JSON/i);
});

test('discover local source', async () => {
  const fetchImpl = fakeFetch({
    '/local-manifests/index.json': JSON.stringify(['pr-git']),
    '/local-manifests/pr-git.json': valid,
  });
  const { manifests, skipped } = await discover(fetchImpl, 'local');
  assert.deepEqual([...manifests.keys()], ['zpm-zsh/pr-git']);
  assert.deepEqual(skipped, []);
});

test('discover local source with no manifests', async () => {
  const fetchImpl = fakeFetch({ '/local-manifests/index.json': '[]' });
  const { manifests, skipped } = await discover(fetchImpl, 'local');
  assert.equal(manifests.size, 0);
  assert.deepEqual(skipped, []);
});
