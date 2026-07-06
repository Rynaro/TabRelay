// test/entrypoints.test.js — regression coverage for two related bug
// classes behind live-reported failures:
//  1. "the sidebar cockpit renders but every button is unresponsive;
//     Enhanced Control never appears" — a re-render/DOM-mutation problem,
//     not a script-loading one (see lib/hud.js#hudModelsEqual, sidebar.js,
//     and lib/coach.js/content/meet-coach.js for the actual fixes) — but the
//     FIRST thing to rule out for "panel visible, zero interactivity" is
//     always the loading contract (checked below).
//  2. "Present this tab to your meeting does nothing when clicked in the
//     sidebar cockpit" — whose most direct cause turned out to be even more
//     basic: sidebar.js's click-handler switch had NO case at all for that
//     action id, a no-op by construction (see the "every action id a UI
//     surface can render has a real handler" check below).
// This file makes all of these mechanically, permanently checked so this
// entire class of bug (however it's next triggered) fails `npm test` instead
// of only being caught by a live operator.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildHudModel } from '../extension/lib/hud.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const extensionDir = path.join(__dirname, '..', 'extension');

const HTML_ENTRY_POINTS = ['popup/popup.html', 'sidebar/sidebar.html', 'options/options.html'];

function parseScriptTags(html) {
  // Matches <script ... src="..." ...></script> tags, capturing the full
  // attribute string so we can check for type="module" without a full HTML
  // parser dependency (none of this codebase's HTML is complex enough to
  // need one — see the "zero extra deps" test-suite convention).
  const tags = [];
  const re = /<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const attrs = `${m[1]} ${m[3]}`;
    tags.push({ src: m[2], isModule: /\btype\s*=\s*["']module["']/i.test(attrs) });
  }
  return tags;
}

function hasTopLevelModuleSyntax(source) {
  // Top-level import/export only — deliberately NOT matching the word
  // "export"/"import" inside strings/comments would require a real parser;
  // in practice every file in this codebase either has real top-level
  // import/export statements or none at all, so anchoring on line-start
  // (ignoring leading whitespace) is a safe, dependency-free proxy.
  return /^\s*(import\s|export\s|export\{|export const|export function|export default)/m.test(source);
}

for (const relHtmlPath of HTML_ENTRY_POINTS) {
  test(`entry point wiring: ${relHtmlPath}'s <script> tags exist and match their JS file's module surface`, () => {
    const htmlPath = path.join(extensionDir, relHtmlPath);
    const html = fs.readFileSync(htmlPath, 'utf8');
    const dir = path.dirname(htmlPath);

    const scripts = parseScriptTags(html);
    assert.ok(scripts.length >= 1, `${relHtmlPath} should declare at least one <script src>`);

    for (const script of scripts) {
      const jsPath = path.join(dir, script.src);
      assert.ok(fs.existsSync(jsPath), `${relHtmlPath} references a script that does not exist: ${script.src}`);

      const source = fs.readFileSync(jsPath, 'utf8');
      const usesModuleSyntax = hasTopLevelModuleSyntax(source);

      // The dangerous direction (this is the actual bug class): a script
      // using top-level import/export MUST be loaded as a module, or
      // Firefox throws a SyntaxError at load and the whole surface goes
      // dead (silently, from the user's point of view — "it renders but
      // nothing works" is exactly what a dead script looks like if any
      // static HTML fallback content is still on the page).
      if (usesModuleSyntax) {
        assert.equal(
          script.isModule,
          true,
          `${script.src} uses top-level import/export but its <script> tag in ${relHtmlPath} lacks type="module" — this is a hard SyntaxError in Firefox, not a warning`,
        );
      }
      // The reverse is NOT asserted: a script tag can legitimately be
      // type="module" without using import/export (e.g. for its own scope,
      // strict mode, top-level await) — extension/options/options.js is a
      // real, working example of exactly that in this codebase.
    }
  });
}

test('entry point wiring: every message.type dispatched by a UI surface is handled by background.js', () => {
  const backgroundSource = fs.readFileSync(path.join(extensionDir, 'background.js'), 'utf8');
  const handledTypes = new Set();
  for (const m of backgroundSource.matchAll(/message\.type\s*===\s*['"]([^'"]+)['"]/g)) {
    handledTypes.add(m[1]);
  }
  assert.ok(handledTypes.size > 0, 'sanity: background.js should handle at least one message type');

  const dispatchingFiles = [
    'popup/popup.js',
    'sidebar/sidebar.js',
    'content/meet-coach.js', // dispatches via browser.runtime.sendMessage too, just from a content-script context
  ];

  const offenders = [];
  for (const relPath of dispatchingFiles) {
    const source = fs.readFileSync(path.join(extensionDir, relPath), 'utf8');
    for (const m of source.matchAll(/sendMessage\(\s*\{\s*type:\s*['"]([^'"]+)['"]/g)) {
      const dispatchedType = m[1];
      if (!handledTypes.has(dispatchedType)) {
        offenders.push(`${relPath} dispatches "${dispatchedType}", which background.js never checks for`);
      }
    }
  }

  assert.deepEqual(offenders, []);
});

test('entry point wiring: background.js registers exactly one runtime.onMessage listener (single source of truth)', () => {
  const backgroundSource = fs.readFileSync(path.join(extensionDir, 'background.js'), 'utf8');
  const listenerRegistrations = backgroundSource.match(/runtime\.onMessage\.addListener/g) ?? [];
  assert.equal(listenerRegistrations.length, 1, 'exactly one onMessage listener — no risk of two listeners handling the same message.type inconsistently');
});

// ---------------------------------------------------------------------------
// Regression: every action id lib/hud.js can hand the sidebar a button for
// must have a REAL handler in sidebar.js's click-dispatch switch — not a
// silent fall-through to the no-op default. This is the exact bug class
// behind "Present this tab to your meeting does nothing when clicked in the
// sidebar cockpit": 'present-to-meeting'/'stage' were valid, renderable
// action ids with no case at all in the switch statement.
// ---------------------------------------------------------------------------

function collectActionIds(model) {
  const ids = new Set();
  for (const action of model.actions ?? []) ids.add(action.id);
  if (model.remote) {
    for (const action of model.remote.base ?? []) ids.add(action.id);
    for (const action of model.remote.enhanced?.actions ?? []) ids.add(action.id);
    if (model.remote.enhanced?.unlockAction) ids.add(model.remote.enhanced.unlockAction.id);
  }
  return ids;
}

test('entry point wiring: every sidebar-renderable action id has a real handler in sidebar.js', () => {
  // Exercise every state the sidebar surface can render (mirrors
  // test/hud.test.js's own state coverage) and union all the action ids
  // buildHudModel can ever hand it a button for.
  const scenarios = [
    { meetingTabPresent: false }, // idle-no-meeting -> 'stage'
    { meetingTabPresent: true }, // idle-content-with-meeting -> 'present-to-meeting'
    { isActiveMeetingHost: true, meetingTabPresent: true }, // idle-on-meeting -> no actions
    {
      sharingTab: { id: 1, sharingState: { screen: 'Window' } },
      promo: { windowId: '1', entry: { hostedTabId: 1, swappedOut: [] } },
      canStopInMeet: true,
      deck: { entries: [{ tabId: 1 }, { tabId: 2 }], hostedIndex: 0 },
    }, // live-cockpit
    {
      sharingTab: { id: 9, sharingState: { screen: 'Screen' } },
      promo: null,
      canStopInMeet: false,
    }, // live-unmanaged
  ];

  const allActionIds = new Set();
  for (const scenario of scenarios) {
    const model = buildHudModel({ ...scenario, surface: 'sidebar' });
    for (const id of collectActionIds(model)) allActionIds.add(id);
  }

  // Sanity: the exact ids at the heart of the reported bug are actually in
  // the set this test is about to check — if hud.js ever stops emitting
  // them, this assertion (not a silent empty-set pass) would catch that.
  assert.ok(allActionIds.has('present-to-meeting'));
  assert.ok(allActionIds.has('stage'));

  const sidebarSource = fs.readFileSync(path.join(extensionDir, 'sidebar', 'sidebar.js'), 'utf8');
  const caseLabels = new Set();
  for (const m of sidebarSource.matchAll(/case\s+['"]([^'"]+)['"]\s*:/g)) {
    caseLabels.add(m[1]);
  }
  const hasRemoteCatchAll = /actionId\.startsWith\(\s*['"]remote-['"]\s*\)/.test(sidebarSource);

  const unhandled = [];
  for (const id of allActionIds) {
    if (id.startsWith('remote-')) {
      if (!hasRemoteCatchAll) unhandled.push(`${id} (no remote- catch-all found in sidebar.js at all)`);
      continue; // remote-* ids are handled by that catch-all, not individual case labels
    }
    if (!caseLabels.has(id)) unhandled.push(id);
  }

  assert.deepEqual(unhandled, [], 'every non-remote action id the sidebar can render must have its own case in cockpitActionHandler');
});

// ---------------------------------------------------------------------------
// Bug fix #4 — live operator report: "ALL Remote Control buttons are dead
// clicks, Stop presenting too." The action-id/case-label check above only
// covers ids that flow through lib/hud.js's `model.actions`/`model.remote`
// namespace — it does NOT see the deck strip's "Add this tab to the deck"
// button, which is wired with its own inline onClick in renderDeckStrip
// rather than going through cockpitActionHandler at all. That gap is exactly
// the meta-bug the mission asked to close: "if the current test only covers
// one action-id namespace, that gap is the meta-bug." These checks close it.
// ---------------------------------------------------------------------------

test('entry point wiring: the deck strip\'s "Add this tab to the deck" button is wired to a real message', () => {
  const sidebarSource = fs.readFileSync(path.join(extensionDir, 'sidebar', 'sidebar.js'), 'utf8');
  const backgroundSource = fs.readFileSync(path.join(extensionDir, 'background.js'), 'utf8');

  assert.match(sidebarSource, /onClick:\s*async\s*\(\)\s*=>\s*\{\s*await browser\.runtime\.sendMessage\(\s*\{\s*type:\s*['"]addToDeck['"]/s, 'the deck strip button dispatches addToDeck');
  assert.match(backgroundSource, /message\.type\s*===\s*['"]addToDeck['"]/, 'background.js actually handles addToDeck');
});

test('entry point wiring: no cockpit click handler discards a response that could carry a silent failure', () => {
  // Bug fix: sidebar.js's 'stop' and 'enhanced-unlock' handlers used to fire
  // their request and never look at what came back — no success
  // confirmation, no failure notice, nothing (a "dead click" from the
  // user's point of view even when the underlying call genuinely ran).
  // Every OTHER action's failure is covered because background.js itself
  // now calls surfaceNotice on every guard-condition bail (see
  // background.integration.test.js's dedicated notice-surfacing tests) —
  // but 'stop' and 'enhanced-unlock' are answered by a raw message/API
  // response with no background-side notice-writing at all, so sidebar.js
  // itself MUST inspect the result.
  const sidebarSource = fs.readFileSync(path.join(extensionDir, 'sidebar', 'sidebar.js'), 'utf8');

  const stopCaseMatch = sidebarSource.match(/case 'stop':[\s\S]*?case 'go-to-meeting':/);
  assert.ok(stopCaseMatch, 'the stop case exists');
  assert.match(stopCaseMatch[0], /res\.clicked/, 'the stop handler inspects the stopMeetPresenting response');
  assert.match(stopCaseMatch[0], /stopResult\s*=/, 'a failed stop is recorded for lib/hud.js\'s stopFallbackHint');

  const unlockCaseMatch = sidebarSource.match(/case 'enhanced-unlock':[\s\S]*?default:/);
  assert.ok(unlockCaseMatch, 'the enhanced-unlock case exists');
  assert.match(unlockCaseMatch[0], /granted/, 'the unlock handler inspects the permissions.request() result');
  assert.match(unlockCaseMatch[0], /enhancedUnlockNotice\s*=/, 'a declined/failed request is surfaced, not silently dropped');
});
