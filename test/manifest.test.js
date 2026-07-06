// test/manifest.test.js — mechanical manifest freeze + new-surface checks.
// v2: AC-235 (superseded by v3's AC-341, same assertion, kept for the
// original name too since nothing here requires renaming an already-green
// test out from under the frozen v2 acceptance file). v3
// (tabrelay-cockpit-and-deck): AC-301, AC-321, AC-341, AC-342, AC-343.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const manifestPath = path.join(__dirname, '..', 'extension', 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

test('permission surface is frozen', () => {
  // v2's AC-235 assertion, unchanged — kept green under its original name.
  assert.deepEqual(manifest.permissions?.slice().sort(), ['activeTab', 'scripting', 'storage']);
  assert.deepEqual(manifest.host_permissions, ['https://meet.google.com/*']);
});

test('install-time permission surface still frozen', () => {
  // AC-341: unchanged from v2 — exactly activeTab/storage/scripting plus the
  // single meet.google.com host permission, no matter what optional surfaces
  // this build has added.
  assert.deepEqual(manifest.permissions?.slice().sort(), ['activeTab', 'scripting', 'storage']);
  assert.deepEqual(manifest.host_permissions, ['https://meet.google.com/*']);
});

test('optional_permissions declared and default off', () => {
  // AC-342: exactly <all_urls>, and — since optional_permissions are never
  // auto-granted at install by the WebExtensions model itself — nothing pre-
  // grants it; the install-time keys above are the only ones active by
  // default. Also guard against it ever leaking into the frozen sets.
  assert.deepEqual(manifest.optional_permissions, ['<all_urls>']);
  assert.equal(manifest.permissions.includes('<all_urls>'), false);
  assert.equal((manifest.host_permissions ?? []).includes('<all_urls>'), false);
});

test('sidebar_action declared', () => {
  // AC-301: a sidebar_action key declares the cockpit panel with a default
  // title and icon.
  assert.ok(manifest.sidebar_action, 'sidebar_action is present');
  assert.equal(typeof manifest.sidebar_action.default_panel, 'string');
  assert.ok(manifest.sidebar_action.default_panel.length > 0);
  assert.equal(typeof manifest.sidebar_action.default_title, 'string');
  assert.ok(manifest.sidebar_action.default_title.length > 0);
  assert.ok(manifest.sidebar_action.default_icon && typeof manifest.sidebar_action.default_icon === 'object');
});

test('meet coach content script scoped to existing host', () => {
  // AC-321: a content_scripts entry is scoped to https://meet.google.com/*
  // and introduces no new host permission (it rides the permission already
  // frozen above for the Stop-presenting injection).
  assert.ok(Array.isArray(manifest.content_scripts) && manifest.content_scripts.length >= 1);
  const coach = manifest.content_scripts.find((entry) => (entry.js ?? []).some((f) => f.includes('meet-coach')));
  assert.ok(coach, 'a meet-coach content script entry exists');
  assert.deepEqual(coach.matches, ['https://meet.google.com/*']);
  // The exact same origin already covered by host_permissions — no widening.
  assert.ok(manifest.host_permissions.includes(coach.matches[0]));
});

test('suggested-key commands within ceiling and no collision', () => {
  // AC-343: at most four commands carry a suggested_key, and none collides
  // with fast-share's binding.
  const commands = manifest.commands ?? {};
  const withKeys = Object.entries(commands).filter(([, def]) => def.suggested_key);
  assert.ok(withKeys.length <= 4, `expected <=4 suggested-key commands, got ${withKeys.length}`);
  assert.ok(withKeys.length >= 1, 'fast-share itself should still be there');

  const seen = new Set();
  for (const [name, def] of withKeys) {
    for (const key of Object.values(def.suggested_key)) {
      assert.equal(seen.has(key), false, `duplicate suggested_key binding "${key}" (command ${name})`);
      seen.add(key);
    }
  }

  assert.ok('fast-share' in commands, 'the v2 fast-share command is still there, unmoved');
  assert.ok('deck-next' in commands);
  assert.ok('deck-prev' in commands);
});

test('manifest_version is 3 and background is an event page (module script)', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.background?.scripts, ['background.js']);
  assert.equal(manifest.background?.type, 'module');
});

test('picker adds no install-time permission or command', () => {
  // AC-366 (tabrelay-preshare-picker, D1): the picker introduces new runtime
  // MESSAGE types (presentTab, refreshPickerThumbnails) and a background-side
  // in-memory thumbnail cache — none of which touch the manifest's
  // install-time surface. Still exactly activeTab/storage/scripting plus the
  // single meet.google.com host permission, no `tabs` permission, and no new
  // command added.
  assert.deepEqual(manifest.permissions?.slice().sort(), ['activeTab', 'scripting', 'storage']);
  assert.equal(manifest.permissions.includes('tabs'), false, 'no tabs permission was added for the picker');
  assert.deepEqual(manifest.host_permissions, ['https://meet.google.com/*']);
  assert.deepEqual(manifest.optional_permissions, ['<all_urls>']);

  const commandNames = Object.keys(manifest.commands ?? {}).sort();
  assert.deepEqual(commandNames, ['deck-next', 'deck-prev', 'fast-share'], 'no new command was added for the picker');
});
