import { readFileSync } from 'node:fs';
import { validateManifest } from '../src/manifest.js';

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error('Usage: node scripts/validate.mjs <file>...');
  process.exit(2);
}

let failed = false;
for (const file of files) {
  let result;
  try {
    result = validateManifest(JSON.parse(readFileSync(file, 'utf8')));
  } catch (e) {
    result = { ok: false, errors: [e.message] };
  }
  if (!result.ok) {
    failed = true;
    console.error(`${file}: invalid`);
    for (const err of result.errors) console.error(`  ${err}`);
  }
}
process.exit(failed ? 1 : 0);
