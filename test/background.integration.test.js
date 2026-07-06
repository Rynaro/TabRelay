// test/background.integration.test.js — thin-wiring smoke test for
// background.js against a minimal hand-rolled `browser.*` mock (no extra
// deps). Pure decision logic is already exhaustively covered under
// extension/lib/* (see origin/promotability/launcher/meeting/promotions/
// sharing/hud .test.js); this file exercises that background.js *wires that
// logic to the right browser.* calls*, end to end, for the v2 flows: S1
// present-to-meeting, S2 live share-swap, S3 presenter continuity, plus the
// carried reconciliation/migration/honest-stop behaviours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function matchesUrlPattern(pattern, url) {
  if (typeof url !== 'string') return false;
  if (pattern.endsWith('/*')) {
    return url.startsWith(pattern.slice(0, -1));
  }
  return url === pattern;
}

function createMockBrowser({ tabs, windows }) {
  const onRemovedListeners = [];
  const onUpdatedListeners = [];
  const onCommandListeners = [];
  const onMessageListeners = [];
  const permissionsOnAddedListeners = [];
  const permissionsOnRemovedListeners = [];
  const storageData = {};
  const focusLog = [];
  const sidebarOpenCalls = [];
  const captureTabCalls = [];
  const permissionsRequestCalls = [];
  // v3 mock control knobs (integration_mock_additions): tests flip these to
  // simulate PF-5/PF-6 turning out false, or a rejected/granted permission
  // prompt, without needing a second mock implementation.
  const control = {
    failMoveIntoWindowId: null,
    failSidebarOpen: false,
    failCaptureTab: false,
    permissionsRequestGrants: true,
    // Which window `currentWindow:true` resolves to. Defaults to null (no
    // filtering — every existing test only ever has one globally-active tab
    // at a time, so this preserves their exact old behaviour). Available for
    // any future test that needs multiple simultaneously-"active" tabs
    // across different windows disambiguated; runSidebarPresent itself no
    // longer uses `currentWindow` at all (bug-fix-3: it now considers every
    // tab everywhere, not "the active tab of the invoking window" — see
    // lib/launcher.js#pickSidebarPresentTarget).
    currentWindowId: null,
  };
  let nextWindowId = 500;
  const actionState = { badgeText: '', title: '', popup: '' };

  const browser = {
    storage: {
      local: {
        async get(spec) {
          if (spec == null) return { ...storageData };
          if (typeof spec === 'string') return spec in storageData ? { [spec]: storageData[spec] } : {};
          if (Array.isArray(spec)) {
            const out = {};
            for (const k of spec) if (k in storageData) out[k] = storageData[k];
            return out;
          }
          const out = {};
          for (const k of Object.keys(spec)) out[k] = k in storageData ? storageData[k] : spec[k];
          return out;
        },
        async set(patch) {
          Object.assign(storageData, patch);
        },
        async remove(keys) {
          for (const k of Array.isArray(keys) ? keys : [keys]) delete storageData[k];
        },
      },
    },
    tabs: {
      async query(query = {}) {
        return tabs.filter((t) => {
          if (query.active !== undefined && t.active !== query.active) return false;
          if (query.url !== undefined && !matchesUrlPattern(query.url, t.url)) return false;
          if (query.currentWindow && control.currentWindowId != null && String(t.windowId) !== String(control.currentWindowId)) {
            return false;
          }
          return true;
        });
      },
      async get(tabId) {
        const t = tabs.find((x) => x.id === tabId);
        if (!t) throw new Error(`no such tab ${tabId}`);
        return t;
      },
      async update(tabId, props) {
        const t = tabs.find((x) => x.id === tabId);
        if (t) Object.assign(t, props);
      },
      async move(tabId, { windowId, index }) {
        if (control.failMoveIntoWindowId != null && String(windowId) === String(control.failMoveIntoWindowId)) {
          throw new Error('tabs.move rejected (simulated PF-2 false)');
        }
        const t = tabs.find((x) => x.id === tabId);
        if (t) Object.assign(t, { windowId, index });
      },
      async captureTab(tabId, options) {
        // AC-323: "before the tab is moved" — recording the live window
        // count at call time lets a test confirm no new window existed yet
        // when captureTab ran (i.e. it ran before windows.create adopts the
        // tab into the promoted window).
        captureTabCalls.push({ tabId, options, windowsCountAtCall: windows.length });
        if (control.failCaptureTab) throw new Error('captureTab rejected (simulated PF-5 false)');
        const t = tabs.find((x) => x.id === tabId);
        return t?.captureDataUrl ?? 'data:image/jpeg;base64,FAKE';
      },
      async reload(tabId) {
        const t = tabs.find((x) => x.id === tabId);
        if (t) t.reloadCount = (t.reloadCount ?? 0) + 1;
      },
      async goBack(tabId) {
        const t = tabs.find((x) => x.id === tabId);
        if (t) t.backCount = (t.backCount ?? 0) + 1;
      },
      async goForward(tabId) {
        const t = tabs.find((x) => x.id === tabId);
        if (t) t.forwardCount = (t.forwardCount ?? 0) + 1;
      },
      async getZoom(tabId) {
        const t = tabs.find((x) => x.id === tabId);
        return t?.zoom ?? 1;
      },
      async setZoom(tabId, factor) {
        const t = tabs.find((x) => x.id === tabId);
        if (t) t.zoom = factor;
      },
      onUpdated: {
        addListener(fn) {
          onUpdatedListeners.push(fn);
        },
      },
    },
    sidebarAction: {
      async open() {
        sidebarOpenCalls.push(Date.now());
        if (control.failSidebarOpen) throw new Error('sidebarAction.open rejected (simulated PF-6 false)');
      },
    },
    permissions: {
      async request(perms) {
        permissionsRequestCalls.push(perms);
        return control.permissionsRequestGrants;
      },
      async remove() {
        return true;
      },
      async contains() {
        return Boolean(storageData.enhancedControl);
      },
      onAdded: {
        addListener(fn) {
          permissionsOnAddedListeners.push(fn);
        },
      },
      onRemoved: {
        addListener(fn) {
          permissionsOnRemovedListeners.push(fn);
        },
      },
    },
    windows: {
      async create({ tabId, type = 'popup', titlePreface }) {
        // titlePreface: the bug-fix's Firefox-only window marker (replaces
        // the old document.title injection) — recorded here (never on the
        // tab) so tests can assert the window itself carries the marker.
        const w = { id: nextWindowId++, type, titlePreface: titlePreface ?? null };
        windows.push(w);
        const t = tabs.find((x) => x.id === tabId);
        if (t) Object.assign(t, { windowId: w.id, index: 0 });
        return w;
      },
      async remove(windowId) {
        const idx = windows.findIndex((w) => String(w.id) === String(windowId));
        if (idx === -1) throw new Error('no such window');
        windows.splice(idx, 1);
      },
      async update(windowId, props) {
        if (props && props.focused) focusLog.push(windowId);
        if (props && Object.prototype.hasOwnProperty.call(props, 'titlePreface')) {
          const w = windows.find((x) => String(x.id) === String(windowId));
          if (w) w.titlePreface = props.titlePreface;
        }
      },
      async getAll() {
        return windows.slice();
      },
      onRemoved: {
        addListener(fn) {
          onRemovedListeners.push(fn);
        },
      },
    },
    action: {
      async setBadgeText({ text }) {
        actionState.badgeText = text;
      },
      async setBadgeBackgroundColor() {},
      async setTitle({ title }) {
        actionState.title = title;
      },
      async setPopup({ popup }) {
        actionState.popup = popup;
      },
    },
    commands: {
      onCommand: {
        addListener(fn) {
          onCommandListeners.push(fn);
        },
      },
    },
    scripting: {
      // Every injected function in this codebase touches only `document`
      // (title-prefix inject/restore, stopPresentingInPage's querySelectorAll
      // scan, or v3's enhanced remote-control scripts) and, for the v3
      // scroll/laser actions, `window`. Route both through fakes scoped to
      // the target tab: `document.title` reads/writes the tab's own `title`
      // field, `document.querySelectorAll()` returns the tab's own
      // `domFixture` (test-provided fake DOM elements), and `window` is a
      // minimal stand-in (no real layout exists in Node). This lets
      // multi-tab flows (present, swap, share-end, remote control) exercise
      // injection on several different tabs within one background.js call
      // without any manual document-swapping in the test.
      async executeScript({ target, func, args }) {
        const tab = tabs.find((t) => t.id === target.tabId);
        const prevDocument = globalThis.document;
        const prevWindow = globalThis.window;
        const doc = {
          get title() {
            return tab ? tab.title ?? '' : '';
          },
          set title(value) {
            if (tab) tab.title = value;
          },
          querySelectorAll: () => (tab ? tab.domFixture ?? [] : []),
          getElementById: () => null,
          createElement: () => ({ style: {}, remove() {} }),
          body: { appendChild() {} },
          addEventListener() {},
        };
        const win = {
          innerHeight: 800,
          scrollBy() {},
          addEventListener() {},
        };
        globalThis.document = doc;
        globalThis.window = win;
        try {
          const result = func(...(args ?? []));
          return [{ result }];
        } finally {
          globalThis.document = prevDocument;
          globalThis.window = prevWindow;
        }
      },
    },
    runtime: {
      onMessage: {
        addListener(fn) {
          onMessageListeners.push(fn);
        },
      },
      onStartup: {
        addListener() {},
      },
    },
  };

  return {
    browser,
    storageData,
    actionState,
    focusLog,
    control,
    sidebarOpenCalls,
    captureTabCalls,
    permissionsRequestCalls,
    onRemovedListeners,
    onUpdatedListeners,
    onCommandListeners,
    onMessageListeners,
    permissionsOnAddedListeners,
    permissionsOnRemovedListeners,
  };
}

async function loadBackground(mock) {
  globalThis.browser = mock.browser;
  const url = pathToFileURL(path.join(__dirname, '..', 'extension', 'background.js'));
  url.search = `case=${Math.random()}`; // bust the ESM module cache per test run
  const mod = await import(url.href);
  await mod.ready;
  return mod;
}

// CF-2 (v1, carried): flashNotice() schedules a real `setTimeout` to revert
// the badge/tooltip flash. Rather than fake-timing or actually waiting
// NOTICE_FLASH_MS in the test, capture the scheduled callback so the test can
// invoke it deterministically and assert the revert lands on the true steady
// state.
async function withCapturedTimeouts(run) {
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const calls = [];
  let nextId = 1;
  globalThis.setTimeout = (cb, ms) => {
    const id = nextId++;
    calls.push({ id, cb, ms });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    const idx = calls.findIndex((c) => c.id === id);
    if (idx !== -1) calls.splice(idx, 1);
  };
  try {
    await run();
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
  return calls;
}

async function flushMicrotasks() {
  await new Promise((resolve) => setImmediate(resolve));
}

// ---------------------------------------------------------------------------
// S1 — present-to-meeting (AC-201/202)
// ---------------------------------------------------------------------------

test('background.js integration: S1 present-to-meeting', async (t) => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://slides.example.com/deck-1', pinned: false, active: true, title: 'My Deck' },
    {
      id: 2,
      windowId: 2,
      index: 0,
      url: 'https://meet.google.com/abc-defg',
      pinned: false,
      active: false,
      title: 'Meet',
      lastAccessed: 1000,
    },
  ];
  const windows = [{ id: 1 }, { id: 2 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare();

  await t.test('present-to-meeting promotes the content tab', () => {
    const promo = Object.values(mock.storageData.promotions);
    assert.equal(promo.length, 1, 'exactly one promotion recorded');
    assert.equal(promo[0].hostedTabId, 1);
    assert.equal(promo[0].originWindowId, 1);
    assert.equal(promo[0].originIndex, 0);
    assert.equal(promo[0].originalTitle, 'My Deck');
    assert.notEqual(tabs[0].windowId, 1, 'the content tab was adopted into a new dedicated window');

    // Bug fix: the window marker is titlePreface (Firefox-only, no
    // permission needed), not an injected document.title — the tab's own
    // title is never touched at all any more.
    const promotedWindow = windows.find((w) => w.id === tabs[0].windowId);
    assert.equal(promotedWindow.titlePreface, '\u{1F3AF} SHARING — ', 'the promoted window carries the marker');
    assert.equal(tabs[0].title, 'My Deck', 'the tab itself is never retitled');
  });

  await t.test('present-to-meeting focuses the meeting tab', () => {
    assert.equal(tabs[1].active, true, 'the meeting tab becomes the active tab in its window');
    assert.equal(focusLogTail(mock), tabs[1].windowId, "the meeting tab's window is focused");
    assert.ok(mock.storageData.presentSession, 'a present session is recorded');
    assert.equal(mock.storageData.presentSession.meetingTabId, 2);
  });
});

function focusLogTail(mock) {
  return mock.focusLog[mock.focusLog.length - 1];
}

// ---------------------------------------------------------------------------
// S1 — stage-only (AC-205/206) and meeting-tab guidance
// ---------------------------------------------------------------------------

test('background.js integration: S1 stage-only promotion (no meeting open anywhere)', async (t) => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://slides.example.com/deck', pinned: false, active: true, title: 'My Deck' },
  ];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare();

  await t.test('stage-only promotion without a meeting', () => {
    const promo = Object.values(mock.storageData.promotions);
    assert.equal(promo.length, 1);
    assert.equal(promo[0].hostedTabId, 1);
    assert.notEqual(tabs[0].windowId, 1, 'the tab is still promoted into its dedicated window');
  });

  await t.test('stage-only notice recorded', () => {
    assert.ok(mock.storageData.lastNotice, 'a notice is recorded for the popup to surface');
    assert.match(mock.storageData.lastNotice.reason, /stag/i);
  });
});

test('background.js integration: fast-share on a meeting host tab yields guidance, not promotion', async () => {
  const tabs = [{ id: 1, windowId: 1, index: 0, url: 'https://meet.google.com/abc-defg', pinned: false, active: true, title: 'Meet' }];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  const calls = await withCapturedTimeouts(() => bg.runFastShare());

  assert.deepEqual(mock.storageData.promotions ?? {}, {}, 'the meeting tab is never promoted');
  assert.equal(tabs[0].windowId, 1, 'meeting tab stays in its own window');
  assert.equal(windows.length, 1, 'no popup window created');
  assert.equal(mock.actionState.badgeText, '!', 'the guidance flashes on the action button');
  assert.match(mock.actionState.title, /present/i);
  assert.ok(mock.storageData.lastNotice);
  assert.equal(calls.length, 1, 'exactly one revert timer scheduled');
});

test('background.js integration: fast-share on a non-promotable tab takes the direct path with a reason (CF-2)', async () => {
  const tabs = [{ id: 9, windowId: 3, index: 2, url: 'https://example.com', pinned: true, active: true, title: 'Pinned tab' }];
  const windows = [{ id: 3 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  const calls = await withCapturedTimeouts(() => bg.runFastShare());

  assert.deepEqual(mock.storageData.promotions ?? {}, {}, 'no promotion created for a pinned tab');
  assert.ok(mock.storageData.lastNotice);
  assert.match(mock.storageData.lastNotice.reason, /pinned/i);
  assert.equal(mock.actionState.badgeText, '!', 'badge flashes a visible marker immediately');
  assert.match(mock.actionState.title, /pinned/i);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].ms, bg.NOTICE_FLASH_MS);

  calls[0].cb();
  await flushMicrotasks();

  assert.equal(mock.actionState.badgeText, '', 'reverts to idle steady state once the flash elapses');
  assert.equal(mock.actionState.popup, 'popup/popup.html');
});

test('background.js integration: CF-2 a skip never permanently clobbers a genuinely LIVE badge', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://meet.google.com/live', sharingState: { screen: 'Window' }, active: false, title: 'Meet' },
    { id: 2, windowId: 1, index: 1, url: 'https://example.com', pinned: true, active: true, title: 'Pinned' },
  ];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);
  assert.equal(mock.actionState.badgeText, 'LIVE');

  const calls = await withCapturedTimeouts(() => bg.runFastShare());
  assert.equal(mock.actionState.badgeText, '!');

  calls[0].cb();
  await flushMicrotasks();

  assert.equal(mock.actionState.badgeText, 'LIVE', 'reverts to LIVE, not blank');
});

// ---------------------------------------------------------------------------
// S2 — live share-swap (AC-210..214)
// ---------------------------------------------------------------------------

test('background.js integration: S2 live share-swap', async (t) => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://a.example.com', pinned: false, active: true, title: 'A' },
    { id: 2, windowId: 2, index: 1, url: 'https://b.example.com', pinned: false, active: false, title: 'B' },
  ];
  const windows = [{ id: 1 }, { id: 2 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  // Stage A (no meeting open — the swap mechanics don't need one).
  await bg.runFastShare();
  const hostedWindowId = Number(Object.keys(mock.storageData.promotions)[0]);

  // A is now actively screen-sharing inside the promoted window.
  tabs[0].sharingState = { screen: 'Window' };

  // Switch to B and fast-share again.
  tabs[0].active = false;
  tabs[1].active = true;
  await bg.runFastShare();

  await t.test('swap moves the new tab into the shared window', () => {
    assert.equal(tabs[1].windowId, hostedWindowId, 'B moved into the shared window');
    assert.equal(tabs[1].index, 0, 'B is the active tab of the shared window');
    assert.equal(tabs[1].active, true);
    // Bug fix: the window (not the tab) carries the SHARING marker via
    // titlePreface, set once at creation — a swap never needs to re-mark it,
    // and B's own title is never touched.
    const hostedWindow = windows.find((w) => w.id === hostedWindowId);
    assert.equal(hostedWindow.titlePreface, '\u{1F3AF} SHARING — ', 'the window still carries the marker after swap');
    assert.equal(tabs[1].title, 'B', 'B keeps its own title — nothing is injected into it');
    const promo = mock.storageData.promotions[String(hostedWindowId)];
    assert.equal(promo.hostedTabId, 2);
  });

  await t.test('swap returns the previous tab home', () => {
    assert.equal(tabs[0].windowId, 1, 'A moved back to its origin window');
    assert.equal(tabs[0].index, 0, 'A restored to its origin index');
    assert.equal(tabs[0].title, 'A', 'A never had its title touched, so there is nothing to restore');
    const promo = mock.storageData.promotions[String(hostedWindowId)];
    assert.deepEqual(promo.swappedOut, [{ tabId: 1, originWindowId: 1, originIndex: 0, originalTitle: 'A' }]);
  });
});

test('background.js integration: S2 swap failure (PF-2 false)', async (t) => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://a.example.com', pinned: false, active: true, title: 'A' },
    { id: 2, windowId: 2, index: 1, url: 'https://b.example.com', pinned: false, active: false, title: 'B' },
  ];
  const windows = [{ id: 1 }, { id: 2 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare();
  const hostedWindowId = Number(Object.keys(mock.storageData.promotions)[0]);
  tabs[0].sharingState = { screen: 'Window' };

  // Simulate Firefox rejecting tabs.move into the already-promoted window.
  mock.control.failMoveIntoWindowId = hostedWindowId;

  const before = JSON.parse(JSON.stringify(mock.storageData.promotions));

  tabs[0].active = false;
  tabs[1].active = true;
  const calls = await withCapturedTimeouts(() => bg.runFastShare());

  await t.test('swap failure leaves state intact', () => {
    assert.deepEqual(mock.storageData.promotions, before, 'promotion bookkeeping is byte-identical to before the attempt');
    assert.equal(tabs[1].windowId, 2, 'B never moved');
    // Bug fix: the marker is titlePreface on the WINDOW, never injected into
    // B's own title, so there is nothing to revert on failure any more — B's
    // title was simply never touched in the first place.
    assert.equal(tabs[1].title, 'B');
  });

  await t.test('swap failure flashes honest notice', () => {
    assert.equal(mock.actionState.badgeText, '!', 'the failure flashes on the action badge');
    assert.match(mock.actionState.title, /swap|move|allow/i);
    assert.equal(calls.length, 1, 'exactly one revert timer scheduled');
  });

  await t.test('bonus: a swap failure teaches future promotions to prefer a normal window (R1/PF-2 fallback)', () => {
    assert.equal(mock.storageData.capabilities.swapIntoPopupWindow, false);
  });
});

test('background.js integration: R1/PF-2 fallback — once learned, promoteTab skips straight to a normal window', async () => {
  const tabs = [{ id: 1, windowId: 1, index: 0, url: 'https://c.example.com', active: true, title: 'C' }];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  mock.storageData.capabilities = { swapIntoPopupWindow: false };

  const bg = await loadBackground(mock);
  await bg.runFastShare();

  const created = windows.find((w) => w.id !== 1);
  assert.equal(created.type, 'normal', 'no popup-type attempt is even made once the fact is known');
  assert.equal(created.titlePreface, '\u{1F3AF} SHARING — ', 'the normal-window fallback is still marked');
});

// ---------------------------------------------------------------------------
// S3 — presenter continuity (AC-221/222)
// ---------------------------------------------------------------------------

test('background.js integration: S3 share-end continuity', async (t) => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' },
    { id: 2, windowId: 2, index: 0, url: 'https://b.example.com', active: false, title: 'B' },
    { id: 3, windowId: 3, index: 0, url: 'https://meet.google.com/xyz', active: false, title: 'Meet', lastAccessed: 5000 },
  ];
  const windows = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  // Present A to the meeting, then go live, then swap B in.
  await bg.runFastShare();
  const hostedWindowId = Number(Object.keys(mock.storageData.promotions)[0]);
  assert.equal(mock.storageData.presentSession.meetingTabId, 3, 'sanity: attributed to the meeting tab');

  tabs[0].sharingState = { screen: 'Window' };
  tabs[0].active = false;
  tabs[1].active = true;
  await bg.runFastShare();
  assert.equal(tabs[1].windowId, hostedWindowId, 'sanity: B is now the hosted, live tab');

  // The share ends.
  tabs[1].sharingState = undefined;
  await bg.handleSharingChange(tabs[1]);

  await t.test('share end restores all involved tabs', () => {
    assert.equal(tabs[0].windowId, 1, 'A (swapped out earlier) is back home');
    assert.equal(tabs[0].index, 0);
    assert.equal(tabs[1].windowId, 2, 'B (hosted when the share ended) is back home');
    assert.equal(tabs[1].index, 0);
    assert.deepEqual(mock.storageData.promotions, {}, 'no orphaned promotion bookkeeping');
    assert.equal(windows.some((w) => w.id === hostedWindowId), false, 'the promoted window is closed');
  });

  await t.test('share end returns focus to the meeting', () => {
    assert.equal(tabs[2].active, true, 'the attributed meeting tab is focused');
    assert.equal(focusLogTail(mock), tabs[2].windowId);
    assert.equal(mock.storageData.presentSession, null, 'the session is cleared');
  });
});

test('background.js integration: share-end continuity respects the auto-return-to-meeting=false setting', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' },
    { id: 2, windowId: 2, index: 0, url: 'https://meet.google.com/xyz', active: false, title: 'Meet', lastAccessed: 1 },
  ];
  const windows = [{ id: 1 }, { id: 2 }];
  const mock = createMockBrowser({ tabs, windows });
  mock.storageData.settings = { autoReturnToMeeting: false };
  const bg = await loadBackground(mock);

  await bg.runFastShare();
  // The initial present-to-meeting focus already happened (S1 behaviour,
  // unaffected by this toggle) — simulate the user having since switched
  // away from the meeting tab, then end the share.
  tabs[1].active = false;
  const focusCallsBeforeShareEnd = mock.focusLog.length;

  tabs[0].sharingState = undefined;
  await bg.handleSharingChange(tabs[0]);

  assert.equal(tabs[1].active, false, 'the meeting tab is not force-focused when the toggle is off');
  assert.equal(mock.focusLog.length, focusCallsBeforeShareEnd, 'no additional focus call was made at share-end');
  assert.equal(mock.storageData.presentSession, null, 'the session is still cleared either way');
});

test('background.js integration: CF-3 re-invoking fast-share on an already-promoted (not-yet-live) tab just refocuses it', async () => {
  const tabs = [{ id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' }];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare();
  assert.equal(windows.length, 2, 'sanity: one promotion window created');

  await bg.runFastShare();

  assert.equal(windows.length, 2, 'no second window was created on re-invocation');
  assert.equal(focusLogTail(mock), tabs[0].windowId, 'the existing promotion window is refocused instead');
});

// ---------------------------------------------------------------------------
// S5 — legacy migration (AC-241)
// ---------------------------------------------------------------------------

test('background.js integration: wake migration drops legacy origins', async () => {
  const tabs = [];
  const windows = [];
  const mock = createMockBrowser({ tabs, windows });
  mock.storageData.origins = { 'meet.google.com': { shape: 'window', observedKind: 'Window', lastUsed: 1 } };

  await loadBackground(mock);

  assert.equal('origins' in mock.storageData, false);
});

test('background.js integration: wake migration is a no-op when there is no legacy origins key', async () => {
  const mock = createMockBrowser({ tabs: [], windows: [] });
  await loadBackground(mock);
  assert.equal('origins' in mock.storageData, false);
});

// ---------------------------------------------------------------------------
// Reconciliation (AC-C3, carried) + honest Stop injection (AC-223 wiring)
// ---------------------------------------------------------------------------

test('background.js integration: reconcileOnWake drops promotions whose window no longer exists', async () => {
  const mock = createMockBrowser({ tabs: [{ id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' }], windows: [{ id: 1 }] });
  mock.storageData.promotions = {
    '1': { hostedTabId: 1, originWindowId: 1, originIndex: 0, originalTitle: null, swappedOut: [] }, // live window id 1
    '777': { hostedTabId: 2, originWindowId: 1, originIndex: 1, originalTitle: null, swappedOut: [] }, // stale
  };

  const bg = await loadBackground(mock);
  await bg.reconcileOnWake();

  assert.deepEqual(Object.keys(mock.storageData.promotions), ['1']);
});

test('background.js integration: windows.onRemoved cleans up a promotion if the popup window is closed directly', async () => {
  const mock = createMockBrowser({ tabs: [], windows: [] });
  await loadBackground(mock);
  mock.storageData.promotions = {
    '999': { hostedTabId: 42, originWindowId: 1, originIndex: 0, originalTitle: null, swappedOut: [] },
  };
  assert.equal(mock.onRemovedListeners.length, 1);

  await mock.onRemovedListeners[0](999);

  assert.deepEqual(mock.storageData.promotions, {}, 'orphaned entry removed');
});

test('background.js integration: stopMeetPresenting injects a click of Meet’s stop control', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://meet.google.com/live', sharingState: { screen: 'Window' }, active: true, title: 'Meet' },
  ];
  const mock = createMockBrowser({ tabs, windows: [{ id: 1 }] });
  await loadBackground(mock);
  assert.equal(mock.onMessageListeners.length, 1);

  let stopClicks = 0;
  tabs[0].domFixture = [
    {
      getAttribute: (n) => (n === 'aria-label' ? 'Stop presenting' : null),
      textContent: '',
      click: () => {
        stopClicks += 1;
      },
    },
  ];

  const res = await mock.onMessageListeners[0]({ type: 'stopMeetPresenting', tabId: 1 });
  assert.deepEqual(res, { clicked: true });
  assert.equal(stopClicks, 1);
});

test('background.js integration: stopMeetPresenting reports honestly when the control is missing (AC-223 wiring)', async () => {
  const tabs = [
    {
      id: 1,
      windowId: 1,
      index: 0,
      url: 'https://meet.google.com/live',
      sharingState: { screen: 'Window' },
      active: true,
      title: 'Meet',
      domFixture: [],
    },
  ];
  const mock = createMockBrowser({ tabs, windows: [{ id: 1 }] });
  await loadBackground(mock);

  const res = await mock.onMessageListeners[0]({ type: 'stopMeetPresenting', tabId: 1 });
  assert.deepEqual(res, { clicked: false, reason: 'stop-control-not-found' });
});

// ---------------------------------------------------------------------------
// v3 S1 — presenter sidebar cockpit (AC-303/304/306/307)
// ---------------------------------------------------------------------------

test('background.js integration: present opens the sidebar within the gesture', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://slides.example.com/deck', active: true, title: 'My Deck' },
    { id: 2, windowId: 2, index: 0, url: 'https://meet.google.com/abc-defg', active: false, title: 'Meet', lastAccessed: 1000 },
  ];
  const windows = [{ id: 1 }, { id: 2 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare();

  // AC-303: sidebarAction.open() is called as part of the very same
  // present/stage gesture handler this call chain represents.
  assert.equal(mock.sidebarOpenCalls.length, 1);
});

test('background.js integration: stage-only alone also opens the cockpit (Present/Stage is one gesture)', async () => {
  const tabs = [{ id: 1, windowId: 1, index: 0, url: 'https://slides.example.com/deck', active: true, title: 'My Deck' }];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare();

  assert.equal(mock.sidebarOpenCalls.length, 1);
});

test('background.js integration: cockpit opens in the meeting window', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://slides.example.com/deck', active: true, title: 'My Deck' },
    { id: 2, windowId: 2, index: 0, url: 'https://meet.google.com/abc-defg', active: false, title: 'Meet', lastAccessed: 1000 },
  ];
  const windows = [{ id: 1 }, { id: 2 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare();

  // AC-306: the window focused right before the sidebar opened is the
  // MEETING window (2) — never the newly-created, chrome-stripped promoted
  // window, which cannot host a sidebar at all (PF-7).
  const promotedWindowId = Number(Object.keys(mock.storageData.promotions)[0]);
  assert.notEqual(focusLogTail(mock), promotedWindowId);
  assert.equal(focusLogTail(mock), tabs[1].windowId, "the meeting tab's window was focused when the sidebar opened");
  assert.equal(mock.sidebarOpenCalls.length, 1);
});

test('background.js integration: no gestureless sidebar open', async () => {
  // AC-304: a sharingState reaction (share-end continuity) has no user
  // gesture to spend and must never open the sidebar.
  const tabs = [{ id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A', sharingState: { screen: 'Window' } }];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  mock.storageData.promotions = { '1': { hostedTabId: 1, originWindowId: 1, originIndex: 0, originalTitle: null, swappedOut: [] } };
  const bg = await loadBackground(mock);

  tabs[0].sharingState = undefined;
  await bg.handleSharingChange(tabs[0]);

  assert.equal(mock.sidebarOpenCalls.length, 0, 'share-end continuity never opens the sidebar');
});

test('background.js integration: PF-6 false degrades cockpit to popup-only with badge nudge', async () => {
  const tabs = [{ id: 1, windowId: 1, index: 0, url: 'https://slides.example.com/deck', active: true, title: 'My Deck' }];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  mock.control.failSidebarOpen = true;
  const bg = await loadBackground(mock);

  await bg.runFastShare();

  assert.equal(mock.sidebarOpenCalls.length, 1, 'the open was attempted');
  assert.equal(mock.storageData.cockpitNudge, true, 'the nudge flag is recorded — never silently pretend it opened');
  assert.equal(mock.actionState.badgeText, '!', 'a badge nudge flashes');
  assert.match(mock.actionState.title, /cockpit/i);

  // The manual retry (popup's "Open cockpit" nudge button) clears the flag
  // on a subsequent success.
  mock.control.failSidebarOpen = false;
  await mock.onMessageListeners[0]({ type: 'openCockpit' });
  assert.equal(mock.storageData.cockpitNudge, false);
});

// ---------------------------------------------------------------------------
// Bug fix regression: "Present this tab to your meeting" did nothing when
// clicked in the sidebar cockpit (H1 semantic + H2 permission, confirmed
// compounding; plus a third, more direct cause — sidebar.js's click handler
// had no case at all for these action ids, a no-op by construction).
// runSidebarPresent is the fix for H1/H2; the sidebar-side switch-case fix
// itself is covered separately by test/entrypoints.test.js's static wiring
// check (same bug class as that file's other checks).
// ---------------------------------------------------------------------------

test('background.js integration: sidebar present picks a content tab from another window and presents it', async () => {
  const tabs = [
    // The meeting window's own active tab — this is what a naive re-use of
    // runFastShare's "active tab of the invoking window" would have picked
    // (H1's confirmed bug: it's a meeting host, so it would always route to
    // guidance and never actually present anything).
    { id: 1, windowId: 10, index: 0, url: 'https://meet.google.com/xyz', active: true, title: 'Meet', lastAccessed: 1 },
    // A stale, long-untouched tab in a THIRD window — recency must win over
    // this, not just "any other window".
    { id: 2, windowId: 11, index: 0, url: 'https://stale.example.com', active: true, title: 'Stale', lastAccessed: 100 },
    // The tab the user actually wants to present: most recently used,
    // in a window that is NOT the meeting window.
    { id: 3, windowId: 12, index: 0, url: 'https://slides.example.com/deck', active: true, title: 'My Deck', lastAccessed: 9999 },
  ];
  const windows = [{ id: 10 }, { id: 11 }, { id: 12 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runSidebarPresent();

  const promo = Object.values(mock.storageData.promotions);
  assert.equal(promo.length, 1, 'exactly one promotion recorded');
  assert.equal(promo[0].hostedTabId, 3, 'the most-recently-used eligible tab was picked, not the meeting tab nor the stale one');
  assert.notEqual(tabs[2].windowId, 12, 'the picked tab was adopted into a new dedicated window');
  assert.equal(tabs[0].windowId, 10, 'the meeting tab itself was never touched');

  assert.ok(mock.storageData.presentSession, 'attributed to the meeting tab, since a meeting is open');
  assert.equal(mock.storageData.presentSession.meetingTabId, 1);
});

// ---------------------------------------------------------------------------
// Bug fix #3 regression: the round-1 fix above excluded the ENTIRE invoking
// (meeting) window, on the assumption the meeting always lives in a
// dedicated window. In the common single-window setup (Meet tab + content
// tabs sharing one window), that left zero candidates and the sidebar always
// showed the honest-null notice. These two tests cover exactly that reported
// scenario, in both variants (content tab active vs. sitting on the Meet tab
// itself), plus the genuinely-empty case stays the honest notice.
// ---------------------------------------------------------------------------

test('background.js integration: sidebar present — single window, content tab active (tier 1)', async () => {
  const tabs = [
    { id: 1, windowId: 10, index: 0, url: 'https://meet.google.com/xyz', active: false, title: 'Meet', lastAccessed: 1 },
    { id: 2, windowId: 10, index: 1, url: 'https://slides.example.com/deck', active: true, title: 'My Deck', lastAccessed: 500 },
  ];
  const windows = [{ id: 10 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runSidebarPresent();

  const promo = Object.values(mock.storageData.promotions);
  assert.equal(promo.length, 1, 'the active content tab in the SAME window as the meeting was picked');
  assert.equal(promo[0].hostedTabId, 2);
  assert.ok(mock.storageData.presentSession);
  assert.equal(mock.storageData.presentSession.meetingTabId, 1);
});

test('background.js integration: sidebar present — single window, sitting ON the Meet tab (tier 2 fallback)', async () => {
  const tabs = [
    { id: 1, windowId: 10, index: 0, url: 'https://meet.google.com/xyz', active: true, title: 'Meet', lastAccessed: 999 },
    { id: 2, windowId: 10, index: 1, url: 'https://slides.example.com/deck', active: false, title: 'My Deck', lastAccessed: 500 },
  ];
  const windows = [{ id: 10 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runSidebarPresent();

  const promo = Object.values(mock.storageData.promotions);
  assert.equal(promo.length, 1, 'tier 1 excluded the Meet tab (currently active); tier 2 widened to the background content tab');
  assert.equal(promo[0].hostedTabId, 2);
});

test('background.js integration: sidebar present succeeds without any activeTab-gated data (H2)', async () => {
  // Simulates the permission reality (H2): a sidebar gesture grants no
  // activeTab, so Firefox itself would omit url/title/favIconUrl on any tab
  // the extension doesn't already hold activeTab/host permission for — the
  // candidate tab objects here simply don't carry those fields at all,
  // and captureTab (also activeTab-gated) is made to throw outright.
  const tabs = [
    { id: 1, windowId: 10, index: 0, url: 'https://meet.google.com/xyz', active: true, title: 'Meet', lastAccessed: 1 },
    { id: 2, windowId: 11, index: 0, active: true, lastAccessed: 500 }, // no url/title/favIconUrl at all
  ];
  const windows = [{ id: 10 }, { id: 11 }];
  const mock = createMockBrowser({ tabs, windows });
  mock.control.failCaptureTab = true; // captureTab genuinely cannot work here (H2)
  const bg = await loadBackground(mock);

  // The call must resolve normally — no throw, no silent no-op.
  await bg.runSidebarPresent();

  const promo = Object.values(mock.storageData.promotions);
  assert.equal(promo.length, 1, 'promotion succeeds even with zero activeTab-gated visibility into the target');
  assert.equal(promo[0].hostedTabId, 2);
  assert.equal(promo[0].originalTitle, null, 'no title was ever readable — recorded honestly as null, never guessed');

  // The window marker (titlePreface) works regardless — it never depended
  // on activeTab in the first place (the whole point of the fix).
  const promotedWindowId = tabs[1].windowId;
  const promotedWindow = windows.find((w) => w.id === promotedWindowId);
  assert.equal(promotedWindow.titlePreface, '\u{1F3AF} SHARING — ');

  // The confidence snapshot degrades honestly (AC-325) — never a fake image,
  // and no title/favicon to show either, since none was ever readable.
  assert.equal(mock.storageData.snapshot.dataUrl, null);
  assert.equal(mock.storageData.snapshot.title, null);
  assert.equal(mock.storageData.snapshot.favIconUrl, null);
});

test('background.js integration: sidebar present shows an honest notice when nothing is eligible', async () => {
  // Only the meeting window itself is open — there is nothing else to
  // present. H2's non-negotiable requirement: never a silent no-op.
  const tabs = [{ id: 1, windowId: 10, index: 0, url: 'https://meet.google.com/xyz', active: true, title: 'Meet', lastAccessed: 1 }];
  const windows = [{ id: 10 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runSidebarPresent();

  assert.deepEqual(mock.storageData.promotions ?? {}, {}, 'nothing was promoted');
  assert.ok(mock.storageData.lastNotice, 'an honest notice was recorded');
  assert.match(mock.storageData.lastNotice.reason, /nothing to present|open a content tab/i);
  assert.equal(mock.actionState.badgeText, '!', 'the failure flashes on the action badge, exactly like every other skip/failure');
});

test('background.js integration: presentFromSidebar message is wired to runSidebarPresent end to end', async () => {
  const tabs = [
    { id: 1, windowId: 10, index: 0, url: 'https://meet.google.com/xyz', active: true, title: 'Meet', lastAccessed: 1 },
    { id: 2, windowId: 11, index: 0, url: 'https://slides.example.com', active: true, title: 'My Deck', lastAccessed: 500 },
  ];
  const windows = [{ id: 10 }, { id: 11 }];
  const mock = createMockBrowser({ tabs, windows });
  await loadBackground(mock);

  await mock.onMessageListeners[0]({ type: 'presentFromSidebar' });

  const promo = Object.values(mock.storageData.promotions);
  assert.equal(promo.length, 1);
  assert.equal(promo[0].hostedTabId, 2);
});

// ---------------------------------------------------------------------------
// v3 S2 — picker coaching + confidence snapshot (AC-322/323)
// ---------------------------------------------------------------------------

test('background.js integration: promote-time snapshot captured under activeTab', async () => {
  const tabs = [
    {
      id: 1,
      windowId: 1,
      index: 0,
      url: 'https://slides.example.com/deck',
      active: true,
      title: 'My Deck',
      favIconUrl: 'https://slides.example.com/favicon.ico',
    },
  ];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare();

  assert.equal(mock.captureTabCalls.length, 1, 'captureTab is called exactly once, at promote time');
  assert.equal(mock.captureTabCalls[0].tabId, 1);
  assert.equal(mock.captureTabCalls[0].windowsCountAtCall, 1, 'captured BEFORE the new promoted window existed');

  assert.ok(mock.storageData.snapshot);
  assert.equal(mock.storageData.snapshot.dataUrl, 'data:image/jpeg;base64,FAKE');
  assert.equal(mock.storageData.snapshot.title, 'My Deck');
  assert.equal(mock.storageData.snapshot.favIconUrl, 'https://slides.example.com/favicon.ico');
});

test('background.js integration: promote-time snapshot falls back to title/favicon when captureTab fails (PF-5 false)', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://slides.example.com/deck', active: true, title: 'My Deck', favIconUrl: 'icon.ico' },
  ];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  mock.control.failCaptureTab = true;
  const bg = await loadBackground(mock);

  await bg.runFastShare();

  assert.equal(mock.storageData.snapshot.dataUrl, null, 'never a fake thumbnail');
  assert.equal(mock.storageData.snapshot.title, 'My Deck');
  assert.equal(mock.storageData.snapshot.favIconUrl, 'icon.ico');
});

test('background.js integration: coachHintRequest names the SHARING-marked window', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://slides.example.com/deck', active: true, title: 'My Deck' },
    { id: 2, windowId: 2, index: 0, url: 'https://meet.google.com/abc-defg', active: false, title: 'Meet', lastAccessed: 1000 },
  ];
  const windows = [{ id: 1 }, { id: 2 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare();

  const res = await mock.onMessageListeners[0]({ type: 'coachHintRequest' });
  // Bug fix: the hint now names the marker PREFIX itself (guaranteed
  // present verbatim via titlePreface) rather than trying to reproduce a
  // captured tab title inside Firefox's own window-title composition, which
  // this extension doesn't control — see lib/coach.js#buildHintText.
  assert.match(res.hintText, /SHARING/);
  assert.match(res.hintText, /share picker/i);
});

// ---------------------------------------------------------------------------
// v3 S4 — share deck (AC-311..316)
// ---------------------------------------------------------------------------

test('background.js integration: deck-next cycles the hosted tab forward', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' },
    { id: 2, windowId: 2, index: 0, url: 'https://b.example.com', active: false, title: 'B' },
    { id: 3, windowId: 3, index: 0, url: 'https://c.example.com', active: false, title: 'C' },
  ];
  const windows = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare(); // stage A
  const hostedWindowId = Number(Object.keys(mock.storageData.promotions)[0]);
  tabs[0].sharingState = { screen: 'Window' }; // A now live

  tabs[0].active = false;
  tabs[1].active = true;
  await mock.onMessageListeners[0]({ type: 'addToDeck' }); // register B

  tabs[1].active = false;
  tabs[2].active = true;
  await mock.onMessageListeners[0]({ type: 'addToDeck' }); // register C

  assert.equal(mock.storageData.deck.entries.length, 3, 'sanity: deck holds A, B, C');
  assert.equal(mock.storageData.deck.hostedIndex, 0, 'sanity: A is still hosted');

  const result = await mock.onMessageListeners[0]({ type: 'deckNext' });

  assert.equal(result.cycled, true);
  assert.equal(tabs[1].windowId, hostedWindowId, 'B (next after A) moved into the shared window');
  assert.equal(tabs[1].active, true);
  assert.equal(tabs[0].windowId, 1, 'A moved back home');
  assert.equal(mock.storageData.deck.hostedIndex, 1);
});

test('background.js integration: deck-prev cycles the hosted tab backward', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' },
    { id: 2, windowId: 2, index: 0, url: 'https://b.example.com', active: false, title: 'B' },
    { id: 3, windowId: 3, index: 0, url: 'https://c.example.com', active: false, title: 'C' },
  ];
  const windows = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare();
  const hostedWindowId = Number(Object.keys(mock.storageData.promotions)[0]);
  tabs[0].sharingState = { screen: 'Window' };

  tabs[0].active = false;
  tabs[1].active = true;
  await mock.onMessageListeners[0]({ type: 'addToDeck' });
  tabs[1].active = false;
  tabs[2].active = true;
  await mock.onMessageListeners[0]({ type: 'addToDeck' });

  const result = await mock.onMessageListeners[0]({ type: 'deckPrev' });

  assert.equal(result.cycled, true);
  assert.equal(tabs[2].windowId, hostedWindowId, 'C (previous, wrapping around from A) moved into the shared window');
  assert.equal(tabs[2].active, true);
  assert.equal(tabs[0].windowId, 1, 'A moved back home');
  assert.equal(mock.storageData.deck.hostedIndex, 2);
});

test('background.js integration: deck cycle failure leaves deck intact', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' },
    { id: 2, windowId: 2, index: 0, url: 'https://b.example.com', active: false, title: 'B' },
    { id: 3, windowId: 3, index: 0, url: 'https://c.example.com', active: false, title: 'C' },
  ];
  const windows = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare();
  const hostedWindowId = Number(Object.keys(mock.storageData.promotions)[0]);
  tabs[0].sharingState = { screen: 'Window' };

  tabs[0].active = false;
  tabs[1].active = true;
  await mock.onMessageListeners[0]({ type: 'addToDeck' });
  tabs[1].active = false;
  tabs[2].active = true;
  await mock.onMessageListeners[0]({ type: 'addToDeck' });

  mock.control.failMoveIntoWindowId = hostedWindowId;
  const before = JSON.parse(JSON.stringify(mock.storageData.deck));

  const result = await mock.onMessageListeners[0]({ type: 'deckNext' });

  assert.equal(result.cycled, false);
  assert.deepEqual(mock.storageData.deck, before, 'deck bookkeeping is byte-identical to before the attempt');
  assert.equal(mock.actionState.badgeText, '!', 'an honest failure notice is surfaced');
});

test('background.js integration: add appends an ordered deck entry, wired end to end (AC-311)', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' },
    { id: 2, windowId: 2, index: 0, url: 'https://b.example.com', active: false, title: 'B' },
  ];
  const windows = [{ id: 1 }, { id: 2 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare();
  tabs[0].sharingState = { screen: 'Window' };

  tabs[0].active = false;
  tabs[1].active = true;
  const res = await mock.onMessageListeners[0]({ type: 'addToDeck' });

  assert.equal(res.added, true);
  assert.equal(mock.storageData.deck.entries.length, 2, 'seeded with the hosted tab, then B');
  assert.equal(mock.storageData.deck.entries[0].tabId, 1);
  assert.equal(mock.storageData.deck.entries[1].tabId, 2);
});

test('background.js integration: wake reconciliation drops dead deck entries (AC-314 wiring)', async () => {
  const tabs = [{ id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' }];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  mock.storageData.deck = {
    entries: [
      { tabId: 1, title: 'A', favIconUrl: null, originWindowId: 1, originIndex: 0 },
      { tabId: 999, title: 'Gone', favIconUrl: null, originWindowId: 5, originIndex: 0 },
    ],
    hostedIndex: 0,
  };

  const bg = await loadBackground(mock);
  await bg.reconcileOnWake();

  assert.deepEqual(
    mock.storageData.deck.entries.map((e) => e.tabId),
    [1],
    'the entry whose tab no longer exists is dropped',
  );
});

// ---------------------------------------------------------------------------
// v3 S5 — remote tab control + Enhanced Control lifecycle (AC-331/333/334/335)
// ---------------------------------------------------------------------------

test('background.js integration: remote base actions act on the hosted tab with no permission needed', async () => {
  const tabs = [{ id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' }];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare();
  tabs[0].sharingState = { screen: 'Window' };

  const reloadRes = await mock.onMessageListeners[0]({ type: 'remoteAction', actionId: 'reload' });
  assert.equal(reloadRes.ok, true);
  assert.equal(tabs[0].reloadCount, 1);

  const zoomRes = await mock.onMessageListeners[0]({ type: 'remoteAction', actionId: 'zoom-in' });
  assert.equal(zoomRes.ok, true);
  assert.equal(tabs[0].zoom, 1.1);
});

test('background.js integration: enhanced remote actions stay locked until Enhanced Control is granted, then re-lock on revoke', async () => {
  const tabs = [{ id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' }];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare();
  tabs[0].sharingState = { screen: 'Window' };

  const lockedRes = await mock.onMessageListeners[0]({ type: 'remoteAction', actionId: 'scroll' });
  assert.equal(lockedRes.ok, false);
  assert.equal(lockedRes.reason, 'locked');

  // Simulate a granted permissions.request (permissions.onAdded firing).
  mock.permissionsOnAddedListeners[0]({ origins: ['<all_urls>'] });
  await flushMicrotasks();
  assert.equal(mock.storageData.enhancedControl, true);

  const unlockedRes = await mock.onMessageListeners[0]({ type: 'remoteAction', actionId: 'scroll' });
  assert.equal(unlockedRes.ok, true, 'AC-334: runs via scripting once granted, scoped to the hosted tab');

  // Revoke (AC-335).
  mock.permissionsOnRemovedListeners[0]({ origins: ['<all_urls>'] });
  await flushMicrotasks();
  assert.equal(mock.storageData.enhancedControl, false);

  const relockedRes = await mock.onMessageListeners[0]({ type: 'remoteAction', actionId: 'scroll' });
  assert.equal(relockedRes.ok, false, 'no capture/scripting is attempted once revoked');
});

test('background.js integration: refreshLiveThumbnail is gated by Enhanced Control (AC-326/327)', async () => {
  const tabs = [{ id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' }];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare();
  tabs[0].sharingState = { screen: 'Window' };

  const lockedRes = await mock.onMessageListeners[0]({ type: 'refreshLiveThumbnail' });
  assert.equal(lockedRes.ok, false);
  assert.equal(lockedRes.reason, 'locked');
  assert.equal(mock.captureTabCalls.some((c) => c.tabId === 1), true, 'sanity: the earlier promote-time snapshot did capture');

  mock.permissionsOnAddedListeners[0]({ origins: ['<all_urls>'] });
  await flushMicrotasks();

  const capturesBefore = mock.captureTabCalls.length;
  const grantedRes = await mock.onMessageListeners[0]({ type: 'refreshLiveThumbnail' });
  assert.equal(grantedRes.ok, true);
  assert.equal(mock.captureTabCalls.length, capturesBefore + 1, 'a NEW captureTab call happened now that it is granted');
});

// ---------------------------------------------------------------------------
// Bug fix #4 — live operator report: "ALL Remote Control buttons are dead
// clicks (base tier included), Stop presenting too." Root causes found by a
// full wiring audit (see the mission report for the complete table):
//  - lib/hud.js's live-cockpit/live-unmanaged states hardcoded `notice:
//    null`, so ANY background-recorded failure was invisible in the cockpit
//    body for the entire time a share is live (fixed: both now surface
//    `lastNotice`, tested in test/hud.test.js).
//  - Several guard-condition bails in runRemoteAction/deckCycle/addToDeck
//    never wrote `lastNotice` (or, before that, only flashed the badge
//    without persisting anything, via the OLD ad-hoc flashNotice-only
//    calls) — a working button and a silently-failing one were
//    indistinguishable. Every one of those now goes through the new
//    `surfaceNotice` helper. These tests cover every failure branch that
//    changed.
//  - sidebar.js's 'stop' handler discarded the stopMeetPresenting response
//    entirely (no stopFallbackHint ever surfaced there, unlike popup.js) —
//    fixed in sidebar.js itself; not independently unit-testable without a
//    DOM, but covered by the entrypoints wiring audit below.
// H3 (state-shape mismatch between runSidebarPresent and runFastShare) was
// investigated and NOT confirmed: both ultimately call the same
// promoteTab/presentToMeeting/swapShare functions, so promotion bookkeeping
// is byte-identical regardless of entry path. The dedicated test below
// proves this empirically rather than leaving it as an assumption.
// ---------------------------------------------------------------------------

test('background.js integration: H3 check — remote actions and stop work identically when the share was initiated via the sidebar', async () => {
  const tabs = [
    { id: 1, windowId: 10, index: 0, url: 'https://meet.google.com/xyz', active: false, title: 'Meet', lastAccessed: 1 },
    { id: 2, windowId: 10, index: 1, url: 'https://slides.example.com/deck', active: true, title: 'My Deck', lastAccessed: 500 },
  ];
  const windows = [{ id: 10 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  // Present via the SIDEBAR path (not runFastShare/runSidebarPresent's
  // toolbar/keyboard sibling) — this is exactly the operator's repro.
  await bg.runSidebarPresent();
  const hostedTab = tabs.find((t) => t.id !== 1 && t.windowId !== 10); // whichever tab got promoted
  assert.ok(hostedTab, 'sanity: the content tab was promoted');
  hostedTab.sharingState = { screen: 'Window' }; // now live

  const reloadRes = await mock.onMessageListeners[0]({ type: 'remoteAction', actionId: 'reload' });
  assert.equal(reloadRes.ok, true, 'remote base action resolves the hosted tab correctly from a sidebar-initiated share');
  assert.equal(hostedTab.reloadCount, 1);

  const zoomRes = await mock.onMessageListeners[0]({ type: 'remoteAction', actionId: 'zoom-in' });
  assert.equal(zoomRes.ok, true);
  assert.equal(hostedTab.zoom, 1.1);

  hostedTab.domFixture = [
    {
      getAttribute: (n) => (n === 'aria-label' ? 'Stop presenting' : null),
      textContent: '',
      click: () => {
        hostedTab.stopClicked = true;
      },
    },
  ];
  // Stop-presenting targets the ACTUAL sharing tab, whatever it is — for a
  // TabRelay-managed share that's the hosted content tab, never the Meet tab
  // (see the mission report's H1/H2/H3 write-up for why "Stop" can never
  // really work via Meet-DOM injection against a window-capture share; this
  // just confirms the injection call itself reaches the right tab id).
  const stopRes = await mock.onMessageListeners[0]({ type: 'stopMeetPresenting', tabId: hostedTab.id });
  assert.equal(stopRes.clicked, true);
  assert.ok(hostedTab.stopClicked);
});

// ---------------------------------------------------------------------------
// MAKER MISSION fix — live operator report (split-brain): "the sidebar
// cockpit renders the LIVE state (remote controls, deck strip visible), but
// clicking Remote Control surfaces 'Nothing is being presented right now.'"
//
// Confirmed root cause (see lib/liveShare.js's own header for the full
// write-up): Firefox sets `tabs.Tab.sharingState.screen` on the tab that
// CALLS getDisplayMedia() — for a genuine present-to-meeting share, that's
// the MEET tab (since "Present now" lives on Meet's own page), never the
// passively-displayed hosted tab living in its own dedicated 🎯 window.
// Every guard below used to resolve "is there a live, TabRelay-managed
// share" by checking whether some SHARING tab's id equalled a promotion's
// `hostedTabId` directly — a criterion that can never hold for this exact,
// real production shape. These tests set `sharingState` on the MEET tab —
// never the hosted one — exactly reproducing the live symptom, and assert
// every one of the affected call sites now resolves and acts correctly via
// the single `lib/liveShare.js#resolveLiveShare` resolver.
// ---------------------------------------------------------------------------

test('background.js integration: BUG FIX (split-brain) — remote action resolves the hosted tab when the MEET tab, not the hosted tab, carries sharingState', async (t) => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://slides.example.com/deck', active: true, title: 'My Deck' },
    { id: 2, windowId: 2, index: 0, url: 'https://meet.google.com/abc-defg', active: false, title: 'Meet', lastAccessed: 1000 },
  ];
  const windows = [{ id: 1 }, { id: 2 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare(); // presents the content tab (1) to the meeting (2)
  assert.equal(mock.storageData.presentSession.meetingTabId, 2, 'sanity: attributed to the Meet tab');
  assert.equal(Object.values(mock.storageData.promotions)[0].hostedTabId, 1, 'sanity: the CONTENT tab is hosted');

  // The user picks the 🎯 window in Firefox's native picker from inside
  // Meet. Firefox marks the CALLING tab (Meet, id 2) as sharing — the hosted
  // tab (id 1) carries no sharingState at all, matching the live symptom.
  tabs[1].sharingState = { screen: 'Window' };

  await t.test('remote base action lands on the hosted tab, never the Meet tab', async () => {
    const res = await mock.onMessageListeners[0]({ type: 'remoteAction', actionId: 'reload' });
    assert.equal(res.ok, true, 'the remote-action guard resolves the live, TabRelay-managed share');
    assert.equal(tabs[0].reloadCount, 1, 'the reload landed on the HOSTED tab');
    assert.equal(tabs[1].reloadCount ?? 0, 0, 'the Meet tab itself is never touched');
  });

  await t.test('refreshLiveThumbnail (Enhanced Control) also resolves the hosted tab', async () => {
    mock.permissionsOnAddedListeners[0]({ origins: ['<all_urls>'] });
    await flushMicrotasks();
    const capturesBefore = mock.captureTabCalls.length;
    const res = await mock.onMessageListeners[0]({ type: 'refreshLiveThumbnail' });
    assert.equal(res.ok, true);
    assert.equal(mock.captureTabCalls.length, capturesBefore + 1);
    assert.equal(mock.captureTabCalls[mock.captureTabCalls.length - 1].tabId, 1, 'captured the hosted tab, not the Meet tab');
  });
});

test('background.js integration: BUG FIX (split-brain) — deck cycle (add + next) resolves the same live share', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://slides.example.com/deck', active: true, title: 'My Deck' },
    { id: 2, windowId: 2, index: 0, url: 'https://meet.google.com/abc-defg', active: false, title: 'Meet', lastAccessed: 1000 },
    { id: 3, windowId: 3, index: 0, url: 'https://c.example.com', active: false, title: 'C' },
  ];
  const windows = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare();
  const hostedWindowId = Number(Object.keys(mock.storageData.promotions)[0]);
  tabs[1].sharingState = { screen: 'Window' }; // the Meet tab is the one Firefox marks

  // present-to-meeting focused the Meet tab (tabs[1].active is now true) —
  // switch the "active" tab to C so addToDeck's own active-tab lookup picks
  // it up, same as a real user tabbing away from the meeting.
  tabs[0].active = false;
  tabs[1].active = false;
  tabs[2].active = true;
  const added = await mock.onMessageListeners[0]({ type: 'addToDeck' });
  assert.equal(added.added, true, 'addToDeck resolves the live share via the meeting-tab route');
  assert.equal(mock.storageData.deck.entries.length, 2, 'seeded with the hosted tab, then C');

  const cycled = await mock.onMessageListeners[0]({ type: 'deckNext' });
  assert.equal(cycled.cycled, true);
  assert.equal(tabs[2].windowId, hostedWindowId, 'C (next) swapped into the shared window');
  assert.equal(tabs[0].windowId, 1, 'the originally-hosted tab (the deck, A) glided home');
  assert.equal(tabs[1].windowId, 2, 'the Meet tab is never moved by a swap/cycle');
  assert.equal(mock.storageData.promotions[String(hostedWindowId)].hostedTabId, 3, 'the promotion now hosts C');
});

test('background.js integration: BUG FIX (split-brain) — stop-presenting targets the actual (Meet) sharing tab', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://slides.example.com/deck', active: true, title: 'My Deck' },
    { id: 2, windowId: 2, index: 0, url: 'https://meet.google.com/abc-defg', active: false, title: 'Meet', lastAccessed: 1000 },
  ];
  const windows = [{ id: 1 }, { id: 2 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare();
  tabs[1].sharingState = { screen: 'Window' };
  tabs[1].domFixture = [
    {
      getAttribute: (n) => (n === 'aria-label' ? 'Stop presenting' : null),
      textContent: '',
      click: () => {
        tabs[1].stopClicked = true;
      },
    },
  ];

  // This is the tabId the fixed sidebar.js/popup.js now send — resolveLiveShare's
  // own `sharingTab` (the Meet tab), not the hosted tab, since Meet's own
  // "Stop presenting" DOM control only ever exists on Meet's own page.
  const res = await mock.onMessageListeners[0]({ type: 'stopMeetPresenting', tabId: tabs[1].id });
  assert.equal(res.clicked, true);
  assert.ok(tabs[1].stopClicked);
});

test('background.js integration: BUG FIX (split-brain) — share-end continuity fires when the MEET tab (not the hosted tab) stops sharing', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://slides.example.com/deck', active: true, title: 'My Deck' },
    { id: 2, windowId: 2, index: 0, url: 'https://meet.google.com/abc-defg', active: false, title: 'Meet', lastAccessed: 1000 },
  ];
  const windows = [{ id: 1 }, { id: 2 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare();
  const hostedWindowId = Number(Object.keys(mock.storageData.promotions)[0]);
  tabs[1].sharingState = { screen: 'Window' };
  tabs[1].active = false;

  // The call ends — Firefox clears sharingState on the Meet tab, never
  // having set it on the hosted tab in the first place.
  tabs[1].sharingState = undefined;
  await bg.handleSharingChange(tabs[1]);

  assert.equal(tabs[0].windowId, 1, 'the hosted tab was restored home');
  assert.deepEqual(mock.storageData.promotions, {}, 'no orphaned promotion bookkeeping');
  assert.equal(windows.some((w) => w.id === hostedWindowId), false, 'the promoted window is closed');
  assert.equal(tabs[1].active, true, 'the meeting tab is refocused (S3 continuity)');
  assert.equal(mock.storageData.presentSession, null, 'the session is cleared');
});

test('background.js integration: runRemoteAction surfaces an honest notice when locked (Enhanced Control not granted)', async () => {
  const tabs = [{ id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' }];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare();
  tabs[0].sharingState = { screen: 'Window' };

  const res = await mock.onMessageListeners[0]({ type: 'remoteAction', actionId: 'scroll' });
  assert.equal(res.ok, false);
  assert.ok(mock.storageData.lastNotice, 'a bail with no effect must still leave a visible notice');
  assert.match(mock.storageData.lastNotice.reason, /enhanced control/i);
  assert.equal(mock.actionState.badgeText, '!');
});

test('background.js integration: runRemoteAction surfaces an honest notice when nothing is hosted', async () => {
  const tabs = [{ id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' }];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  await loadBackground(mock);
  // No share staged/live at all.

  const res = await mock.onMessageListeners[0]({ type: 'remoteAction', actionId: 'reload' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'no-hosted-tab');
  assert.ok(mock.storageData.lastNotice);
  assert.match(mock.storageData.lastNotice.reason, /nothing is being presented/i);
  assert.equal(mock.actionState.badgeText, '!');
});

test('background.js integration: runRemoteAction surfaces an honest notice when the API call itself throws', async () => {
  const tabs = [{ id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' }];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare();
  tabs[0].sharingState = { screen: 'Window' };
  mock.permissionsOnAddedListeners[0]({ origins: ['<all_urls>'] });
  await flushMicrotasks();

  // Force the enhanced action's own scripting call to throw.
  const originalExecuteScript = mock.browser.scripting.executeScript;
  mock.browser.scripting.executeScript = async () => {
    throw new Error('injection rejected');
  };
  try {
    const res = await mock.onMessageListeners[0]({ type: 'remoteAction', actionId: 'scroll' });
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'action-failed');
    assert.ok(mock.storageData.lastNotice);
    assert.match(mock.storageData.lastNotice.reason, /didn’t go through/);
    assert.equal(mock.actionState.badgeText, '!');
  } finally {
    mock.browser.scripting.executeScript = originalExecuteScript;
  }
});

test('background.js integration: deckCycle surfaces an honest notice for every silent failure branch', async () => {
  const tabs = [{ id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' }];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  // 1. no-live-share: nothing staged at all yet.
  let res = await mock.onMessageListeners[0]({ type: 'deckNext' });
  assert.equal(res.cycled, false);
  assert.equal(res.reason, 'no-live-share');
  assert.ok(mock.storageData.lastNotice);
  assert.match(mock.storageData.lastNotice.reason, /nothing is live to cycle/i);
  assert.equal(mock.actionState.badgeText, '!');

  // 2. deck-too-small: a live share exists, but no deck (or a 1-entry deck).
  await bg.runFastShare();
  tabs[0].sharingState = { screen: 'Window' };
  res = await mock.onMessageListeners[0]({ type: 'deckNext' });
  assert.equal(res.cycled, false);
  assert.equal(res.reason, 'deck-too-small');
  assert.match(mock.storageData.lastNotice.reason, /add another tab/i);
  assert.equal(mock.actionState.badgeText, '!');

  // 3. target-tab-gone: a 2-entry deck whose target tab id no longer exists.
  mock.storageData.deck = {
    entries: [
      { tabId: tabs[0].id, title: 'A', favIconUrl: null, originWindowId: 1, originIndex: 0 },
      { tabId: 999, title: 'Gone', favIconUrl: null, originWindowId: 1, originIndex: 1 },
    ],
    hostedIndex: 0,
  };
  res = await mock.onMessageListeners[0]({ type: 'deckNext' });
  assert.equal(res.cycled, false);
  assert.equal(res.reason, 'target-tab-gone');
  assert.match(mock.storageData.lastNotice.reason, /no longer exists/i);
  assert.equal(mock.actionState.badgeText, '!');
});

test('background.js integration: addToDeck surfaces an honest notice for every silent failure branch', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' },
    { id: 2, windowId: 2, index: 0, url: 'https://b.example.com', active: false, title: 'B' },
  ];
  const windows = [{ id: 1 }, { id: 2 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  // 1. no-live-share.
  let res = await mock.onMessageListeners[0]({ type: 'addToDeck' });
  assert.equal(res.added, false);
  assert.equal(res.reason, 'no-live-share');
  assert.ok(mock.storageData.lastNotice);
  assert.match(mock.storageData.lastNotice.reason, /nothing is live/i);
  assert.equal(mock.actionState.badgeText, '!');

  // 2. already-in-deck.
  await bg.runFastShare();
  tabs[0].sharingState = { screen: 'Window' };
  tabs[0].active = false;
  tabs[1].active = true;
  res = await mock.onMessageListeners[0]({ type: 'addToDeck' }); // adds tab B
  assert.equal(res.added, true);
  res = await mock.onMessageListeners[0]({ type: 'addToDeck' }); // B again
  assert.equal(res.added, false);
  assert.equal(res.reason, 'already-in-deck');
  assert.match(mock.storageData.lastNotice.reason, /already in the deck/i);
  assert.equal(mock.actionState.badgeText, '!');
});

// ---------------------------------------------------------------------------
// tabrelay-preshare-picker — Track P1: explicit pick routing (AC-361..366,
// 396). The sidebar renderer computes the candidate list and sends the
// tabId the user actually clicked as a `presentTab` message — distinct from
// `presentFromSidebar` (the auto-pick fallback, still covered above).
// ---------------------------------------------------------------------------

test('presentTab presents the chosen tab to the meeting', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://slides.example.com/deck-1', active: true, title: 'My Deck', lastAccessed: 500 },
    { id: 2, windowId: 1, index: 1, url: 'https://other.example.com', active: false, title: 'Other', lastAccessed: 100 },
    { id: 3, windowId: 2, index: 0, url: 'https://meet.google.com/abc-defg', active: false, title: 'Meet', lastAccessed: 1000 },
  ];
  const windows = [{ id: 1 }, { id: 2 }];
  const mock = createMockBrowser({ tabs, windows });
  await loadBackground(mock);

  // The user picked the SECOND candidate (id 2) — proving the explicit
  // tabId the message carries, not whatever auto-pick would recompute, is
  // what actually gets promoted.
  await mock.onMessageListeners[0]({ type: 'presentTab', tabId: 2 });

  const promo = Object.values(mock.storageData.promotions);
  assert.equal(promo.length, 1, 'exactly one promotion recorded');
  assert.equal(promo[0].hostedTabId, 2);
  assert.ok(mock.storageData.presentSession, 'attributed to the meeting tab, since a meeting is open');
  assert.equal(mock.storageData.presentSession.meetingTabId, 3);
});

test('presentTab stages the chosen tab', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://slides.example.com/deck', active: true, title: 'My Deck', lastAccessed: 500 },
  ];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  await loadBackground(mock);

  await mock.onMessageListeners[0]({ type: 'presentTab', tabId: 1 });

  const promo = Object.values(mock.storageData.promotions);
  assert.equal(promo.length, 1);
  assert.equal(promo[0].hostedTabId, 1);
  assert.ok(mock.storageData.lastNotice, 'a notice is recorded for the sidebar to surface');
  assert.match(mock.storageData.lastNotice.reason, /stag/i);
});

test('presentTab while live swaps rather than double-promoting', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' },
    { id: 2, windowId: 2, index: 0, url: 'https://b.example.com', active: false, title: 'B' },
  ];
  const windows = [{ id: 1 }, { id: 2 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await bg.runFastShare(); // stage A (no meeting open — swap mechanics don't need one)
  const hostedWindowId = Number(Object.keys(mock.storageData.promotions)[0]);
  tabs[0].sharingState = { screen: 'Window' }; // A is now live

  await mock.onMessageListeners[0]({ type: 'presentTab', tabId: 2 });

  assert.equal(Object.keys(mock.storageData.promotions).length, 1, 'still exactly one promotion — no second window created');
  assert.equal(tabs[1].windowId, hostedWindowId, 'B moved into the ALREADY-shared window');
  assert.equal(mock.storageData.promotions[String(hostedWindowId)].hostedTabId, 2);
  assert.equal(tabs[0].windowId, 1, 'A (previously hosted) glided home');
});

test('presentTab on a rejected tab lookup surfaces a notice', async () => {
  const tabs = [{ id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' }];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  await loadBackground(mock);

  await mock.onMessageListeners[0]({ type: 'presentTab', tabId: 999 }); // no such tab in this fixture

  assert.deepEqual(mock.storageData.promotions ?? {}, {}, 'nothing was promoted');
  assert.ok(mock.storageData.lastNotice, 'an honest notice was recorded');
  assert.match(mock.storageData.lastNotice.reason, /no longer available/i);
  assert.equal(mock.actionState.badgeText, '!', 'the failure flashes on the action badge like every other skip');
});

test('presentTab re-validates the target against fresh exclusions', async (t) => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://meet.google.com/xyz', active: false, title: 'Meet', lastAccessed: 1 },
    { id: 2, windowId: 2, index: 0, url: 'https://content.example.com', active: true, title: 'Content', lastAccessed: 500 },
  ];
  const windows = [{ id: 1 }, { id: 2 }];
  const mock = createMockBrowser({ tabs, windows });
  const bg = await loadBackground(mock);

  await t.test('a tab that has become a meeting-host tab since the list was rendered is skipped', async () => {
    await mock.onMessageListeners[0]({ type: 'presentTab', tabId: 1 }); // now a meeting tab
    assert.deepEqual(mock.storageData.promotions ?? {}, {}, 'the meeting tab is never promoted');
    assert.ok(mock.storageData.lastNotice);
    assert.match(mock.storageData.lastNotice.reason, /no longer available/i);
  });

  await t.test('a tab that has become an already-promoted tab since the list was rendered is skipped', async () => {
    await bg.runFastShare(); // promotes tab 2 (the currently-active content tab)
    const promotedTabId = Object.values(mock.storageData.promotions)[0].hostedTabId;

    await mock.onMessageListeners[0]({ type: 'presentTab', tabId: promotedTabId });

    assert.equal(Object.keys(mock.storageData.promotions).length, 1, 'no second promotion was created');
    assert.ok(mock.storageData.lastNotice);
    assert.match(mock.storageData.lastNotice.reason, /no longer available/i);
  });
});

test('presentTab never opens the sidebar', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://slides.example.com/deck', active: true, title: 'My Deck' },
    { id: 2, windowId: 2, index: 0, url: 'https://meet.google.com/abc-defg', active: false, title: 'Meet', lastAccessed: 1000 },
  ];
  const windows = [{ id: 1 }, { id: 2 }];
  const mock = createMockBrowser({ tabs, windows });
  await loadBackground(mock);

  await mock.onMessageListeners[0]({ type: 'presentTab', tabId: 1 });

  // AC-396: this gesture originated INSIDE the already-open sidebar — never
  // a gestureless sidebar open, exactly like presentFromSidebar/runSidebarPresent.
  assert.equal(mock.sidebarOpenCalls.length, 0);
});

// ---------------------------------------------------------------------------
// tabrelay-preshare-picker — Track P3 (background half): thumbnail refresh
// gate + throttle wiring (AC-382/385).
// ---------------------------------------------------------------------------

test('picker thumbnail refresh issues no captureTab without the grant', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' },
    { id: 2, windowId: 2, index: 0, url: 'https://b.example.com', active: false, title: 'B' },
  ];
  const windows = [{ id: 1 }, { id: 2 }];
  const mock = createMockBrowser({ tabs, windows });
  await loadBackground(mock);

  const before = mock.captureTabCalls.length;
  const res = await mock.onMessageListeners[0]({ type: 'refreshPickerThumbnails', tabIds: [1, 2] });

  assert.equal(mock.captureTabCalls.length, before, 'no captureTab call is issued for any candidate tab');
  assert.deepEqual(res, {}, 'an honest empty result, never a thrown error');
});

test('picker thumbnail refresh calls captureTab exactly once per throttle-admitted candidate under Enhanced Control', async () => {
  // Critic's remediation note: one small integration assertion beyond
  // AC-382 — under the grant, when the throttle admits N candidates the
  // background issues exactly N captureTab calls (closes the
  // throttle-wiring loop between shouldCaptureThumbnail and the actual
  // browser.tabs.captureTab call site).
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://a.example.com', active: true, title: 'A' },
    { id: 2, windowId: 2, index: 0, url: 'https://b.example.com', active: false, title: 'B' },
    { id: 3, windowId: 3, index: 0, url: 'https://c.example.com', active: false, title: 'C' },
  ];
  const windows = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const mock = createMockBrowser({ tabs, windows });
  await loadBackground(mock);

  mock.permissionsOnAddedListeners[0]({ origins: ['<all_urls>'] });
  await flushMicrotasks();

  const before = mock.captureTabCalls.length;
  const res = await mock.onMessageListeners[0]({ type: 'refreshPickerThumbnails', tabIds: [1, 2, 3] });

  assert.equal(mock.captureTabCalls.length - before, 3, 'exactly one captureTab call per throttle-admitted candidate');
  assert.equal(Object.keys(res).length, 3);
  assert.equal(res[1], 'data:image/jpeg;base64,FAKE');
});
