const PLACEHOLDER = /\{([A-Za-z0-9_]+)\}/g;

export function settingValue(manifest, settings, name) {
  return settings && name in settings ? settings[name] : manifest.settings[name].default;
}

export function effectiveVariant(manifest, pickedId, settings, width) {
  const byId = (id) => manifest.variants.find((v) => v.id === id);
  for (const rule of manifest.width ?? []) {
    if (settingValue(manifest, settings, rule.below) > width) return byId(rule.variant);
  }
  return byId(pickedId);
}

export function renderSpans(manifest, variant, settings) {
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
