// test/shape-retirement.test.js — AC-242: no file under extension/ may
// reference lib/shape.js (the v1 per-origin share-shape memory module,
// retired in S5). Mirrors the acceptance criterion's own verification
// command (`grep -rq "lib/shape" extension/` exits non-zero) as an
// in-process check so it runs as part of `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const extensionDir = path.join(__dirname, '..', 'extension');

function listFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

test('no file under extension/ imports or references lib/shape.js', () => {
  const offenders = [];
  for (const file of listFiles(extensionDir)) {
    const contents = fs.readFileSync(file, 'utf8');
    if (contents.includes('lib/shape')) offenders.push(file);
  }
  assert.deepEqual(offenders, []);
});

test('lib/shape.js itself no longer exists', () => {
  assert.equal(fs.existsSync(path.join(extensionDir, 'lib', 'shape.js')), false);
});
