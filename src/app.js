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
let sortables = [];

const MIN_COLS = 40;
const MAX_COLS = 200;
let width = 120;

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const animation = () => (reducedMotion.matches ? 0 : 150);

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

function spanNodes(spans) {
  return spans.map((span) => h('span', { class: span.classes.join(' '), text: span.text }));
}

function activateOnKey(event, action) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    action();
  }
}

// The terminal shows exactly what zsh would, so a piece that renders nothing leaves no trace.
function makeChip(plugin, overrides) {
  const manifest = manifests.get(plugin);
  return h('span', {
    class: 'chip',
    'data-plugin': plugin,
    title: manifest.name,
    tabindex: '0',
    role: 'button',
    onClick: () => toggleInspector(plugin),
    onKeydown: (event) => activateOnKey(event, () => toggleInspector(plugin)),
  }, ...spanNodes(spansFor(plugin, overrides)));
}

// Every prompt in the session accepts drops for its lane; "editable" ones also show an empty slot.
function makePart(lane, overrides, editable) {
  return h('span', { class: editable ? 'part droppable editable' : 'part droppable', 'data-lane': lane },
    ...state.lanes[lane].map((plugin) => makeChip(plugin, overrides)));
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
    const right = makePart(row.right, row.overrides, row.editable);
    right.classList.add('rprompt');
    nodes.push(h('span', { class: 'spacer' }), right);
    // zsh drops the right prompt when both prompts and the gap after the right one (ZLE_RPROMPT_INDENT=1) do not fit.
    fits = laneLength(row.left, row.overrides) + [...(row.command ?? '')].length + 1
      + laneLength(row.right, row.overrides) + 1 <= width;
  }
  const el = h('div', { class: fits ? 'row' : 'row right-hidden' }, ...nodes);
  if (!fits) el.title = 'zsh hides the right prompt at this width';
  return el;
}

function clearDropTargets() {
  for (const el of document.querySelectorAll('.drop-target')) el.classList.remove('drop-target');
}

function markDropTarget(event) {
  clearDropTargets();
  if (event.to.classList.contains('part')) event.to.classList.add('drop-target');
}

function endDrag() {
  clearDropTargets();
  document.body.classList.remove('removing');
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
  for (const part of $('terminal').querySelectorAll('.part.droppable')) {
    sortables.push(new Sortable(part, {
      group: laneGroup(),
      animation: animation(),
      removeOnSpill: true,
      onStart: () => document.body.classList.add('removing'),
      onMove: markDropTarget,
      onEnd: endDrag,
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
  for (const list of $('pieces').querySelectorAll('.piece-list')) {
    sortables.push(new Sortable(list, {
      group: { name: 'pieces', pull: 'clone', put: (to, from) => from.el.dataset.lane !== undefined },
      sort: false,
      animation: animation(),
      onMove: markDropTarget,
      // While a piece is dragged, outline every prompt that would accept it.
      onStart: (event) => {
        const plugin = event.item.dataset.plugin;
        locate(LANES.filter((lane) => canPlace(manifests.get(plugin), lane) && !state.lanes[lane].includes(plugin)));
      },
      onEnd: (event) => {
        locate([]);
        endDrag(event);
      },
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

const ANYWHERE = { title: 'Anywhere', lanes: ['PROMPT', 'RPROMPT', 'PROMPT2', 'RPROMPT2'], pick: (m) => m.target === 'segment' && !m.side };
const SIDES = [
  { title: 'Left side', lanes: ['PROMPT', 'PROMPT2'], pick: (m) => m.side === 'left' },
  { title: 'Right side', lanes: ['RPROMPT', 'RPROMPT2'], pick: (m) => m.side === 'right' },
];
const SPECIAL = [
  ['PROMPT2', 'Continuation lines'],
  ['SPROMPT', 'Spelling correction'],
  ['PROMPT_EOL_MARK', 'Missing newline mark'],
  ['ZCALCPROMPT', 'zcalc'],
].map(([target, title]) => ({ title: title + ' (' + target + ')', lanes: [target], pick: (m) => m.target === target }));

// Lanes outlined in the terminal while a palette group heading is hovered or focused;
// a clicked heading pulses its lanes and leaves them faintly marked until it is clicked again or Escape.
let locatedLanes = [];
let pinnedLanes = [];
function applyLocate(pulse = false) {
  for (const part of $('terminal').querySelectorAll('.part')) {
    const on = locatedLanes.includes(part.dataset.lane);
    part.classList.toggle('locate', on);
    part.classList.toggle('locate-faint', !on && pinnedLanes.includes(part.dataset.lane));
    if (pulse && on) {
      part.classList.remove('locate-pulse');
      void part.offsetWidth;
      part.classList.add('locate-pulse');
    }
  }
}
function pin(lanes) {
  const same = lanes.length === pinnedLanes.length && lanes.every((lane) => pinnedLanes.includes(lane));
  pinnedLanes = same ? [] : lanes;
  if (pinnedLanes.length) locate(lanes, true);
  else applyLocate();
}
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && pinnedLanes.length) {
    pinnedLanes = [];
    applyLocate();
  }
});
function locate(lanes, pulse = false) {
  locatedLanes = lanes;
  applyLocate(pulse);
  if (pulse) {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    $('terminal').scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
  }
}

function pieceRow(manifest) {
  const { plugin } = manifest;
  // The palette shows what the piece looks like when it has something to show, whatever the current situation.
  const shown = manifest.variants.find((variant) => variant.sample.length);
  const spans = shown ? renderSpans(manifest, shown, state.settings[plugin]) : [];
  const lanes = usedIn(plugin);
  const sample = spans.length
    ? h('span', { class: 'swatch-text' }, ...spanNodes(spans))
    : h('span', { class: 'swatch-text swatch-empty', text: plugin.split('/').pop() });
  return h('li', {
    class: 'piece',
    'data-plugin': plugin,
    tabindex: '0',
    role: 'button',
    'aria-label': manifest.name + (lanes.length ? ', used in ' + lanes.join(', ') : ''),
    onClick: () => toggleInspector(plugin),
    onKeydown: (event) => activateOnKey(event, () => toggleInspector(plugin)),
  },
  h('span', { class: 'swatch' }, sample),
  h('span', { class: 'piece-label' },
    h('span', { class: 'piece-name', text: manifest.name }),
    ...(lanes.length ? [h('span', { class: 'piece-used', text: lanes.join(', ') })] : [])));
}

function pieceGroup(area, extraClass = '') {
  const rows = [...manifests.values()].filter(area.pick).map(pieceRow);
  if (!rows.length) return null;
  return h('section', { class: ('piece-group ' + extraClass).trim() },
    h('h3', {},
      h('button', {
        type: 'button',
        class: 'group-locate',
        title: 'Show where these pieces go in the terminal',
        text: area.title,
        onMouseenter: () => locate(area.lanes),
        onMouseleave: () => locate([]),
        onFocus: () => locate(area.lanes),
        onBlur: () => locate([]),
        onClick: () => pin(area.lanes),
      })),
    h('ul', { class: 'piece-list' }, ...rows));
}

function renderPieces() {
  const sides = SIDES.map((area) => pieceGroup(area)).filter(Boolean);
  $('pieces').replaceChildren(...[
    pieceGroup(ANYWHERE),
    sides.length ? h('div', { class: 'sides' }, ...sides) : null,
    ...SPECIAL.map((area) => pieceGroup(area)),
  ].filter(Boolean));
}

// Why a piece in the prompt shows nothing (or less) on the live line, and a one-click way to change that.
function describeCondition(name, value) {
  const spec = flagRegistry[name];
  if (spec.type === 'bool') return (value ? '' : 'not ') + spec.label.toLowerCase();
  if (spec.type === 'set') return spec.label + ' include ' + value;
  return spec.label + ': ' + valueLabel(value).toLowerCase();
}

function applyConditions(when) {
  for (const [name, value] of Object.entries(when)) {
    state.flags[name] = flagRegistry[name].type === 'set'
      ? [...new Set([...state.flags[name], value])]
      : value;
  }
  update();
  syncFlagPanels();
}

function pieceStatus(plugin) {
  const manifest = manifests.get(plugin);
  for (const rule of manifest.width ?? []) {
    const need = state.settings[plugin]?.[rule.below] ?? manifest.settings[rule.below].default;
    if (need > width) {
      return {
        reason: (rule.variant === 'hidden' ? 'hidden' : 'shortened') + ' below ' + need + ' columns (' + rule.below + ')',
        fixLabel: need <= MAX_COLS ? 'Widen to ' + need : null,
        fix: () => setWidth(need),
      };
    }
  }
  const variant = effectiveVariant(manifest, state.settings[plugin], width, state.flags);
  if (variant?.sample.length) return null;
  const widthTargets = new Set((manifest.width ?? []).map((rule) => rule.variant));
  const shown = manifest.variants.find((v) => !widthTargets.has(v.id) && v.sample.length && v.when);
  if (!shown) return { reason: 'shows nothing in this situation', fixLabel: null };
  const conditions = Object.entries(shown.when);
  return {
    reason: 'shown only when ' + conditions.map(([n, v]) => describeCondition(n, v)).join(' and '),
    fixLabel: 'Turn on',
    fix: () => applyConditions(shown.when),
  };
}

function statusLine(plugin, status, withName) {
  return [
    ...(withName ? [h('strong', { text: manifests.get(plugin).name }), h('span', { text: ' ' })] : []),
    h('span', { text: status.reason }),
    ...(status.fixLabel ? [h('span', { text: ' ' }), h('button', {
      type: 'button', class: 'link-button', text: status.fixLabel, onClick: status.fix,
    })] : []),
  ];
}

function renderPieceStatus() {
  let el = document.getElementById('piece-status');
  if (!el) {
    el = h('div', { id: 'piece-status', class: 'piece-status', role: 'status' });
    $('window').after(el);
  }
  const used = [...new Set(LANES.flatMap((lane) => state.lanes[lane]))];
  const rows = used.map((plugin) => [plugin, pieceStatus(plugin)]).filter(([, s]) => s);
  el.hidden = !rows.length;
  el.replaceChildren(...(rows.length ? [
    h('p', { text: 'Not fully shown on the last line:' }),
    h('ul', {}, ...rows.map(([plugin, s]) => h('li', {}, ...statusLine(plugin, s, true)))),
  ] : []));
}

function renderTerminal() {
  const terminal = $('terminal');
  terminal.style.setProperty('--cols', width);
  terminal.replaceChildren(...SESSION.map(makeRow));
  applyLocate();
  renderPieceStatus();
  $('window-title').textContent = 'zsh — ' + width + ' columns';
  $('resize').setAttribute('aria-valuenow', width);
  $('resize').setAttribute('aria-valuetext', width + ' columns');
}

function commandList(commands) {
  return commands.flatMap((c, i) => [i ? ', ' : '', h('code', { text: c })]);
}

function renderSnippet() {
  $('snippet').textContent = generateSnippet(state, manifests);
  const used = new Set(LANES.flatMap((lane) => state.lanes[lane]));
  const commands = [...new Set([...used].flatMap((plugin) => manifests.get(plugin).requires?.commands ?? []))];
  $('commands').replaceChildren(...(commands.length ? ['Needs: ', ...commandList(commands)] : []));
  $('commands').hidden = !commands.length;
}

function update() {
  renderTerminal();
  renderPieces();
  setupSortables();
  renderSnippet();
  markSelected();
}

function setWidth(cols) {
  const next = Math.min(MAX_COLS, Math.max(MIN_COLS, Math.round(cols)));
  if (next === width) return;
  width = next;
  update();
}

const FONT_SIZES = [0.6875, 0.75, 0.8125, 0.875, 0.9375, 1, 1.125];
let fontIndex = 3;
// Like a terminal zoom: the window keeps its size in pixels, so smaller text means more columns.
function setFont(index) {
  if (index < 0 || index >= FONT_SIZES.length) return;
  const pixels = width * charWidth();
  fontIndex = index;
  $('terminal').style.fontSize = FONT_SIZES[index] + 'rem';
  $('font-smaller').disabled = index === 0;
  $('font-larger').disabled = index === FONT_SIZES.length - 1;
  setWidth(pixels / charWidth());
  update();
}

function charWidth() {
  const probe = h('span', { class: 'probe', text: '0'.repeat(10) });
  $('terminal').append(probe);
  const w = probe.getBoundingClientRect().width / 10;
  probe.remove();
  return w;
}

// The default width is a preference, not a requirement: start narrower when the stage cannot show it whole.
function fitInitialWidth() {
  const stage = document.querySelector('.stage-scroll');
  const overflow = $('window').getBoundingClientRect().width - stage.clientWidth;
  if (overflow > 0) setWidth(width - Math.ceil(overflow / charWidth()) - 2);
}

function setupResize() {
  const handle = $('resize');
  handle.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startCols = width;
    const ch = charWidth();
    document.body.classList.add('resizing');
    const move = (e) => setWidth(startCols + (e.clientX - startX) / ch);
    const stop = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
      document.body.classList.remove('resizing');
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  });
  handle.addEventListener('keydown', (event) => {
    const step = event.shiftKey ? 10 : 1;
    if (event.key === 'ArrowLeft') setWidth(width - step);
    else if (event.key === 'ArrowRight') setWidth(width + step);
    else if (event.key === 'Home') setWidth(MIN_COLS);
    else if (event.key === 'End') setWidth(MAX_COLS);
    else return;
    event.preventDefault();
  });
}

function settingField(plugin, name, spec) {
  const id = 'setting-' + name;
  const current = state.settings[plugin]?.[name];
  const input = h('input', {
    id,
    type: spec.type === 'number' ? 'number' : 'text',
    placeholder: String(spec.default),
    'aria-describedby': id + '-description',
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
  return h('div', { class: 'field' },
    h('label', { for: id, class: 'setting-name', text: name }),
    h('p', { id: id + '-description', class: 'meta', text: spec.description }),
    input,
  );
}

let selected = null;

function markSelected() {
  for (const el of document.querySelectorAll('[data-plugin]')) {
    el.classList.toggle('selected', el.dataset.plugin === selected);
  }
}

function closeInspector() {
  if (!selected) return;
  selected = null;
  $('inspector').hidden = true;
  $('inspector').replaceChildren();
  $('situation').hidden = false;
  markSelected();
}

// Global flags this piece's variants react to, with the values it checks.
function flagsOf(manifest) {
  const flags = new Map();
  for (const variant of manifest.variants) {
    for (const [name, value] of Object.entries(variant.when ?? {})) {
      if (!(name in flagRegistry)) continue;
      flags.set(name, [...new Set([...(flags.get(name) ?? []), value])]);
    }
  }
  return flags;
}

function renderInspector() {
  const plugin = selected;
  const manifest = manifests.get(plugin);
  const reacts = [...flagsOf(manifest)];
  const commands = manifest.requires?.commands ?? [];
  const lanes = usedIn(plugin);
  const settings = Object.entries(manifest.settings);
  $('inspector').replaceChildren(
    h('button', { type: 'button', class: 'back', text: 'Situation', onClick: closeInspector }),
    h('h2', { id: 'inspector-heading', text: manifest.name }),
    h('p', { class: 'meta mono', text: plugin }),
    h('p', { text: manifest.description }),
    ...(() => {
      const status = usedIn(plugin).length ? pieceStatus(plugin) : null;
      return status ? [h('p', { class: 'meta piece-now' }, h('span', { text: 'Now ' }), ...statusLine(plugin, status, false))] : [];
    })(),
    h('section', { class: 'group' },
      h('h3', { text: 'Used in' }),
      lanes.length
        ? h('div', { class: 'pills' }, ...lanes.map((lane) => h('button', {
          type: 'button',
          class: 'pill removable',
          'aria-label': 'Remove from ' + lane,
          title: 'Remove from ' + lane,
          onClick: () => {
            state.lanes[lane] = state.lanes[lane].filter((p) => p !== plugin);
            update();
            renderInspector();
          },
        }, h('span', { class: 'mono', text: lane }), h('span', { class: 'x', 'aria-hidden': 'true', text: '×' }))))
        : h('p', { class: 'meta', text: 'Not in the prompt yet. Drag it into the terminal.' })),
    ...(reacts.length
      ? [h('section', { class: 'group' }, h('h3', { text: 'Shown when' }),
        h('p', { class: 'meta', text: 'Situation switches this piece reacts to. They change the whole preview.' }),
        ...reacts.map(([name, values]) => flagRegistry[name].type === 'set'
          // Set flags render as bare pills; give them the flag's name like the other controls have.
          ? h('div', { class: 'field' }, h('span', { class: 'field-label', text: flagRegistry[name].label }),
            flagControl(name, flagRegistry[name].label, { only: values, idPrefix: 'inspector-flag-' }))
          : flagControl(name, flagRegistry[name].label, { idPrefix: 'inspector-flag-' })))]
      : []),
    ...(settings.length
      ? [h('section', { class: 'group' }, h('h3', { text: 'Settings' }),
        ...settings.map(([name, spec]) => settingField(plugin, name, spec)))]
      : []),
    ...(commands.length
      ? [h('section', { class: 'group' }, h('h3', { text: 'Needs' }), h('p', {}, ...commandList(commands)))]
      : []),
  );
  $('inspector').setAttribute('aria-labelledby', 'inspector-heading');
  $('situation').hidden = true;
  $('inspector').hidden = false;
}

function toggleInspector(plugin) {
  if (selected === plugin) return closeInspector();
  selected = plugin;
  renderInspector();
  markSelected();
}

const SITUATION = [
  { title: 'Last command', flags: [['exit', 'Exit status'], ['duration', 'Duration']] },
  { title: 'Where you are', flags: [['git'], ['dir']] },
  { title: 'Session', flags: [['root'], ['ssh'], ['nested'], ['jobs'], ['keymap'], ['battery']] },
  { title: 'Project files', flags: [['projects', '']] },
  { title: 'Active environments', flags: [['envs', '']] },
];
const SEGMENTED = new Set(['exit', 'duration', 'keymap']);
const VALUE_LABELS = { ok: 'OK' };
const valueLabel = (v) => VALUE_LABELS[v] ?? v.charAt(0).toUpperCase() + v.slice(1);

// only: for set flags, the values to offer (the inspector shows just the ones a piece reacts to).
function flagControl(name, label, { only, idPrefix = 'flag-' } = {}) {
  const spec = flagRegistry[name];
  const id = idPrefix + name;
  const set = (value) => {
    state.flags[name] = value;
    update();
    renderSituation();
    if (!$('inspector').hidden) renderInspector();
    document.getElementById(id)?.querySelector('[data-value="' + CSS.escape(String(value)) + '"], input, select')?.focus();
  };
  if (spec.type === 'bool') {
    return h('label', { class: 'switch-row' },
      h('span', { text: label }),
      h('input', { id, type: 'checkbox', role: 'switch', class: 'switch', ...(state.flags[name] ? { checked: '' } : {}),
        onChange: (event) => { state.flags[name] = event.target.checked; update(); syncFlagPanels(); } }));
  }
  if (spec.type === 'enum' && SEGMENTED.has(name)) {
    return h('div', { class: 'field' },
      h('span', { class: 'field-label', id: id + '-label', text: label }),
      h('div', { class: 'segmented', role: 'radiogroup', 'aria-labelledby': id + '-label' },
        ...spec.values.map((v) => h('label', {},
          h('input', { type: 'radio', name: id, value: v, ...(state.flags[name] === v ? { checked: '' } : {}),
            onChange: () => { state.flags[name] = v; update(); syncFlagPanels(); } }),
          h('span', { text: valueLabel(v) })))));
  }
  if (spec.type === 'enum') {
    return h('div', { class: 'field' },
      h('label', { for: id, class: 'field-label', text: label }),
      h('select', { id, onChange: (event) => { state.flags[name] = event.target.value; update(); syncFlagPanels(); } },
        ...spec.values.map((v) => h('option', { value: v, text: valueLabel(v), ...(state.flags[name] === v ? { selected: '' } : {}) }))));
  }
  return h('div', { class: 'pills', id, role: 'group', 'aria-label': spec.label },
    ...spec.values.filter((v) => !only || only.includes(v)).map((v) => h('button', {
      type: 'button',
      class: 'pill toggle',
      'data-value': v,
      'aria-pressed': String(state.flags[name].includes(v)),
      text: v,
      onClick: () => set(state.flags[name].includes(v)
        ? state.flags[name].filter((x) => x !== v)
        : [...state.flags[name], v]),
    })));
}

// Keep the situation panel and an open inspector showing the same flag values.
function syncFlagPanels() {
  renderSituation();
  if (!$('inspector').hidden) renderInspector();
}

function renderSituation() {
  const listed = new Set(SITUATION.flatMap((g) => g.flags.map(([n]) => n)));
  const other = Object.keys(flagRegistry).filter((n) => !listed.has(n)).map((n) => [n]);
  const groups = other.length ? [...SITUATION, { title: 'Other', flags: other }] : SITUATION;
  $('situation-flags').replaceChildren(...groups.map((group) => h('section', { class: 'group' },
    h('h3', { text: group.title }),
    ...group.flags.filter(([n]) => n in flagRegistry)
      .map(([n, label]) => flagControl(n, label ?? flagRegistry[n].label)))));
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
    $('skipped').textContent = 'Skipped: ' + found.skipped.map((s) => s.repo + ' (' + s.reason + ')').join('; ');
  }
  build();
  renderSituation();
  setupResize();
  $('font-smaller').addEventListener('click', () => setFont(fontIndex - 1));
  $('font-larger').addEventListener('click', () => setFont(fontIndex + 1));

  let copyTimer;
  $('copy').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    let label = 'Copied';
    try {
      await navigator.clipboard.writeText($('snippet').textContent);
    } catch {
      label = 'Copy failed';
    }
    button.textContent = label;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { button.textContent = 'Copy snippet'; }, 1500);
  });
  document.addEventListener('click', (event) => {
    if (selected && event.target.isConnected && !event.target.closest('#inspector, [data-plugin]')) closeInspector();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeInspector();
  });
  update();
  fitInitialWidth();
}

main().catch((error) => {
  $('error').textContent = error.message;
});
