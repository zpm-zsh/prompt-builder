import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { readdir, readFile, access } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const pluginsDir = process.env.PLUGINS_DIR ?? join(homedir(), '.local/share/zsh/plugins');
const port = Number(process.argv[2] ?? 8080);
const PREFIX = 'zpm-zsh---';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

async function localRepos() {
  const entries = await readdir(pluginsDir, { withFileTypes: true }).catch(() => []);
  const repos = [];
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    if (!entry.name.startsWith(PREFIX + 'pr-')) continue;
    const exists = await access(join(pluginsDir, entry.name, 'prompt.json')).then(() => true, () => false);
    if (exists) repos.push(entry.name.slice(PREFIX.length));
  }
  return repos.sort();
}

function send(res, status, type, body) {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  try {
    if (pathname === '/local-manifests/index.json') {
      return send(res, 200, types['.json'], JSON.stringify(await localRepos()));
    }
    const local = pathname.match(/^\/local-manifests\/(pr-[A-Za-z0-9_-]+)\.json$/);
    if (local) {
      const file = join(pluginsDir, PREFIX + local[1], 'prompt.json');
      return send(res, 200, types['.json'], await readFile(file));
    }
    let decoded;
    try {
      decoded = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
    } catch {
      return send(res, 400, 'text/plain', 'bad request');
    }
    const relative = normalize(decoded);
    const file = join(root, relative);
    if (!file.startsWith(root + '/')) return send(res, 403, 'text/plain', 'forbidden');
    return send(res, 200, types[extname(file)] ?? 'application/octet-stream', await readFile(file));
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EISDIR') return send(res, 404, 'text/plain', 'not found');
    return send(res, 500, 'text/plain', error.message);
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`http://localhost:${port}/?local  (plugins: ${pluginsDir})`);
});
