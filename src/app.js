import Sortable from 'sortablejs';
import { discover } from './discover.js';
import flagRegistry from '../schema/flags.json' with { type: 'json' };
import { defaultFlags, effectiveVariant, renderSpans } from './render.js';
import { LANES, canPlace, defaultLanes, generateSnippet } from './snippet.js';

const $ = (id) => document.getElementById(id);

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') el.className = value;
    else if (key === 'text') el.textContent = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2).toLowerCase(), value);
    else el.setAttribute(key, value);
  }
  el.append(...children);
  return el;
}

const state = { lanes: Object.fromEntries(LANES.map((lane) => [lane, []])), settings: {}, flags: defaultFlags() };
let manifests = new Map();
let width = 120;
let sortables = [];

const FIRST_PROMPT = { left: 'PROMPT', right: 'RPROMPT' };
const CONTINUATION = { left: 'PROMPT2', right: 'RPROMPT2' };

// A short fake session; each prompt line may override global flags to show that situation.
const SESSION = [
  { ...FIRST_PROMPT, command: 'ls' },
  { output: 'README.md  package.json  src' },
  { ...FIRST_PROMPT, command: 'git status --short', overrides: { git: 'dirty' } },
  { output: ' M src/app.js' },
  { ...FIRST_PROMPT, command: 'sleep 7' },
  { ...FIRST_PROMPT, command: 'false', overrides: { duration: 'seconds' } },
  { ...FIRST_PROMPT, command: 'printf done', overrides: { exit: 'error' } },
  { output: 'done', eolMark: true },
  { ...FIRST_PROMPT, command: 'for f in *; do' },
  { ...CONTINUATION, command: 'echo $f', editable: true },
  { ...CONTINUATION, command: 'done' },
  { ...FIRST_PROMPT, command: 'gti status' },
  { left: 'SPROMPT', editable: true },
  { ...FIRST_PROMPT, command: 'zcalc' },
  { left: 'ZCALCPROMPT', command: '2+2', editable: true },
  { output: '4' },
  { ...FIRST_PROMPT, command: '', editable: true, live: true },
];

// Outside a repository no line shows git, so a git override must not contradict the global choice.
function applicableOverrides(overrides) {
  if (!overrides) return undefined;
  const { git, ...rest } = overrides;
  return git !== undefined && state.flags.git !== 'none' ? { git, ...rest } : rest;
}

function spansFor(plugin, overrides) {
  const manifest = manifests.get(plugin);
  const variant = effectiveVariant(manifest, state.settings[plugin], width, { ...state.flags, ...applicableOverrides(overrides) });
  return renderSpans(manifest, variant, state.settings[plugin]);
}

function laneLength(lane, overrides) {
  return state.lanes[lane].reduce((sum, plugin) =>
    sum + spansFor(plugin, overrides).reduce((n, span) => n + [...span.text].length, 0), 0);
}

// Empty renders show the plugin name only in the palette; the terminal shows exactly what zsh would.
function makeChip(plugin, overrides, { compact = false } = {}) {
  const manifest = manifests.get(plugin);
  const spans = compact && manifest.target !== 'segment' ? [] : spansFor(plugin, overrides);
  const rendered = spans.map((span) => h('span', { class: span.classes.join(' '), text: span.text }));
  if (spans.length) {
    return h('span', {
      class: 'chip',
      'data-plugin': plugin,
      title: manifest.name,
      onClick: () => togglePanel(plugin),
    }, ...(compact ? [h('span', { class: 'chip-text' }, ...rendered)] : rendered));
  }
  return h('span', {
    class: compact ? 'chip empty' : 'chip',
    'data-plugin': plugin,
    title: manifest.name,
    onClick: () => togglePanel(plugin),
  }, ...(compact ? [h('span', { text: manifest.name })] : []));
}

function makePart(lane, overrides, editable) {
  const part = h('span', { class: editable ? 'part editable' : 'part', 'data-lane': lane },
    ...state.lanes[lane].map((plugin) => makeChip(plugin, overrides)));
  return part;
}

function makeRow(row) {
  if (row.output !== undefined) {
    return h('div', { class: 'row out' }, h('span', { text: row.output }),
      ...(row.eolMark ? [makePart('PROMPT_EOL_MARK', undefined, true)] : []));
  }
  const nodes = [makePart(row.left, row.overrides, row.editable)];
  if (state.lanes[row.left].length && (row.left === 'PROMPT' || row.left === 'ZCALCPROMPT')) {
    nodes.push(h('span', { text: ' ' }));
  }
  nodes.push(h('span', { class: 'cmd', text: row.command ?? '' }));
  if (row.live) nodes.push(h('span', { class: 'cursor' }));
  let fits = true;
  if (row.right) {
    nodes.push(h('span', { class: 'spacer' }), makePart(row.right, row.overrides, row.editable));
    // zsh drops the right prompt when both prompts do not fit on one line.
    fits = laneLength(row.left, row.overrides) + [...(row.command ?? '')].length + 1
      + laneLength(row.right, row.overrides) <= width;
  }
  const el = h('div', { class: fits ? 'row' : 'row right-hidden' }, ...nodes);
  if (!fits) el.title = 'zsh hides the right prompt at this width';
  return el;
}

function laneGroup() {
  return {
    name: 'pieces',
    pull: true,
    put: (to, from, dragEl) => {
      const lane = to.el.dataset.lane;
      const plugin = dragEl.dataset.plugin;
      return canPlace(manifests.get(plugin), lane) && !state.lanes[lane].includes(plugin);
    },
  };
}

function setupSortables() {
  for (const sortable of sortables) sortable.destroy();
  sortables = [];
  for (const part of $('terminal').querySelectorAll('.part.editable')) {
    sortables.push(new Sortable(part, {
      group: laneGroup(),
      animation: 150,
      removeOnSpill: true,
      onSpill: (event) => {
        const lane = part.dataset.lane;
        state.lanes[lane] = state.lanes[lane].filter((plugin) => plugin !== event.item.dataset.plugin);
        scheduleRender();
      },
      onSort: () => {
        state.lanes[part.dataset.lane] = [...part.children].filter((c) => c.dataset.plugin).map((c) => c.dataset.plugin);
        scheduleRender();
      },
    }));
  }
  for (const area of $('pieces').querySelectorAll('.pieces')) {
    sortables.push(new Sortable(area, {
      group: { name: 'pieces', pull: 'clone', put: (to, from) => from.el.dataset.lane !== undefined },
      sort: false,
      animation: 150,
    }));
  }
}

let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  setTimeout(() => {
    renderQueued = false;
    update();
  }, 0);
}

function usedIn(plugin) {
  return LANES.filter((lane) => state.lanes[lane].includes(plugin));
}

const AREAS = [
  { title: 'Anywhere', pick: (m) => m.target === 'segment' && !m.side },
  { title: 'Left only', pick: (m) => m.side === 'left' },
  { title: 'Right only', pick: (m) => m.side === 'right' },
];

const SPECIAL = [
  ['PROMPT2', 'continuation (for>, quote>)'],
  ['SPROMPT', 'spelling correction'],
  ['PROMPT_EOL_MARK', 'output without trailing newline'],
  ['ZCALCPROMPT', 'zcalc'],
].map(([target, description]) => ({ title: `${target}: ${description}`, pick: (m) => m.target === target }));

function pieceChips(area) {
  return [...manifests.values()].filter(area.pick).map((manifest) => {
    const chip = makeChip(manifest.plugin, undefined, { compact: true });
    const lanes = usedIn(manifest.plugin);
    chip.classList.add('piece');
    if (lanes.length) {
      chip.classList.add('used');
      chip.title = `${manifest.name} (in ${lanes.join(', ')})`;
    }
    return chip;
  });
}

function pieceArea(area, chips) {
  return h('div', { class: 'area' }, h('h3', { class: 'area-title', text: area.title }), h('div', { class: 'pieces' }, ...chips));
}

function renderPieces() {
  const [anywhere, left, right] = AREAS.map((area) => [area, pieceChips(area)]);
  const special = SPECIAL.map((area) => [area, pieceChips(area)]).filter(([, chips]) => chips.length);
  const sides = [left, right].filter(([, chips]) => chips.length).map(([area, chips]) => pieceArea(area, chips));
  $('pieces').replaceChildren(
    ...(anywhere[1].length ? [pieceArea(anywhere[0], anywhere[1])] : []),
    ...(sides.length ? [h('div', { class: 'side-areas' }, ...sides)] : []),
    ...(special.length
      ? [h('div', { class: 'side-areas special-areas' }, ...special.map(([area, chips]) => pieceArea(area, chips)))]
      : []),
  );
}

function renderTerminal() {
  const terminal = $('terminal');
  terminal.style.setProperty('--cols', width);
  terminal.replaceChildren(...SESSION.map(makeRow));
}

function renderSnippet() {
  $('snippet').textContent = generateSnippet(state, manifests);
  const used = new Set(LANES.flatMap((lane) => state.lanes[lane]));
  const commands = [...new Set([...used].flatMap((plugin) => manifests.get(plugin).requires?.commands ?? []))];
  $('commands').replaceChildren(
    ...(commands.length
      ? ['Install these commands: ', ...commands.flatMap((c, i) => [i ? ', ' : '', h('code', { text: c })])]
      : []),
  );
}

function update() {
  renderTerminal();
  renderPieces();
  setupSortables();
  renderSnippet();
  markSelected();
}

function settingInput(plugin, name, spec) {
  const current = state.settings[plugin]?.[name];
  const input = h('input', {
    type: spec.type === 'number' ? 'number' : 'text',
    placeholder: String(spec.default),
    title: spec.description,
    onInput: (event) => {
      const raw = event.target.value;
      const value = spec.type === 'number' ? (raw === '' ? NaN : Number(raw)) : raw;
      const settings = (state.settings[plugin] ??= {});
      if (raw === '' || Number.isNaN(value)) delete settings[name];
      else settings[name] = value;
      update();
    },
  });
  if (current !== undefined) input.value = String(current);
  return h('label', {},
    h('span', { class: 'setting-name', text: name }),
    input,
    h('span', { text: spec.description }),
  );
}

let selected = null;

function markSelected() {
  for (const el of document.querySelectorAll('[data-plugin]')) {
    el.classList.toggle('selected', el.dataset.plugin === selected);
  }
}

function closePanel() {
  selected = null;
  $('panel').hidden = true;
  $('panel').replaceChildren();
  markSelected();
}

function renderPanel() {
  const plugin = selected;
  const manifest = manifests.get(plugin);
  const commands = manifest.requires?.commands ?? [];
  const removers = usedIn(plugin).map((lane) => h('button', {
    type: 'button',
    class: 'remove',
    text: `Remove from ${lane}`,
    onClick: () => {
      state.lanes[lane] = state.lanes[lane].filter((p) => p !== plugin);
      update();
      renderPanel();
    },
  }));
  $('panel').replaceChildren(
    h('div', { class: 'card-head' }, h('strong', { text: manifest.name }), h('code', { text: plugin })),
    h('p', { text: manifest.description }),
    ...Object.entries(manifest.settings).map(([name, spec]) => settingInput(plugin, name, spec)),
    ...(commands.length
      ? [h('div', { class: 'requires' }, 'Requires: ', ...commands.flatMap((c, i) => [i ? ', ' : '', h('code', { text: c })]))]
      : []),
    ...(removers.length ? [h('div', { class: 'removers' }, ...removers)] : []),
  );
  $('panel').hidden = false;
}

function togglePanel(plugin) {
  if (selected === plugin) return closePanel();
  selected = plugin;
  renderPanel();
  markSelected();
}

function flagControl(name, spec) {
  const set = (value) => {
    state.flags[name] = value;
    update();
  };
  const label = (control) => h('label', { class: 'flag' }, h('span', { text: spec.label }), control);
  if (spec.type === 'bool') {
    return label(h('input', { type: 'checkbox', ...(state.flags[name] ? { checked: '' } : {}),
      onChange: (event) => set(event.target.checked) }));
  }
  if (spec.type === 'enum') {
    return label(h('select', { onChange: (event) => set(event.target.value) },
      ...spec.values.map((v) => h('option', { value: v, text: v, ...(state.flags[name] === v ? { selected: '' } : {}) }))));
  }
  return h('div', { class: 'flag' }, h('span', { text: spec.label }),
    h('span', { class: 'chips' }, ...spec.values.map((v) => h('button', {
      type: 'button',
      class: state.flags[name].includes(v) ? 'toggle on' : 'toggle',
      text: v,
      onClick: () => set(state.flags[name].includes(v)
        ? state.flags[name].filter((x) => x !== v)
        : [...state.flags[name], v]),
    }))));
}

function renderSituation() {
  $('situation-flags').replaceChildren(...Object.entries(flagRegistry).map(([n, s]) => flagControl(n, s)));
}

function build() {
  for (const [lane, plugins] of Object.entries(defaultLanes())) {
    state.lanes[lane] = plugins.filter((p) => manifests.has(p) && canPlace(manifests.get(p), lane));
  }
}

async function main() {
  const source = new URLSearchParams(location.search).has('local') ? 'local' : 'github';
  const found = await discover(fetch.bind(globalThis), source);
  manifests = found.manifests;
  if (found.skipped.length) {
    $('skipped').textContent = 'Skipped: ' + found.skipped.map((s) => `${s.repo} (${s.reason})`).join('; ');
  }
  build();
  renderSituation();

  $('width').addEventListener('input', (event) => {
    width = Number(event.target.value);
    $('width-value').textContent = width;
    update();
  });
  $('copy').addEventListener('click', async (event) => {
    let label = 'Copied';
    try {
      await navigator.clipboard.writeText($('snippet').textContent);
    } catch {
      label = 'Copy failed';
    }
    event.target.textContent = label;
    setTimeout(() => { event.target.textContent = 'Copy'; }, 1500);
  });
  document.addEventListener('click', (event) => {
    if (selected && !event.target.closest('#panel, .chip')) closePanel();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closePanel();
  });
  update();
}

main().catch((error) => {
  $('error').textContent = error.message;
});
