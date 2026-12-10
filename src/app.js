import Sortable from 'sortablejs';
import { discover } from './discover.js';
import { effectiveVariant, renderSpans } from './render.js';
import { generateSnippet } from './snippet.js';

const INITIAL_LEFT = ['is-root', 'user'];
const INITIAL_RIGHT = ['return', 'exec-time', 'node', 'python', 'php', 'rust', 'git', 'cwd'];
const fullName = (short) => `zpm-zsh/pr-${short}`;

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

const state = { left: [], right: [], extras: [], variants: {}, settings: {} };
const disabledExtras = new Set();
let manifests = new Map();
let width = 120;

function laneOrder(id) {
  return [...$(id).children].map((card) => card.dataset.plugin);
}

function readLanes() {
  state.left = laneOrder('lane-left');
  state.right = laneOrder('lane-right');
}

function spansFor(plugin) {
  const manifest = manifests.get(plugin);
  const picked = state.variants[plugin] ?? manifest.variants[0].id;
  const variant = effectiveVariant(manifest, picked, state.settings[plugin], width);
  return renderSpans(manifest, variant, state.settings[plugin]);
}

function lineFor(plugins, trailing = '') {
  const wrap = h('span');
  for (const plugin of plugins) {
    for (const span of spansFor(plugin)) {
      wrap.append(h('span', { class: span.classes.join(' '), text: span.text }));
    }
  }
  if (trailing) wrap.append(trailing);
  return wrap;
}

function visibleLength(line) {
  return [...line.textContent].length;
}

function renderPreview() {
  const terminal = $('terminal');
  terminal.style.setProperty('--cols', width);
  const left = lineFor(state.left, ' ');
  const right = lineFor(state.right);
  // zsh drops the right prompt when both prompts do not fit on one line.
  const fits = visibleLength(left) + visibleLength(right) <= width;
  terminal.replaceChildren(
    left,
    h('span', { class: 'cursor' }),
    h('span', { class: 'spacer' }),
    ...(fits ? [right] : []),
  );
}

function currentState() {
  return { ...state, extras: state.extras.filter((p) => !disabledExtras.has(p)) };
}

function renderSnippet() {
  const chosen = currentState();
  $('snippet').textContent = generateSnippet(chosen, manifests);
  const commands = [...new Set([...chosen.left, ...chosen.right, ...chosen.extras]
    .flatMap((plugin) => manifests.get(plugin).requires?.commands ?? []))];
  $('commands').replaceChildren(
    ...(commands.length
      ? ['Install these commands: ', ...commands.flatMap((c, i) => [i ? ', ' : '', h('code', { text: c })])]
      : []),
  );
}

function update() {
  renderPreview();
  renderSnippet();
}

function settingInput(plugin, name, spec) {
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
  return h('label', {},
    h('span', { class: 'setting-name', text: name }),
    input,
    h('span', { text: spec.description }),
  );
}

function card(plugin) {
  const manifest = manifests.get(plugin);
  const variantSelect = h('select', {
    onChange: (event) => {
      state.variants[plugin] = event.target.value;
      update();
    },
  }, ...manifest.variants.map((v) => h('option', { value: v.id, title: v.description, text: v.id })));
  const commands = manifest.requires?.commands ?? [];
  return h('div', { class: 'card', 'data-plugin': plugin },
    h('div', { class: 'card-head' }, h('strong', { text: manifest.name }), h('code', { text: plugin })),
    h('p', { text: manifest.description }),
    h('label', {}, h('span', { text: 'Preview variant' }), variantSelect),
    ...Object.entries(manifest.settings).map(([name, spec]) => settingInput(plugin, name, spec)),
    ...(commands.length
      ? [h('div', { class: 'requires' }, 'Requires: ', ...commands.flatMap((c, i) => [i ? ', ' : '', h('code', { text: c })]))]
      : []),
  );
}

function extraSwitch(plugin) {
  const manifest = manifests.get(plugin);
  const settings = h('div', { class: 'extra-settings' },
    ...Object.entries(manifest.settings).map(([name, spec]) => settingInput(plugin, name, spec)));
  const toggle = h('input', {
    type: 'checkbox',
    checked: '',
    onChange: (event) => {
      if (event.target.checked) disabledExtras.delete(plugin);
      else disabledExtras.add(plugin);
      settings.hidden = !event.target.checked;
      update();
    },
  });
  return h('div', { class: 'switch' },
    h('label', {}, toggle, ' ', h('strong', { text: manifest.name }), ' ',
      h('small', { text: `${manifest.target} - ${manifest.description}` })),
    settings,
  );
}

function build() {
  const segments = [...manifests.values()].filter((m) => m.target === 'segment').map((m) => m.plugin);
  const left = INITIAL_LEFT.map(fullName).filter((p) => segments.includes(p));
  const right = INITIAL_RIGHT.map(fullName).filter((p) => segments.includes(p));
  const disabled = segments.filter((p) => !left.includes(p) && !right.includes(p));
  $('lane-left').append(...left.map(card));
  $('lane-right').append(...right.map(card));
  $('lane-disabled').append(...disabled.map(card));

  state.extras = [...manifests.values()].filter((m) => m.target !== 'segment').map((m) => m.plugin);
  $('extras').append(...state.extras.map(extraSwitch));

  for (const id of ['lane-left', 'lane-right', 'lane-disabled']) {
    new Sortable($(id), {
      group: 'segments',
      animation: 150,
      handle: '.card-head',
      onSort: () => {
        readLanes();
        update();
      },
    });
  }
  readLanes();
}

async function main() {
  const source = new URLSearchParams(location.search).has('local') ? 'local' : 'github';
  const found = await discover(fetch.bind(globalThis), source);
  manifests = found.manifests;
  if (found.skipped.length) {
    $('skipped').textContent = 'Skipped: ' + found.skipped.map((s) => `${s.repo} (${s.reason})`).join('; ');
  }
  build();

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
  update();
}

main().catch((error) => {
  $('error').textContent = error.message;
});
