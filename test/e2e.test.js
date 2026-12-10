import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateSnippet } from '../src/snippet.js';

const here = dirname(fileURLToPath(import.meta.url));
const PLUGINS_DIR = process.env.PLUGINS_DIR ?? join(homedir(), '.local/share/zsh/plugins');
const HARNESS = join(here, '../ci/harness.zsh');
const RUN = join(here, 'e2e/run.zsh');

const skip = existsSync(join(PLUGINS_DIR, '@zpm'))
  ? false
  : `PLUGINS_DIR (${PLUGINS_DIR}) or its @zpm directory is missing`;

const manifests = new Map();
for (const dir of (skip ? [] : readdirSync(PLUGINS_DIR)).filter((d) => d.startsWith('zpm-zsh---pr-'))) {
  const file = join(PLUGINS_DIR, dir, 'prompt.json');
  if (!existsSync(file)) continue;
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  manifests.set(manifest.plugin, manifest);
}

const z = (short) => `zpm-zsh/pr-${short}`;

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'prompt-builder-e2e-'));
  const dirs = Object.fromEntries(
    ['home', 'data', 'tmp', 'cache', 'config', 'state', 'zdotdir'].map((name) => [name, join(root, name)]));
  for (const dir of Object.values(dirs)) mkdirSync(dir);
  const plugins = join(dirs.data, 'plugins');
  mkdirSync(plugins);
  for (const name of readdirSync(PLUGINS_DIR)) symlinkSync(join(PLUGINS_DIR, name), join(plugins, name));
  return { root, ...dirs };
}

function startZsh(box) {
  const result = spawnSync('zsh', ['--no-globalrcs', '-i', RUN], {
    encoding: 'utf8',
    timeout: 60000,
    env: {
      PATH: process.env.PATH,
      TERM: 'dumb',
      HOME: box.home,
      ZDOTDIR: box.zdotdir,
      ZSH_DATA_HOME: box.data,
      ZSH_TMP_DIR: box.tmp,
      ZSH_CACHE_HOME: box.cache,
      XDG_DATA_HOME: box.data,
      XDG_CACHE_HOME: box.cache,
      XDG_CONFIG_HOME: box.config,
      XDG_STATE_HOME: box.state,
      XDG_RUNTIME_DIR: box.tmp,
      PLUGINS_DIR: box.plugins ?? PLUGINS_DIR,
      E2E_HARNESS: HARNESS,
    },
  });
  assert.equal(result.status, 0, `zsh failed:\n${result.stdout}\n${result.stderr}`);
  assert.equal(result.stderr, '', 'zsh wrote to stderr');
  return Object.fromEntries(
    result.stdout.split('\n').filter((l) => /^[A-Z]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
}

function runLayout(state) {
  const box = sandbox();
  try {
    const snippet = generateSnippet(state, manifests);
    writeFileSync(join(box.zdotdir, '.zshrc'), `source ${box.data}/plugins/@zpm/zpm.zsh\n${snippet}\n`);
    const cold = startZsh(box);
    const warm = startZsh(box);
    const caches = readdirSync(box.tmp).filter((f) => /^zpm-cache-.*\.zsh$/.test(f));
    return { cold, warm, caches };
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
}

const chosen = (state) => [...state.left, ...state.right, ...state.extras];
const loaded = (run) => run.PLUGINS.split(' ');

test('default layout loads every chosen plugin and renders the prompt', { skip }, () => {
  const state = {
    left: ['is-root', 'user'].map(z),
    right: ['return', 'exec-time', 'node', 'python', 'php', 'rust', 'git', 'cwd'].map(z),
    extras: ['2', 'correct', 'zcalc', 'eol'].map(z),
    variants: {},
    settings: {},
  };
  const { cold, warm, caches } = runLayout(state);
  assert.equal(cold.PROMPT, ' $ ');
  assert.equal(warm.PROMPT, ' $ ');
  for (const run of [cold, warm]) {
    for (const plugin of chosen(state)) {
      assert.ok(loaded(run).includes(`@github/${plugin}`) || loaded(run).includes(plugin), `${plugin} not registered: ${run.PLUGINS}`);
    }
  }
  assert.notEqual(cold.ZPM, 'noop');
  assert.equal(warm.ZPM, 'noop');
  assert.ok(caches.length >= 2, `cache not written: ${caches}`);
});

test('custom layout keeps its setting on the cold and the warm start', { skip }, () => {
  const state = {
    left: ['git', 'user'].map(z),
    right: ['cwd'].map(z),
    extras: [],
    variants: {},
    settings: { [z('user')]: { PR_USER_SYMBOL: '❯' } },
  };
  const { cold, warm } = runLayout(state);
  assert.match(cold.PROMPT, /❯/);
  assert.match(warm.PROMPT, /❯/);
  assert.equal(warm.ZPM, 'noop');
  for (const run of [cold, warm]) {
    for (const plugin of chosen(state)) assert.ok(loaded(run).includes(plugin), `${plugin} not registered: ${run.PLUGINS}`);
  }
});
