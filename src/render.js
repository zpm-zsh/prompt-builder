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
  if (manifest.target === 'segment' && spans.length > 0) {
    spans.unshift({ text: ' ', classes: [] });
  }
  return spans;
}
