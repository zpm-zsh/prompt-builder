import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateSnippet, canPlace, defaultLanes, LANES, PROMPT_LANES } from '../src/snippet.js';

const COMMON = ['zpm-zsh/colors', 'zpm-zsh/helpers'];

function manifest(short, { async = false, target = 'segment', variable, requires = [], settings = {} } = {}) {
  return {
    schema: 1,
    plugin: `zpm-zsh/pr-${short}`,
    name: short,
    description: short,
    target,
    variable: variable ?? `pr_${short.replaceAll('-', '_')}`,
    async,
    requires: { plugins: requires },
    settings,
    variants: [{ id: 'x', description: 'x', sample: [] }],
  };
}

const defs = [
  manifest('is-root', { requires: COMMON }),
  manifest('user', { requires: COMMON }),
  manifest('return', { async: true, requires: COMMON }),
  manifest('exec-time', { async: true, requires: COMMON }),
  manifest('node', { async: true, requires: COMMON }),
  manifest('python', { async: true, requires: COMMON }),
  manifest('php', { async: true, requires: COMMON }),
  manifest('rust', { async: true, requires: COMMON }),
  manifest('git', {
    async: true,
    requires: COMMON,
    settings: { PR_GIT_STATUS_CHANGED: { type: 'string', default: '±', description: 'd' } },
  }),
  manifest('cwd', { async: true, requires: COMMON }),
  manifest('2', { target: 'PROMPT2', variable: 'pr_2' }),
  manifest('correct', { target: 'SPROMPT', variable: 'pr_correct' }),
  manifest('zcalc', { target: 'ZCALCPROMPT', variable: 'pr_zcalc' }),
  manifest('eol', { target: 'PROMPT_EOL_MARK', variable: 'pr_eol' }),
];
const manifests = new Map(defs.map((m) => [m.plugin, m]));
const z = (short) => `zpm-zsh/pr-${short}`;

const defaultState = () => ({ lanes: defaultLanes(), variants: {}, settings: {} });
const emptyLanes = () => Object.fromEntries(LANES.map((lane) => [lane, []]));

test('default layout snippet', () => {
  assert.equal(generateSnippet(defaultState(), manifests), [
    'zpm load zpm-zsh/colors zpm-zsh/helpers',
    '',
    'zpm load zpm-zsh/pr-is-root zpm-zsh/pr-user',
    '',
    'zpm load zpm-zsh/pr-return,async zpm-zsh/pr-exec-time,async zpm-zsh/pr-node,async zpm-zsh/pr-python,async zpm-zsh/pr-php,async zpm-zsh/pr-rust,async zpm-zsh/pr-git,async zpm-zsh/pr-cwd,async zpm-zsh/pr-2 zpm-zsh/pr-correct zpm-zsh/pr-zcalc zpm-zsh/pr-eol',
    '',
    'setopt prompt_subst',
    "PROMPT='${pr_is_root}${pr_user} '",
    "RPROMPT='${pr_return}${pr_exec_time}${pr_node}${pr_python}${pr_php}${pr_rust}${pr_git}${pr_cwd}'",
    "PROMPT2='${pr_2}'",
    "SPROMPT='${pr_correct}'",
    "ZCALCPROMPT='${pr_zcalc} '",
    "PROMPT_EOL_MARK='${pr_eol}'",
  ].join('\n'));
});

test('snippet quotes values', () => {
  const state = defaultState();
  state.settings[z('git')] = { PR_GIT_STATUS_CHANGED: "it's $HOME %" };
  const snippet = generateSnippet(state, manifests);
  assert.ok(snippet.startsWith("PR_GIT_STATUS_CHANGED='it'\\''s $HOME %'\n\nzpm load"));
});

test('numbers are written bare', () => {
  const m = new Map(manifests);
  m.set(z('git'), manifest('git', {
    settings: { PR_GIT_MIN_WIDTH: { type: 'number', default: 60, description: 'd' } },
  }));
  const state = defaultState();
  state.settings[z('git')] = { PR_GIT_MIN_WIDTH: 40 };
  assert.ok(generateSnippet(state, m).startsWith('PR_GIT_MIN_WIDTH=40\n\n'));
});

test('left segment never async', () => {
  const state = { lanes: { ...emptyLanes(), PROMPT: [z('git')] }, variants: {}, settings: {} };
  const snippet = generateSnippet(state, manifests);
  assert.match(snippet, /^zpm load zpm-zsh\/pr-git$/m);
  assert.doesNotMatch(snippet, /,async/);
});

test('unchanged setting omitted', () => {
  const state = defaultState();
  state.settings[z('git')] = { PR_GIT_STATUS_CHANGED: '±' };
  assert.ok(generateSnippet(state, manifests).startsWith('zpm load zpm-zsh/colors'));
});

test('segment in RPROMPT2 emits an RPROMPT2 line', () => {
  const state = defaultState();
  state.lanes.RPROMPT2 = [z('cwd')];
  assert.match(generateSnippet(state, manifests), /^RPROMPT2='\$\{pr_cwd\}'$/m);
});

test('plugin in two lanes is loaded once', () => {
  const state = defaultState();
  state.lanes.PROMPT2 = [z('2'), z('git')];
  const snippet = generateSnippet(state, manifests);
  assert.equal(snippet.match(/pr-git/g).length, 1);
  assert.match(snippet, /^PROMPT2='\$\{pr_2\}\$\{pr_git\}'$/m);
  assert.match(snippet, /\$\{pr_git\}\$\{pr_cwd\}'$/m);
});

test('empty lanes other than PROMPT and RPROMPT are omitted', () => {
  const state = { lanes: emptyLanes(), variants: {}, settings: {} };
  assert.equal(generateSnippet(state, manifests), "setopt prompt_subst\nPROMPT=''\nRPROMPT=''");
  state.lanes.PROMPT2 = [];
  assert.doesNotMatch(generateSnippet(state, manifests), /PROMPT2/);
});

test('canPlace', () => {
  for (const lane of PROMPT_LANES) assert.equal(canPlace(manifests.get(z('git')), lane), true);
  for (const lane of ['SPROMPT', 'PROMPT_EOL_MARK', 'ZCALCPROMPT']) {
    assert.equal(canPlace(manifests.get(z('git')), lane), false, lane);
  }
  assert.equal(canPlace(manifests.get(z('eol')), 'ZCALCPROMPT'), false);
  assert.equal(canPlace(manifests.get(z('eol')), 'PROMPT_EOL_MARK'), true);
  assert.equal(canPlace(manifests.get(z('correct')), 'SPROMPT'), true);
  assert.equal(canPlace(manifests.get(z('correct')), 'PROMPT2'), false);
  assert.equal(canPlace(manifests.get(z('2')), 'RPROMPT'), false);
  assert.equal(canPlace(manifests.get(z('2')), 'PROMPT2'), true);
  assert.equal(canPlace(manifests.get(z('zcalc')), 'PROMPT2'), false);
  const left = { ...manifests.get(z('git')), side: 'left' };
  assert.equal(canPlace(left, 'RPROMPT'), false);
  assert.equal(canPlace(left, 'PROMPT2'), true);
  assert.equal(canPlace(left, 'SPROMPT'), false);
  const right = { ...manifests.get(z('git')), side: 'right' };
  assert.equal(canPlace(right, 'PROMPT'), false);
  assert.equal(canPlace(right, 'RPROMPT2'), true);
});
