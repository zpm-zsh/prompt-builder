import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { discover } from '../src/discover.js';

const valid = readFileSync(new URL('./fixtures/valid.json', import.meta.url), 'utf8');
const invalid = readFileSync(new URL('./fixtures/invalid-extra-key.json', import.meta.url), 'utf8');

const GITHUB_LIST = 'https://api.github.com/orgs/zpm-zsh/repos?per_page=100';
const raw = (repo) => `https://raw.githubusercontent.com/zpm-zsh/${repo}/HEAD/prompt.json`;

const noHeaders = { get: () => null };

// A route is a body, or { body, link } to send a Link header.
function fakeFetch(routes) {
  const calls = [];
  const impl = async (url) => {
    calls.push(url);
    if (!(url in routes)) return { ok: false, status: 404, headers: noHeaders, json: async () => ({}), text: async () => '' };
    const route = routes[url];
    const body = typeof route === 'string' ? route : route.body;
    const headers = { get: (name) => (name.toLowerCase() === 'link' && typeof route === 'object' ? route.link : null) };
    return { ok: true, status: 200, headers, json: async () => JSON.parse(body), text: async () => body };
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

const as = (plugin, extra = {}) => JSON.stringify({ ...JSON.parse(valid), plugin, ...extra });

test('discover follows GitHub pagination', async () => {
  const page2 = 'https://api.github.com/organizations/1/repos?per_page=100&page=2';
  const fetchImpl = fakeFetch({
    [GITHUB_LIST]: { body: JSON.stringify([{ name: 'pr-git' }]), link: `<${page2}>; rel="next", <${page2}>; rel="last"` },
    [page2]: { body: JSON.stringify([{ name: 'pr-cwd' }]), link: `<${GITHUB_LIST}>; rel="prev", <${GITHUB_LIST}>; rel="first"` },
    [raw('pr-git')]: valid,
    [raw('pr-cwd')]: as('zpm-zsh/pr-cwd', { variable: 'pr_cwd' }),
  });
  const { manifests, skipped } = await discover(fetchImpl, 'github');
  assert.deepEqual([...manifests.keys()].sort(), ['zpm-zsh/pr-cwd', 'zpm-zsh/pr-git']);
  assert.deepEqual(skipped, []);
});

test('discover skips a manifest that names another plugin', async () => {
  const fetchImpl = fakeFetch({
    '/local-manifests/index.json': JSON.stringify(['pr-git', 'pr-copy']),
    '/local-manifests/pr-git.json': valid,
    '/local-manifests/pr-copy.json': valid,
  });
  const { manifests, skipped } = await discover(fetchImpl, 'local');
  assert.deepEqual([...manifests.keys()], ['zpm-zsh/pr-git']);
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0].repo, 'pr-copy');
  assert.match(skipped[0].reason, /zpm-zsh\/pr-git.*zpm-zsh\/pr-copy/);
});

test('discover skips a duplicate variable', async () => {
  const fetchImpl = fakeFetch({
    '/local-manifests/index.json': JSON.stringify(['pr-git', 'pr-git2']),
    '/local-manifests/pr-git.json': valid,
    '/local-manifests/pr-git2.json': as('zpm-zsh/pr-git2'),
  });
  const { manifests, skipped } = await discover(fetchImpl, 'local');
  assert.deepEqual([...manifests.keys()], ['zpm-zsh/pr-git']);
  assert.deepEqual(skipped.map((s) => s.repo), ['pr-git2']);
  assert.match(skipped[0].reason, /pr_git/);
});
