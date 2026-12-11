import Sortable from 'sortablejs';
import { discover } from './discover.js';
import flagRegistry from '../schema/flags.json' with { type: 'json' };
import {
  conditionFixLabel, defaultFlags, describeCondition, effectiveVariant, laneColumns, parseNumberSetting, previewedSettings,
  renderSpans, rightPromptFits, settingValue, zshDefault,
} from './render.js';
import { LANES, PROMPT_LANES, TRAILING_SPACE, canPlace, defaultLanes, generateSnippet } from './snippet.js';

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
const DEFAULT_COLS = 120;
let width = DEFAULT_COLS;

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
const LIVE_ROW = SESSION.find((row) => row.live);

// Outside a repository no line shows git, so a git override must not contradict the global choice.
function applicableOverrides(overrides) {
  if (!overrides) return undefined;
  const { git, ...rest } = overrides;
  return git !== undefined && state.flags.git !== 'none' ? { git, ...rest } : rest;
}

const flagsFor = (overrides) => ({ ...state.flags, ...applicableOverrides(overrides) });

function spansFor(plugin, overrides, cols = width) {
  const manifest = manifests.get(plugin);
  const variant = effectiveVariant(manifest, state.settings[plugin], cols, flagsFor(overrides));
  return renderSpans(manifest, variant, state.settings[plugin]);
}

const textLength = (spans) => spans.reduce((n, span) => n + [...span.text].length, 0);

// Columns a lane takes on its line as drawn: its pieces or zsh's own default when it is unset,
// the slot an editable line shows when the lane draws nothing, and the space the snippet adds after it.
function laneWidth(lane, overrides, cols = width, editable = false) {
  const plugins = state.lanes[lane];
  const text = plugins.length
    ? plugins.reduce((sum, plugin) => sum + textLength(spansFor(plugin, overrides, cols)), 0)
    : textLength(zshDefault(lane, flagsFor(overrides)) ?? []);
  return laneColumns(text, { slot: editable, trailing: plugins.length > 0 && TRAILING_SPACE.has(lane) });
}

function rightFits(row, cols = width) {
  return rightPromptFits(laneWidth(row.left, row.overrides, cols, row.editable), [...(row.command ?? '')].length,
    laneWidth(row.right, row.overrides, cols, row.editable), cols);
}

// The narrowest terminal that shows the row's right prompt, or null when even the widest one does not.
function rightNeeds(row) {
  for (let cols = width + 1; cols <= MAX_COLS; cols++) if (rightFits(row, cols)) return cols;
  return null;
}

function spanNodes(spans) {
  return spans.map((span) => h('span', { class: span.classes.join(' '), text: span.text }));
}

// A terminal gives every character one column: symbols (often wider in the font) get a 1ch cell each.
function cellNodes(text) {
  const nodes = [];
  let run = '';
  for (const ch of text) {
    if (ch.charCodeAt(0) < 0x80) {
      run += ch;
      continue;
    }
    if (run) nodes.push(run);
    run = '';
    nodes.push(h('span', { class: 'cell', text: ch }));
  }
  if (run) nodes.push(run);
  return nodes;
}

function terminalSpanNodes(spans) {
  return spans.map((span) => h('span', { class: span.classes.join(' ') }, ...cellNodes(span.text)));
}

function activateOnKey(event, action) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    action();
  }
}

// Controls that a re-render rebuilds carry data-key, so focus can go back to the same control.
let restoringFocus = false;
function focusFirst(keys) {
  for (const key of keys) {
    if (!key) continue;
    const el = document.querySelector('[data-key="' + CSS.escape(key) + '"]');
    if (el) {
      restoringFocus = true;
      el.focus();
      restoringFocus = false;
      return;
    }
  }
}

// The terminal shows exactly what zsh would, so a piece that renders nothing leaves no trace and is no tab stop.
function makeChip(plugin, overrides, key) {
  const manifest = manifests.get(plugin);
  const spans = spansFor(plugin, overrides);
  const shows = spans.some((span) => span.text !== '');
  return h('span', {
    class: 'chip',
    'data-plugin': plugin,
    'data-key': key,
    title: manifest.name,
    tabindex: shows ? '0' : '-1',
    role: 'button',
    ...(shows ? {} : { 'aria-hidden': 'true' }),
    onClick: () => toggleInspector(plugin, key),
    onKeydown: (event) => activateOnKey(event, () => toggleInspector(plugin, key)),
  }, ...terminalSpanNodes(spans));
}

// Every prompt in the session accepts drops for its lane; "editable" ones also show a slot when the lane shows nothing.
// An unset special prompt shows what zsh prints by default, dimmed.
function makePart(lane, overrides, editable, rowIndex, extraClass = '') {
  const chips = state.lanes[lane].map((plugin) => makeChip(plugin, overrides, 'chip:' + rowIndex + ':' + lane + ':' + plugin));
  const fallback = state.lanes[lane].length ? null : zshDefault(lane, flagsFor(overrides));
  const vacant = !fallback && chips.every((chip) => chip.textContent === '');
  const classes = ['part', 'droppable', editable && 'editable', vacant && 'vacant', extraClass].filter(Boolean);
  return h('span', { class: classes.join(' '), 'data-lane': lane },
    ...chips,
    ...(fallback ? [h('span', { class: 'zsh-default', title: 'zsh default' }, ...terminalSpanNodes(fallback))] : []));
}

function makeRow(row, index) {
  if (row.output !== undefined) {
    return h('div', { class: 'row out' }, h('span', { text: row.output }),
      ...(row.eolMark ? [makePart('PROMPT_EOL_MARK', undefined, true, index)] : []));
  }
  const nodes = [makePart(row.left, row.overrides, row.editable, index)];
  if (state.lanes[row.left].length && TRAILING_SPACE.has(row.left)) nodes.push(h('span', { text: ' ' }));
  nodes.push(h('span', { class: 'cmd', text: row.command ?? '' }));
  if (row.live) nodes.push(h('span', { class: 'cursor' }));
  if (!row.right) return h('div', { class: 'row' }, ...nodes);
  // zsh does not draw a right prompt that does not fit; the editable line keeps a thin slot to drop onto.
  if (!rightFits(row)) {
    return h('div', { class: 'row right-hidden', title: 'zsh hides the right prompt at this width' }, ...nodes,
      ...(row.editable ? [makePart(row.right, row.overrides, true, index, 'rprompt collapsed')] : []));
  }
  return h('div', { class: 'row split' }, ...nodes, h('span', { class: 'spacer' }),
    makePart(row.right, row.overrides, row.editable, index, 'rprompt'));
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

function dropPoint(event) {
  const pointer = event.originalEvent?.changedTouches?.[0] ?? event.originalEvent;
  return pointer ? document.elementFromPoint(pointer.clientX, pointer.clientY) : null;
}

// A refused drop, or one outside any lane, puts the piece back; only the Pieces column takes it out of the prompt.
function setupSortables() {
  for (const sortable of sortables) sortable.destroy();
  sortables = [];
  for (const part of $('terminal').querySelectorAll('.part.droppable')) {
    sortables.push(new Sortable(part, {
      group: laneGroup(),
      draggable: '.chip',
      animation: animation(),
      revertOnSpill: true,
      onStart: () => document.body.classList.add('removing'),
      onMove: markDropTarget,
      onEnd: endDrag,
      onSpill: (event) => {
        if (!dropPoint(event)?.closest('.pieces-column')) return;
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

const ANYWHERE = { title: 'Anywhere', lanes: PROMPT_LANES, pick: (m) => m.target === 'segment' && !m.side };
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
function locate(lanes, pulse = false) {
  locatedLanes = lanes;
  applyLocate(pulse);
  if (pulse) {
    $('terminal').scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reducedMotion.matches ? 'auto' : 'smooth' });
  }
}

function pieceRow(manifest) {
  const { plugin } = manifest;
  // The palette shows what the piece looks like when it has something to show, whatever the current situation.
  const shown = manifest.variants.find((variant) => variant.sample.length);
  // A swatch has no neighbour to keep apart from, so it drops the segment's leading space.
  const spans = (shown ? renderSpans(manifest, shown, state.settings[plugin]) : [])
    .filter((span, i) => !(i === 0 && manifest.target === 'segment' && span.text === ' '));
  const lanes = usedIn(plugin);
  const alt = manifests.get(manifest.alternativeTo);
  const key = 'piece:' + plugin;
  const sample = spans.length
    ? h('span', { class: 'swatch-text' }, ...spanNodes(spans))
    : h('span', { class: 'swatch-text swatch-empty', text: plugin.split('/').pop() });
  return h('li', {
    class: 'piece',
    'data-plugin': plugin,
    'data-key': key,
    tabindex: '0',
    role: 'button',
    'aria-label': manifest.name + (lanes.length ? ', used in ' + lanes.join(', ') : ''),
    onClick: () => toggleInspector(plugin, key),
    onKeydown: (event) => activateOnKey(event, () => toggleInspector(plugin, key)),
  },
  h('span', { class: 'swatch' }, sample),
  h('span', { class: 'piece-label' },
    h('span', { class: 'piece-name', text: manifest.name }),
    ...(alt ? [h('span', { class: 'piece-alt', text: 'Alternative to ' + alt.name })] : []),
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
        'data-key': 'group:' + area.title,
        title: 'Show where these pieces go in the terminal',
        text: area.title,
        onMouseenter: () => locate(area.lanes),
        onMouseleave: () => locate([]),
        onFocus: () => locate(area.lanes),
        onBlur: () => locate([]),
        onClick: () => pin(area.lanes),
      })),
    h('ul', { class: 'piece-list', role: 'group', 'aria-label': area.title }, ...rows));
}

function renderPieces() {
  const sides = SIDES.map((area) => pieceGroup(area)).filter(Boolean);
  $('pieces').replaceChildren(...[
    pieceGroup(ANYWHERE),
    sides.length ? h('div', { class: 'sides' }, ...sides) : null,
    ...SPECIAL.map((area) => pieceGroup(area)),
  ].filter(Boolean));
}

// Why a piece in the prompt shows nothing (or less) on the last line, and a one-click way to change that.
function withConditions(flags, when) {
  const next = { ...flags };
  for (const [name, value] of Object.entries(when)) {
    next[name] = flagRegistry[name].type === 'set' ? [...new Set([...flags[name], value])] : value;
  }
  return next;
}

function pieceStatus(plugin) {
  const manifest = manifests.get(plugin);
  const settings = state.settings[plugin];
  const visible = (variant) => renderSpans(manifest, variant, settings).some((span) => span.text !== '');
  // Widening helps only when a wide terminal would show the piece in this situation.
  if (visible(effectiveVariant(manifest, settings, Infinity, state.flags))) {
    for (const rule of manifest.width ?? []) {
      const need = settingValue(manifest, settings, rule.below);
      if (need > width) {
        return {
          reason: (rule.variant === 'hidden' ? 'hidden' : 'shortened') + ' below ' + need + ' columns (' + rule.below + ')',
          fixLabel: need <= MAX_COLS ? 'Widen to ' + need : null,
          fix: () => setWidth(need),
        };
      }
    }
    return null;
  }
  const widthTargets = new Set((manifest.width ?? []).map((rule) => rule.variant));
  const candidates = manifest.variants.filter((v) =>
    !widthTargets.has(v.id) && Object.keys(v.when ?? {}).length && visible(v));
  // Offer a situation only when switching to it really makes this variant win.
  const shown = candidates.find((v) =>
    effectiveVariant(manifest, settings, Infinity, withConditions(state.flags, v.when)) === v);
  if (!shown) return { reason: 'shows nothing in this situation', fixLabel: null };
  return {
    reason: 'shown only when ' + Object.entries(shown.when).map(([n, v]) => describeCondition(n, v)).join(' and '),
    fixLabel: conditionFixLabel(shown.when),
    fix: () => {
      state.flags = withConditions(state.flags, shown.when);
      update();
    },
  };
}

function rightStatus() {
  // An empty right prompt is not missing anything, even when its drop slot does not fit.
  if (rightFits(LIVE_ROW) || !laneWidth(LIVE_ROW.right, LIVE_ROW.overrides)) return null;
  const need = rightNeeds(LIVE_ROW);
  return {
    reason: 'Right prompt hidden at ' + width + ' columns' + (need ? ' (needs ' + need + ')' : ''),
    fixLabel: need ? 'Widen to ' + need : null,
    fix: () => setWidth(need),
  };
}

// fallback(): keys to focus when the fix removes its own button.
function statusLine(key, name, status, fallback) {
  return [
    ...(name ? [h('strong', { text: name }), h('span', { text: ' ' })] : []),
    h('span', { text: status.reason }),
    ...(status.fixLabel ? [h('span', { text: ' ' }), h('button', {
      type: 'button',
      class: 'link-button',
      'data-key': key,
      text: status.fixLabel,
      onClick: () => {
        const next = fallback();
        status.fix();
        focusFirst([key, ...next]);
      },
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
  const right = rightStatus();
  // After a fix, focus moves to the next fix in the list, then the previous one, then the width handle.
  const neighbours = (key) => () => {
    const keys = [...el.querySelectorAll('[data-key]')].map((button) => button.dataset.key);
    const i = keys.indexOf(key);
    return [...keys.slice(i + 1), ...keys.slice(0, i).reverse(), 'resize'];
  };
  const items = [
    ...(right ? [statusLine('fix:right', '', right, neighbours('fix:right'))] : []),
    ...used.map((plugin) => [plugin, pieceStatus(plugin)]).filter(([, s]) => s)
      .map(([plugin, s]) => statusLine('fix:' + plugin, manifests.get(plugin).name, s, neighbours('fix:' + plugin))),
  ];
  const next = items.length ? [
    h('p', { text: 'Not fully shown:' }),
    h('ul', {}, ...items.map((line) => h('li', {}, ...line))),
  ] : [];
  // A live region: rewrite it only when its text changes, so screen readers announce real changes.
  const text = next.map((node) => node.textContent).join('\n');
  if (text === el.dataset.text) return;
  el.dataset.text = text;
  el.hidden = !items.length;
  el.replaceChildren(...next);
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

// The one render path: every state change ends here. Focus goes to the first of `focus` that exists,
// or back to the control that had it.
function update(focus = []) {
  const active = document.activeElement;
  const kept = active?.dataset?.key;
  renderTerminal();
  renderPieces();
  setupSortables();
  renderSnippet();
  renderSituation();
  renderInspector();
  markSelected();
  if (focus.length || document.activeElement !== active) focusFirst([...focus, kept]);
}

function clampCols(cols) {
  return Math.min(MAX_COLS, Math.max(MIN_COLS, Math.round(cols)));
}

// Until the user picks a width or a text size, the terminal follows the space the page gives it.
let autoFit = true;
// While zooming, the window keeps the pixel width it had when zooming started.
let windowPixels = null;

function applyWidth(cols) {
  const next = clampCols(cols);
  if (next === width) return false;
  width = next;
  update();
  return true;
}

function setWidth(cols) {
  autoFit = false;
  windowPixels = null;
  applyWidth(cols);
}

const FONT_SIZES = [0.6875, 0.75, 0.8125, 0.875, 0.9375, 1, 1.125];
let fontIndex = 3;
// Like a terminal zoom: the window keeps its size in pixels, so smaller text means more columns.
function setFont(index) {
  if (index < 0 || index >= FONT_SIZES.length) return;
  autoFit = false;
  windowPixels ??= width * charWidth();
  fontIndex = index;
  $('terminal').style.fontSize = FONT_SIZES[index] + 'rem';
  $('font-smaller').disabled = index === 0;
  $('font-larger').disabled = index === FONT_SIZES.length - 1;
  if (!applyWidth(windowPixels / charWidth())) update();
  if (document.activeElement === document.body || document.activeElement?.disabled) {
    (index === 0 ? $('font-larger') : $('font-smaller')).focus();
  }
}

function charWidth() {
  const probe = h('span', { class: 'probe', text: '0'.repeat(10) });
  $('terminal').append(probe);
  const w = probe.getBoundingClientRect().width / 10;
  probe.remove();
  return w;
}

// The default width is a preference, not a requirement: go narrower when the stage cannot show it whole.
function fitWidth() {
  const stage = document.querySelector('.stage-scroll');
  const ch = charWidth();
  const frame = $('window').getBoundingClientRect().width - width * ch;
  applyWidth(Math.min(DEFAULT_COLS, Math.floor((stage.clientWidth - frame) / ch) - 2));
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
    autoFit = false;
    windowPixels = null;
    // While dragging only the terminal and its status follow; everything else catches up on release.
    const move = (e) => {
      const next = clampCols(startCols + (e.clientX - startX) / ch);
      if (next === width) return;
      width = next;
      renderTerminal();
      markSelected();
    };
    const stop = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
      document.body.classList.remove('resizing');
      update();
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
  window.addEventListener('resize', () => {
    if (autoFit) fitWidth();
  });
}

const numberError = (input) => input.validity.badInput || (input.value !== '' && parseNumberSetting(input.value) === null);

// An empty input means the default; a string setting can be set to '' with its "Use empty value" box.
// The input element survives re-renders, so typing (and a half-typed number) is never lost.
// A number that is not valid is not applied: the setting goes back to what it was when the field got focus.
function settingField(plugin, name, spec, previewed) {
  const id = 'setting-' + name;
  const owner = plugin + ' ' + name;
  const stored = state.settings[plugin]?.[name];
  const empty = spec.type === 'string' && stored === '';
  const old = document.getElementById(id);
  let committed = stored;
  const input = old?.dataset.owner === owner ? old : h('input', {
    id,
    type: spec.type === 'number' ? 'number' : 'text',
    placeholder: String(spec.default),
    'data-key': 'setting:' + name,
    'data-owner': owner,
    'aria-describedby': id + '-description ' + id + '-error',
    ...(spec.type === 'number' ? { min: '0', max: '1000', step: '1', inputmode: 'numeric' } : {}),
    // An edit starts when the user comes to the field, not when a re-render gives focus back.
    onFocus: () => { if (!restoringFocus) committed = state.settings[plugin]?.[name]; },
    // Numbers apply when the edit is finished (Enter or leaving the field), so a half-typed 2.5 never reaches the snippet as 2.
    onInput: () => {
      if (spec.type === 'number') update(); else applyInput();
    },
    onChange: () => {
      if (spec.type === 'number') applyInput();
    },
  });
  function applyInput() {
      const settings = (state.settings[plugin] ??= {});
      if (input.value === '' && !input.validity.badInput) delete settings[name];
      else if (spec.type === 'string') settings[name] = input.value;
      else if (!numberError(input)) settings[name] = parseNumberSetting(input.value);
      else if (committed === undefined) delete settings[name];
      else settings[name] = committed;
      update();
  }
  if (input !== old && stored !== undefined && stored !== '') input.value = String(stored);
  input.disabled = empty;
  const invalid = spec.type === 'number' && numberError(input);
  input.setAttribute('aria-invalid', String(invalid));
  return h('div', { class: 'field' },
    h('label', { for: id, class: 'setting-name', text: name }),
    h('p', { id: id + '-description', class: 'meta', text: spec.description }),
    input,
    h('p', { id: id + '-error', class: 'field-error', text: invalid ? 'Enter a whole number from 0 to 1000. This value is not used.' : '' }),
    ...(spec.type === 'string' ? [h('label', { class: 'check-row' },
      h('input', {
        type: 'checkbox',
        'data-key': 'empty:' + name,
        ...(empty ? { checked: '' } : {}),
        onChange: (event) => {
          const settings = (state.settings[plugin] ??= {});
          if (event.target.checked) settings[name] = '';
          else if (input.value !== '') settings[name] = input.value;
          else delete settings[name];
          update();
        },
      }),
      h('span', { text: 'Use empty value' }))] : []),
    ...(previewed ? [] : [h('p', { class: 'meta note', text: 'Affects the real prompt; the preview uses sample text.' })]),
  );
}

let selected = null;
let opener = null;

function markSelected() {
  for (const el of document.querySelectorAll('[data-plugin]')) {
    el.classList.toggle('selected', el.dataset.plugin === selected);
  }
}

function closeInspector() {
  if (!selected) return;
  const plugin = selected;
  const back = opener;
  selected = null;
  opener = null;
  update([back, 'piece:' + plugin]);
}

function toggleInspector(plugin, key) {
  if (selected === plugin) return closeInspector();
  selected = plugin;
  opener = key;
  update(['inspector-heading']);
  revealOpener();
}

// Below 1100px the panel is a bottom sheet: the page gets room under it, and the piece being edited
// is scrolled above it.
const narrow = matchMedia('(max-width: 1099px)');
function sheetHeight() {
  return narrow.matches && selected ? $('inspector').closest('.side-column').getBoundingClientRect().height : 0;
}
function syncSheet() {
  document.body.style.setProperty('--sheet-height', sheetHeight() + 'px');
}
function revealOpener() {
  syncSheet();
  const el = opener && document.querySelector('[data-key="' + CSS.escape(opener) + '"]');
  if (!el || !narrow.matches) return;
  const rect = el.getBoundingClientRect();
  const bottom = innerHeight - sheetHeight() - 8;
  if (rect.bottom > bottom) window.scrollBy({ top: rect.bottom - bottom });
  else if (rect.top < 0) window.scrollBy({ top: rect.top - 8 });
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

function setLane(lane, plugins, focus) {
  state.lanes[lane] = plugins;
  update(focus);
}

// Keyboard and pointer alike: remove, reorder and add without dragging.
function laneControls(plugin, lane) {
  const plugins = state.lanes[lane];
  const i = plugins.indexOf(plugin);
  const move = (dir, key) => {
    const j = i + dir;
    if (j < 0 || j >= plugins.length) return;
    const next = [...plugins];
    [next[i], next[j]] = [next[j], next[i]];
    setLane(lane, next, [key]);
  };
  const mover = (dir, text, label) => {
    const key = (dir < 0 ? 'left:' : 'right:') + lane;
    const edge = dir < 0 ? i === 0 : i === plugins.length - 1;
    return h('button', {
      type: 'button', class: 'pill', 'data-key': key, text, 'aria-label': label + ' in ' + lane,
      title: label + ' in ' + lane, 'aria-disabled': String(edge), onClick: () => move(dir, key),
    });
  };
  return h('div', { class: 'lane-row' },
    h('button', {
      type: 'button',
      class: 'pill removable',
      'data-key': 'remove:' + lane,
      'aria-label': 'Remove from ' + lane,
      title: 'Remove from ' + lane,
      onClick: () => setLane(lane, plugins.filter((p) => p !== plugin), ['add:' + lane]),
    }, h('span', { class: 'mono', text: lane }), h('span', { class: 'x', 'aria-hidden': 'true', text: '×' })),
    ...(plugins.length > 1 ? [mover(-1, '←', 'Move left'), mover(1, '→', 'Move right'),
      // The order in the lane, also for pieces that show nothing right now.
      h('ol', { class: 'lane-order', 'aria-label': lane + ' order' }, ...plugins.map((p) => h('li', {
        class: p === plugin ? 'current' : '',
        ...(p === plugin ? { 'aria-current': 'true' } : {}),
        text: manifests.get(p).name,
      })))] : []));
}

function renderInspector() {
  const inspector = $('inspector');
  document.body.classList.toggle('inspecting', Boolean(selected));
  if (!selected) {
    inspector.hidden = true;
    inspector.replaceChildren();
    $('situation').hidden = false;
    return;
  }
  const plugin = selected;
  const manifest = manifests.get(plugin);
  const reacts = [...flagsOf(manifest)];
  const commands = manifest.requires?.commands ?? [];
  const lanes = usedIn(plugin);
  const addable = LANES.filter((lane) => canPlace(manifest, lane) && !state.lanes[lane].includes(plugin));
  const settings = Object.entries(manifest.settings);
  const previewed = previewedSettings(manifest);
  const status = lanes.length ? pieceStatus(plugin) : null;
  const alt = manifests.get(manifest.alternativeTo);
  const alternatives = [...manifests.values()].filter((m) => m.alternativeTo === plugin);
  const related = [...(alt ? [alt] : []), ...alternatives];
  const both = lanes.flatMap((lane) => related
    .filter((other) => state.lanes[lane].includes(other.plugin))
    .map((other) => ({ lane, other })));
  inspector.replaceChildren(
    h('button', { type: 'button', class: 'back', 'data-key': 'inspector-back', onClick: closeInspector },
      h('span', { class: 'wide-only', text: 'Situation' }), h('span', { class: 'narrow-only', text: 'Close' })),
    h('h2', { id: 'inspector-heading', 'data-key': 'inspector-heading', tabindex: '-1', text: manifest.name }),
    h('p', { class: 'meta mono', text: plugin }),
    h('p', { text: manifest.description }),
    ...(alt ? [h('p', { class: 'meta' },
      h('button', {
        type: 'button',
        class: 'link-button',
        'data-key': 'inspector-alt',
        onClick: () => { selected = alt.plugin; opener = 'inspector-alt'; update(['inspector-heading']); },
      }, 'Alternative to ' + alt.name))] : []),
    ...alternatives.map((other) => h('p', { class: 'meta' },
      h('button', {
        type: 'button',
        class: 'link-button',
        'data-key': 'inspector-alt:' + other.plugin,
        onClick: () => { selected = other.plugin; opener = 'inspector-alt:' + other.plugin; update(['inspector-heading']); },
      }, 'Alternative: ' + other.name))),
    ...both.map(({ lane, other }) => h('p', {
      class: 'meta',
      text: plugin + ' and ' + other.plugin + ' are both in ' + lane + '; usually you want one of them.',
    })),
    ...(status ? [h('p', { class: 'meta piece-now' }, h('span', { text: 'Now ' }),
      ...statusLine('now:' + plugin, '', status, () => ['inspector-heading']))] : []),
    h('section', { class: 'group' },
      h('h3', { text: 'Used in' }),
      lanes.length
        ? h('div', { class: 'lane-rows' }, ...lanes.map((lane) => laneControls(plugin, lane)))
        : h('p', { class: 'meta', text: 'Not in the prompt yet.' }),
      ...(addable.length ? [h('div', { class: 'pills' }, ...addable.map((lane) => h('button', {
        type: 'button',
        class: 'pill',
        'data-key': 'add:' + lane,
        onClick: () => setLane(lane, [...state.lanes[lane], plugin], ['remove:' + lane]),
      }, h('span', { text: 'Add to ' }), h('span', { class: 'mono', text: lane }))))] : [])),
    ...(reacts.length
      ? [h('section', { class: 'group' }, h('h3', { text: 'Shown when' }),
        h('p', { class: 'meta', text: 'Situation switches this piece reacts to. They change the whole preview.' }),
        ...reacts.map(([name, values]) => flagControl(name, { only: values, idPrefix: 'inspector-flag-' })))]
      : []),
    ...(settings.length
      ? [h('section', { class: 'group' }, h('h3', { text: 'Settings' }),
        ...settings.map(([name, spec]) => settingField(plugin, name, spec, previewed.has(name))))]
      : []),
    ...(commands.length
      ? [h('section', { class: 'group' }, h('h3', { text: 'Needs' }), h('p', {}, ...commandList(commands)))]
      : []),
  );
  inspector.setAttribute('aria-labelledby', 'inspector-heading');
  $('situation').hidden = true;
  inspector.hidden = false;
}

const SITUATION = [
  { title: 'Last command', flags: ['exit', 'duration'] },
  { title: 'Where you are', flags: ['git', 'stash', 'dir'] },
  { title: 'Session', flags: ['root', 'ssh', 'nested', 'jobs', 'keymap', 'battery'] },
  { title: 'Project files', flags: ['projects'] },
  { title: 'Active environments', flags: ['envs'] },
];
const SEGMENTED = new Set(['exit', 'duration', 'keymap']);
const VALUE_LABELS = { ok: 'OK' };
const valueLabel = (v) => VALUE_LABELS[v] ?? v.charAt(0).toUpperCase() + v.slice(1);

function setFlag(name, value) {
  state.flags[name] = value;
  update();
}

// only: for set flags, the values to offer (the inspector shows just the ones a piece reacts to).
// bare: a set flag whose group heading already names it.
function flagControl(name, { only, idPrefix = 'flag-', bare = false } = {}) {
  const spec = flagRegistry[name];
  const { label } = spec;
  const id = idPrefix + name;
  if (spec.type === 'bool') {
    return h('label', { class: 'switch-row' },
      h('span', { text: label }),
      h('input', { id, 'data-key': id, type: 'checkbox', role: 'switch', class: 'switch', ...(state.flags[name] ? { checked: '' } : {}),
        onChange: (event) => setFlag(name, event.target.checked) }));
  }
  if (spec.type === 'enum' && SEGMENTED.has(name)) {
    return h('div', { class: 'field' },
      h('span', { class: 'field-label', id: id + '-label', text: label }),
      h('div', { class: 'segmented', role: 'radiogroup', 'aria-labelledby': id + '-label' },
        ...spec.values.map((v) => h('label', {},
          h('input', { type: 'radio', name: id, value: v, 'data-key': id + ':' + v, ...(state.flags[name] === v ? { checked: '' } : {}),
            onChange: () => setFlag(name, v) }),
          h('span', { text: valueLabel(v) })))));
  }
  if (spec.type === 'enum') {
    return h('div', { class: 'field' },
      h('label', { for: id, class: 'field-label', text: label }),
      h('select', { id, 'data-key': id, onChange: (event) => setFlag(name, event.target.value) },
        ...spec.values.map((v) => h('option', { value: v, text: valueLabel(v), ...(state.flags[name] === v ? { selected: '' } : {}) }))));
  }
  const pills = h('div', { class: 'pills', id, role: 'group', 'aria-label': label },
    ...spec.values.filter((v) => !only || only.includes(v)).map((v) => h('button', {
      type: 'button',
      class: 'pill toggle',
      'data-value': v,
      'data-key': id + ':' + v,
      'aria-pressed': String(state.flags[name].includes(v)),
      text: v,
      onClick: () => setFlag(name, state.flags[name].includes(v)
        ? state.flags[name].filter((x) => x !== v)
        : [...state.flags[name], v]),
    })));
  return bare ? pills : h('div', { class: 'field' }, h('span', { class: 'field-label', text: label }), pills);
}

function renderSituation() {
  const listed = new Set(SITUATION.flatMap((g) => g.flags));
  const other = Object.keys(flagRegistry).filter((n) => !listed.has(n));
  const groups = other.length ? [...SITUATION, { title: 'Other', flags: other }] : SITUATION;
  $('situation-flags').replaceChildren(...groups.map((group) => h('section', { class: 'group' },
    h('h3', { text: group.title }),
    ...group.flags.filter((n) => n in flagRegistry)
      .map((n) => flagControl(n, { bare: group.flags.length === 1 && flagRegistry[n].type === 'set' })))));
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
  setupResize();
  $('resize').dataset.key = 'resize';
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
  // Escape closes the piece panel first; with no panel open it clears a pinned group.
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (selected) {
      event.preventDefault();
      closeInspector();
    } else if (pinnedLanes.length) {
      pinnedLanes = [];
      locate([]);
    }
  });
  new ResizeObserver(syncSheet).observe(document.querySelector('.side-column'));
  narrow.addEventListener('change', syncSheet);
  update();
  // Measure with the real font: Recursive loads with display=swap.
  await document.fonts.ready;
  fitWidth();
}

main().catch((error) => {
  $('error').textContent = error.message;
});
