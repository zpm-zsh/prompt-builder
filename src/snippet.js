export const LANES = ['PROMPT', 'RPROMPT', 'PROMPT2', 'RPROMPT2', 'SPROMPT', 'PROMPT_EOL_MARK', 'ZCALCPROMPT'];

// Lanes a segment can go into; the special prompts accept only pieces made for them.
export const PROMPT_LANES = ['PROMPT', 'RPROMPT', 'PROMPT2', 'RPROMPT2'];

// Snippet order: keeps the default layout's output identical to the pre-lane generator.
const SNIPPET_ORDER = ['PROMPT', 'RPROMPT', 'PROMPT2', 'RPROMPT2', 'SPROMPT', 'ZCALCPROMPT', 'PROMPT_EOL_MARK'];

export const TRAILING_SPACE = new Set(['PROMPT', 'ZCALCPROMPT']);

const quote = (value) =>
  typeof value === 'number' ? String(value) : `'${value.replaceAll("'", "'\\''")}'`;

const zpmLoad = (items) => `zpm load ${items.join(' ')}`;

const fullName = (short) => `zpm-zsh/pr-${short}`;

const SIDE_LANES = { left: ['PROMPT', 'PROMPT2'], right: ['RPROMPT', 'RPROMPT2'] };

export function canPlace(manifest, lane) {
  if (manifest.target !== 'segment') return manifest.target === lane;
  return manifest.side ? SIDE_LANES[manifest.side].includes(lane) : PROMPT_LANES.includes(lane);
}

export function defaultLanes() {
  const lanes = {
    PROMPT: ['is-root', 'user'],
    RPROMPT: ['return', 'exec-time', 'node', 'python', 'php', 'rust', 'git', 'cwd'],
    PROMPT2: ['2'],
    RPROMPT2: [],
    SPROMPT: ['correct'],
    PROMPT_EOL_MARK: ['eol'],
    ZCALCPROMPT: ['zcalc'],
  };
  return Object.fromEntries(LANES.map((lane) => [lane, lanes[lane].map(fullName)]));
}

export function generateSnippet(state, manifests) {
  const lanes = (lane) => state.lanes[lane] ?? [];
  const used = [];
  for (const lane of SNIPPET_ORDER) {
    for (const plugin of lanes(lane)) if (!used.includes(plugin)) used.push(plugin);
  }
  const blocks = [];

  const edited = [];
  for (const plugin of used) {
    const manifest = manifests.get(plugin);
    for (const [name, value] of Object.entries(state.settings[plugin] ?? {})) {
      if (value !== manifest.settings[name].default) edited.push(`${name}=${quote(value)}`);
    }
  }
  blocks.push(edited);

  const deps = [];
  for (const plugin of used) {
    for (const dep of manifests.get(plugin).requires?.plugins ?? []) {
      if (!used.includes(dep) && !deps.includes(dep)) deps.push(dep);
    }
  }
  blocks.push(deps.length ? [zpmLoad(deps)] : []);

  const sync = used.filter((plugin) => lanes('PROMPT').includes(plugin));
  blocks.push(sync.length ? [zpmLoad(sync)] : []);
  const later = used.filter((plugin) => !sync.includes(plugin)).map(
    (plugin) => plugin + (manifests.get(plugin).async ? ',async' : ''));
  blocks.push(later.length ? [zpmLoad(later)] : []);

  const variable = (plugin) => `${'$'}{${manifests.get(plugin).variable}}`;
  const prompt = ['setopt prompt_subst'];
  for (const lane of SNIPPET_ORDER) {
    const plugins = lanes(lane);
    if (!plugins.length && lane !== 'PROMPT' && lane !== 'RPROMPT') continue;
    const value = plugins.map(variable).join('');
    prompt.push(`${lane}='${value}${value && TRAILING_SPACE.has(lane) ? ' ' : ''}'`);
  }
  blocks.push(prompt);

  return blocks.filter((b) => b.length).map((b) => b.join('\n')).join('\n\n');
}
