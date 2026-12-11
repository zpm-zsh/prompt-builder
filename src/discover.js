import { validateManifest } from './manifest.js';

const ORG = 'zpm-zsh';

async function loadManifest(fetchImpl, url) {
  let response;
  try {
    response = await fetchImpl(url);
  } catch (error) {
    return { reason: `request failed: ${error.message}` };
  }
  if (!response.ok) return { reason: `HTTP ${response.status}` };
  let manifest;
  try {
    manifest = JSON.parse(await response.text());
  } catch (error) {
    return { reason: `invalid JSON: ${error.message}` };
  }
  const { ok, errors } = validateManifest(manifest);
  return ok ? { manifest } : { reason: errors.join('; ') };
}

function nextPage(response) {
  const link = response.headers.get('link') ?? '';
  return link.split(',').map((part) => part.match(/<([^>]+)>\s*;\s*rel="next"/)).find(Boolean)?.[1] ?? null;
}

async function listRepos(fetchImpl, source) {
  if (source === 'local') {
    const response = await fetchImpl('/local-manifests/index.json');
    if (!response.ok) throw new Error(`cannot list plugins: HTTP ${response.status} for /local-manifests/index.json`);
    return response.json();
  }
  const names = [];
  let url = `https://api.github.com/orgs/${ORG}/repos?per_page=100`;
  while (url) {
    const response = await fetchImpl(url);
    if (!response.ok) throw new Error(`cannot list plugins: HTTP ${response.status} for ${url}`);
    names.push(...(await response.json()).map((repo) => repo.name));
    url = nextPage(response);
  }
  return names.filter((name) => /^pr-/.test(name));
}

export async function discover(fetchImpl = fetch, source = 'github') {
  const manifestUrl = (repo) => source === 'local'
    ? `/local-manifests/${repo}.json`
    : `https://raw.githubusercontent.com/${ORG}/${repo}/HEAD/prompt.json`;

  const repos = await listRepos(fetchImpl, source);
  const results = await Promise.all(repos.map((repo) => loadManifest(fetchImpl, manifestUrl(repo))));

  const manifests = new Map();
  const variables = new Map();
  const skipped = [];
  repos.forEach((repo, i) => {
    const { manifest, reason } = results[i];
    if (!manifest) return skipped.push({ repo, reason });
    const expected = `${ORG}/${repo}`;
    if (manifest.plugin !== expected) {
      return skipped.push({ repo, reason: `plugin is "${manifest.plugin}", expected "${expected}"` });
    }
    if (manifests.has(manifest.plugin)) return skipped.push({ repo, reason: `duplicate plugin "${manifest.plugin}"` });
    if (variables.has(manifest.variable)) {
      return skipped.push({ repo, reason: `variable "${manifest.variable}" is already used by ${variables.get(manifest.variable)}` });
    }
    manifests.set(manifest.plugin, manifest);
    variables.set(manifest.variable, manifest.plugin);
  });
  return { manifests, skipped };
}
