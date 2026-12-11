import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  conditionFixLabel, defaultFlags, describeCondition, effectiveVariant, laneColumns, parseNumberSetting, previewedSettings, renderSpans,
  rightPromptFits, rightPromptNeeds, SLOT_COLS, zshDefault,
} from '../src/render.js';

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

test('no leading space when every span renders empty', () => {
  const m = { target: 'segment', settings: { PR_X: { type: 'string', default: '' } } };
  assert.deepEqual(renderSpans(m, { sample: [{ text: '{PR_X}' }] }, {}), [{ text: '', classes: [] }]);
  assert.equal(renderSpans(m, { sample: [{ text: '{PR_X}' }] }, { PR_X: 'a' })[0].text, ' ');
});

test('right prompt fit follows zsh', () => {
  // Checked in real zsh: PROMPT='ab ' RPROMPT='xyz' shows the right prompt at 8 columns, not at 7.
  assert.equal(rightPromptFits(3, 0, 3, 8), true);
  assert.equal(rightPromptFits(3, 0, 3, 7), false);
  assert.equal(rightPromptNeeds(3, 0, 3), 8);
  assert.equal(rightPromptFits(10, 5, 0, 12), true);
});

test('zsh defaults for unset special prompts', () => {
  const flags = defaultFlags();
  assert.equal(zshDefault('PROMPT2', flags)[0].text, 'for> ');
  assert.equal(zshDefault('SPROMPT', flags)[0].text, "zsh: correct 'gti' to 'git' [nyae]? ");
  assert.deepEqual(zshDefault('PROMPT_EOL_MARK', flags), [{ text: '%', classes: ['c-bold', 'c-reverse'] }]);
  assert.equal(zshDefault('PROMPT_EOL_MARK', { ...flags, root: true })[0].text, '#');
  assert.equal(zshDefault('ZCALCPROMPT', flags)[0].text, '1> ');
  assert.equal(zshDefault('PROMPT', flags), null);
  assert.equal(zshDefault('RPROMPT2', flags), null);
});

test('settings the preview uses', () => {
  const names = previewedSettings({
    ...git,
    settings: { ...git.settings, PR_GIT_FORMAT: { type: 'string', default: 'x', description: 'd' } },
  });
  assert.ok(names.has('PR_GIT_STATUS_CHANGED'));
  assert.ok(names.has('PR_GIT_MIN_WIDTH'));
  assert.ok(!names.has('PR_GIT_FORMAT'));
});

test('conditions read as sentences', () => {
  assert.equal(describeCondition('root', true), 'running as root');
  assert.equal(describeCondition('jobs', true), 'background jobs are on');
  assert.equal(describeCondition('ssh', false), 'not over SSH');
  assert.equal(describeCondition('projects', 'php'), 'Project files include php');
  assert.equal(describeCondition('exit', 'error'), 'Exit status = error');
  assert.equal(describeCondition('duration', 'seconds'), 'Last command took = seconds');
});

test('fix button names what it does', () => {
  assert.equal(conditionFixLabel({ root: true }), 'Turn on');
  assert.equal(conditionFixLabel({ projects: 'php' }), 'Turn on');
  assert.equal(conditionFixLabel({ ssh: false }), 'Turn off');
  assert.equal(conditionFixLabel({ duration: 'seconds' }), 'Set it');
  assert.equal(conditionFixLabel({ root: true, git: 'dirty' }), 'Set it');
});

test('lane columns count what is drawn', () => {
  assert.equal(laneColumns(2, { trailing: true }), 3);
  assert.equal(laneColumns(0, { slot: true, trailing: true }), SLOT_COLS + 1);
  assert.equal(laneColumns(0, { slot: true }), SLOT_COLS);
  assert.equal(laneColumns(0), 0);
  assert.equal(laneColumns(5, { slot: true }), 5);
});

test('number settings are whole numbers from 0 to 1000', () => {
  assert.equal(parseNumberSetting('0'), 0);
  assert.equal(parseNumberSetting('150'), 150);
  assert.equal(parseNumberSetting('1000'), 1000);
  for (const raw of ['', '-5', '1.5', '1e3', '1e999', '1001', ' 5', 'abc']) assert.equal(parseNumberSetting(raw), null, raw);
});
