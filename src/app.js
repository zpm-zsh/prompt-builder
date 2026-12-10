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

function partOrder(id) {
  return [...$(id).children].map((chip) => chip.dataset.plugin);
}

function readParts() {
  state.left = partOrder('part-left');
  state.right = partOrder('part-right');
}

function spansFor(plugin) {
  const manifest = manifests.get(plugin);
  const picked = state.variants[plugin] ?? manifest.variants[0].id;
  const variant = effectiveVariant(manifest, picked, state.settings[plugin], width);
  return renderSpans(manifest, variant, state.settings[plugin]);
}

function textLength(plugins) {
  return plugins.reduce((sum, plugin) =>
    sum + spansFor(plugin).reduce((n, span) => n + [...span.text].length, 0), 0);
}

function fillChip(chip) {
  const plugin = chip.dataset.plugin;
  const spans = spansFor(plugin);
  if (spans.length) {
    chip.classList.remove('empty');
    chip.replaceChildren(...spans.map((span) => h('span', { class: span.classes.join(' '), text: span.text })));
  } else {
    chip.classList.add('empty');
    chip.replaceChildren(h('span', { text: manifests.get(plugin).name }));
  }
}

function makeChip(plugin) {
  return h('span', {
    class: 'chip',
    'data-plugin': plugin,
    title: manifests.get(plugin).name,
    onClick: () => togglePanel(plugin),
  });
}

function renderPreview() {
  const terminal = $('terminal');
  terminal.style.setProperty('--cols', width);
  // zsh drops the right prompt when both prompts do not fit on one line.
  const fits = textLength(state.left) + 1 + textLength(state.right) <= width;
  terminal.classList.toggle('right-hidden', !fits);
  $('part-right').title = fits ? '' : 'zsh hides the right prompt at this width';
  for (const chip of terminal.querySelectorAll('.chip')) fillChip(chip);
  for (const chip of $('tray').querySelectorAll('.chip')) {
    chip.classList.add('empty');
    chip.replaceChildren(h('span', { text: manifests.get(chip.dataset.plugin).name }));
  }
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

function togglePanel(plugin) {
  if (selected === plugin) return closePanel();
  selected = plugin;
  const manifest = manifests.get(plugin);
  const commands = manifest.requires?.commands ?? [];
  const variantPicker = manifest.target === 'segment'
    ? [h('label', {}, h('span', { text: 'Preview variant' }),
      h('select', {
        onChange: (event) => {
          state.variants[plugin] = event.target.value;
          update();
        },
      }, ...manifest.variants.map((v) => h('option', {
        value: v.id,
        title: v.description,
        text: v.id,
        ...((state.variants[plugin] ?? manifest.variants[0].id) === v.id ? { selected: '' } : {}),
      }))))]
    : [];
  $('panel').replaceChildren(
    h('div', { class: 'card-head' }, h('strong', { text: manifest.name }), h('code', { text: plugin })),
    h('p', { text: manifest.description }),
    ...variantPicker,
    ...Object.entries(manifest.settings).map(([name, spec]) => settingInput(plugin, name, spec)),
    ...(commands.length
      ? [h('div', { class: 'requires' }, 'Requires: ', ...commands.flatMap((c, i) => [i ? ', ' : '', h('code', { text: c })]))]
      : []),
  );
  $('panel').hidden = false;
  markSelected();
}

function extraSwitch(plugin) {
  const manifest = manifests.get(plugin);
  const toggle = h('input', {
    type: 'checkbox',
    checked: '',
    title: 'Enable',
    onChange: (event) => {
      if (event.target.checked) disabledExtras.delete(plugin);
      else disabledExtras.add(plugin);
      update();
    },
  });
  return h('span', { class: 'extra-chip', 'data-plugin': plugin },
    toggle,
    h('button', { type: 'button', class: 'name', title: manifest.description, text: manifest.name,
      onClick: () => togglePanel(plugin) }),
  );
}

function build() {
  const segments = [...manifests.values()].filter((m) => m.target === 'segment').map((m) => m.plugin);
  const left = INITIAL_LEFT.map(fullName).filter((p) => segments.includes(p));
  const right = INITIAL_RIGHT.map(fullName).filter((p) => segments.includes(p));
  const disabled = segments.filter((p) => !left.includes(p) && !right.includes(p));
  $('part-left').append(...left.map(makeChip));
  $('part-right').append(...right.map(makeChip));
  $('tray').append(...disabled.map(makeChip));

  state.extras = [...manifests.values()].filter((m) => m.target !== 'segment').map((m) => m.plugin);
  $('extras').append(...state.extras.map(extraSwitch));

  for (const id of ['part-left', 'part-right', 'tray']) {
    new Sortable($(id), {
      group: 'segments',
      animation: 150,
      onSort: () => {
        readParts();
        update();
      },
    });
  }
  readParts();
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
  document.addEventListener('click', (event) => {
    if (selected && !event.target.closest('#panel, .chip, .extra-chip')) closePanel();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closePanel();
  });
  update();
}

main().catch((error) => {
  $('error').textContent = error.message;
});
