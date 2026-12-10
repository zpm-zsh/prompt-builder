const quote = (value) =>
  typeof value === 'number' ? String(value) : `'${value.replaceAll("'", "'\\''")}'`;

const zpmLoad = (items) => `zpm load ${items.join(' ')}`;

export function generateSnippet(state, manifests) {
  const chosen = [...state.left, ...state.right, ...state.extras];
  const blocks = [];

  const edited = [];
  for (const plugin of chosen) {
    const manifest = manifests.get(plugin);
    for (const [name, value] of Object.entries(state.settings[plugin] ?? {})) {
      if (value !== manifest.settings[name].default) edited.push(`${name}=${quote(value)}`);
    }
  }
  blocks.push(edited);

  const deps = [];
  for (const plugin of chosen) {
    for (const dep of manifests.get(plugin).requires?.plugins ?? []) {
      if (!chosen.includes(dep) && !deps.includes(dep)) deps.push(dep);
    }
  }
  blocks.push(deps.length ? [zpmLoad(deps)] : []);

  blocks.push(state.left.length ? [zpmLoad(state.left)] : []);
  const later = [...state.right, ...state.extras].map(
    (plugin) => plugin + (manifests.get(plugin).async ? ',async' : ''));
  blocks.push(later.length ? [zpmLoad(later)] : []);

  const variable = (plugin) => `${'$'}{${manifests.get(plugin).variable}}`;
  const lines = ['setopt prompt_subst'];
  const left = state.left.map(variable).join('');
  lines.push(`PROMPT='${left}${left ? ' ' : ''}'`);
  lines.push(`RPROMPT='${state.right.map(variable).join('')}'`);
  for (const plugin of state.extras) {
    const { target } = manifests.get(plugin);
    lines.push(`${target}='${variable(plugin)}${target === 'ZCALCPROMPT' ? ' ' : ''}'`);
  }
  blocks.push(lines);

  return blocks.filter((b) => b.length).map((b) => b.join('\n')).join('\n\n');
}
