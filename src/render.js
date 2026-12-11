import flagRegistry from '../schema/flags.json' with { type: 'json' };

const PLACEHOLDER = /\{([A-Za-z0-9_]+)\}/g;

export function settingValue(manifest, settings, name) {
  return settings && name in settings ? settings[name] : manifest.settings[name].default;
}

export function defaultFlags() {
  return Object.fromEntries(Object.entries(flagRegistry).map(([name, flag]) =>
    [name, Array.isArray(flag.default) ? [...flag.default] : flag.default]));
}

function whenMatches(when, flags) {
  return Object.entries(when ?? {}).every(([name, value]) => {
    const current = flags[name];
    return Array.isArray(current) ? current.includes(value) : current === value;
  });
}

export function effectiveVariant(manifest, settings, width, flags) {
  const byId = (id) => manifest.variants.find((v) => v.id === id);
  const widthTargets = new Set((manifest.width ?? []).map((rule) => rule.variant));
  for (const rule of manifest.width ?? []) {
    if (settingValue(manifest, settings, rule.below) > width) return byId(rule.variant);
  }
  return manifest.variants.find((v) => !widthTargets.has(v.id) && whenMatches(v.when, flags)) ?? null;
}

export function renderSpans(manifest, variant, settings) {
  if (!variant) return [];
  const spans = variant.sample.map((span) => ({
    text: span.text.replace(PLACEHOLDER, (whole, name) =>
      name in manifest.settings ? String(settingValue(manifest, settings, name)) : whole),
    classes: (span.style ?? []).map((s) => `c-${s}`),
  }));
  if (manifest.target === 'segment' && spans.some((span) => span.text !== '')) {
    spans.unshift({ text: ' ', classes: [] });
  }
  return spans;
}

// Settings that change the preview: used by a sample or by a width rule. Others only affect the real prompt.
export function previewedSettings(manifest) {
  const names = new Set((manifest.width ?? []).map((rule) => rule.below));
  for (const variant of manifest.variants) {
    for (const span of variant.sample) {
      for (const [, name] of span.text.matchAll(PLACEHOLDER)) names.add(name);
    }
  }
  return names;
}

// What zsh itself shows for a special prompt left unset, in this session's situation.
export function zshDefault(lane, flags) {
  switch (lane) {
    case 'PROMPT2': return [{ text: 'for> ', classes: [] }];
    case 'SPROMPT': return [{ text: "zsh: correct 'gti' to 'git' [nyae]? ", classes: [] }];
    case 'PROMPT_EOL_MARK': return [{ text: flags.root ? '#' : '%', classes: ['c-bold', 'c-reverse'] }];
    case 'ZCALCPROMPT': return [{ text: '1> ', classes: [] }];
    default: return null;
  }
}

// zsh shows the right prompt only when the line, the right prompt and ZLE_RPROMPT_INDENT (1) leave a column free.
export function rightPromptNeeds(left, command, right) {
  return left + command + right + 2;
}

export function rightPromptFits(left, command, right, cols) {
  return right === 0 || rightPromptNeeds(left, command, right) <= cols;
}

export function describeCondition(name, value) {
  const spec = flagRegistry[name];
  if (spec.type === 'bool') return value ? spec.on : spec.off;
  if (spec.type === 'set') return spec.label + ' include ' + value;
  return spec.label + ' = ' + value;
}

// The button that switches the situation to these conditions.
export function conditionFixLabel(when) {
  const kinds = Object.entries(when).map(([name, value]) =>
    (flagRegistry[name].type === 'enum' ? 'set' : value === false ? 'off' : 'on'));
  if (kinds.every((kind) => kind === 'on')) return 'Turn on';
  if (kinds.every((kind) => kind === 'off')) return 'Turn off';
  return 'Set it';
}

// An editable line shows a labelled slot this many columns wide for a lane that draws nothing.
export const SLOT_COLS = 12;

// Columns a lane takes on its line as drawn: its text (or the slot), then the space the snippet adds after it.
export function laneColumns(text, { slot = false, trailing = false } = {}) {
  return (text === 0 && slot ? SLOT_COLS : text) + (trailing ? 1 : 0);
}

// Number settings are column counts and thresholds: whole numbers from 0 to 1000. Anything else is null.
export function parseNumberSetting(raw) {
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return value <= 1000 ? value : null;
}
