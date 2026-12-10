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

async function listRepos(fetchImpl, source) {
  const url = source === 'local'
    ? '/local-manifests/index.json'
    : `https://api.github.com/orgs/${ORG}/repos?per_page=100`;
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`cannot list plugins: HTTP ${response.status} for ${url}`);
  const list = await response.json();
  return source === 'local' ? list : list.map((repo) => repo.name).filter((name) => /^pr-/.test(name));
}

export async function discover(fetchImpl = fetch, source = 'github') {
  const manifestUrl = (repo) => source === 'local'
    ? `/local-manifests/${repo}.json`
    : `https://raw.githubusercontent.com/${ORG}/${repo}/HEAD/prompt.json`;

  const repos = await listRepos(fetchImpl, source);
  const results = await Promise.all(repos.map((repo) => loadManifest(fetchImpl, manifestUrl(repo))));

  const manifests = new Map();
  const skipped = [];
  repos.forEach((repo, i) => {
    const { manifest, reason } = results[i];
    if (manifest) manifests.set(manifest.plugin, manifest);
    else skipped.push({ repo, reason });
  });
  return { manifests, skipped };
}
