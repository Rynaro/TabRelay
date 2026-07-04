// test/background.integration.test.js — thin-wiring smoke test for
// background.js against a minimal hand-rolled `browser.*` mock (no extra
// deps, per the "mock browser.* minimally where needed" guidance). Pure
// decision logic is already exhaustively covered under extension/lib/*
// (see origin/promotability/launcher/shape/promotions/sharing .test.js);
// this file only exercises that background.js *wires that logic to the
// right browser.* calls*, end to end, for the primary AC-A1/AC-B2/AC-C1/
// AC-C3 flow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function createMockBrowser({ tabs, windows }) {
  const onRemovedListeners = [];
  const onUpdatedListeners = [];
  const onClickedListeners = [];
  const onCommandListeners = [];
  const onMessageListeners = [];
  const storageData = {};
  let nextWindowId = 500;
  const actionState = { badgeText: '', title: '', popup: '' };

  const browser = {
    storage: {
      local: {
        async get(defaults) {
          const out = {};
          for (const k of Object.keys(defaults)) {
            out[k] = k in storageData ? storageData[k] : defaults[k];
          }
          return out;
        },
        async set(patch) {
          Object.assign(storageData, patch);
        },
      },
    },
    tabs: {
      async query(query = {}) {
        return tabs.filter((t) => {
          if (query.active !== undefined && t.active !== query.active) return false;
          return true;
        });
      },
      async update(tabId, props) {
        const t = tabs.find((x) => x.id === tabId);
        if (t) Object.assign(t, props);
      },
      async move(tabId, { windowId, index }) {
        const t = tabs.find((x) => x.id === tabId);
        if (t) Object.assign(t, { windowId, index });
      },
      onUpdated: {
        addListener(fn) {
          onUpdatedListeners.push(fn);
        },
      },
    },
    windows: {
      async create({ tabId }) {
        const w = { id: nextWindowId++, type: 'popup' };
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
      async update() {},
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
      onClicked: {
        addListener(fn) {
          onClickedListeners.push(fn);
        },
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
      async executeScript({ func, args }) {
        const result = func(...(args ?? []));
        return [{ result }];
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
    onRemovedListeners,
    onUpdatedListeners,
    onClickedListeners,
    onCommandListeners,
    onMessageListeners,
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

// CF-2: flashNotice() schedules a real `setTimeout` to revert the badge/
// tooltip flash. Rather than fake-timing or actually waiting NOTICE_FLASH_MS
// in the test, capture the scheduled callback (background.js resolves
// `setTimeout`/`clearTimeout` off the ordinary global, same as it would in a
// real event page) so the test can invoke it deterministically and assert
// the revert lands on the true steady state.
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

// Let any microtask-queued promise work (the mocked browser.* calls awaited
// inside a fired setTimeout callback) settle before asserting on it.
async function flushMicrotasks() {
  await new Promise((resolve) => setImmediate(resolve));
}

test('background.js integration: promote -> confirm share -> auto-demote -> reconcile', async (t) => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://meet.google.com/abc-defg', pinned: false, active: true },
  ];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  globalThis.document = { title: 'My Meeting' };

  const bg = await loadBackground(mock);

  await t.test('AC-A1/AC-B2: Fast Share on a viable tab promotes it and records pendingLaunch', async () => {
    await bg.runFastShare();

    const promo = Object.values(mock.storageData.promotions);
    assert.equal(promo.length, 1, 'exactly one promotion recorded');
    assert.equal(promo[0].tabId, 1);
    assert.equal(promo[0].originWindowId, 1);
    assert.equal(promo[0].originIndex, 0);
    assert.equal(promo[0].originalTitle, 'My Meeting');

    assert.equal(tabs[0].windowId, windows[windows.length - 1].id, 'tab adopted into the new popup window');
    assert.equal(globalThis.document.title, '\u{1F3AF} SHARING — My Meeting', 'title prefixed pre-promotion');

    assert.equal(mock.storageData.pendingLaunch.hostname, 'meet.google.com');
    assert.equal(mock.storageData.pendingLaunch.tabId, 1);

    // Nothing is sharing yet.
    assert.equal(mock.actionState.badgeText, '');
    assert.equal(mock.actionState.popup, '');
  });

  await t.test('AC-C1/AC-B2: sharingState going active flips the badge and records the staged shape', async () => {
    const promotedWindowId = tabs[0].windowId;
    // Mutate the shared tab record in place — a subsequent tabs.query({}) (used
    // by refreshBadgeAndPopup) must observe it, exactly as it would against a
    // real browser.tabs store.
    tabs[0].sharingState = { screen: 'Window' };

    await bg.handleSharingChange(tabs[0]);

    assert.equal(mock.actionState.badgeText, 'LIVE');
    assert.equal(mock.actionState.popup, 'popup/popup.html');

    const origin = mock.storageData.origins['meet.google.com'];
    assert.ok(origin, 'origin memory written');
    assert.equal(origin.shape, 'tab-promoted-window', 'promoted share -> tab-promoted-window shape');
    assert.equal(origin.observedKind, 'Window');
    assert.equal(mock.storageData.pendingLaunch, null, 'pendingLaunch cleared once attributed');

    // stash for the next step
    t.diagnostic(`promoted window id: ${promotedWindowId}`);
  });

  await t.test('AC-C3: sharing ending auto-demotes — tab restored, window closed, no orphan', async () => {
    const promotedWindowId = tabs[0].windowId;
    tabs[0].sharingState = undefined;

    await bg.handleSharingChange(tabs[0]);

    assert.equal(tabs[0].windowId, 1, 'tab moved back to its origin window');
    assert.equal(tabs[0].index, 0, 'tab restored to its origin index');
    assert.equal(globalThis.document.title, 'My Meeting', 'title restored');
    assert.equal(windows.some((w) => w.id === promotedWindowId), false, 'popup window closed');
    assert.deepEqual(mock.storageData.promotions, {}, 'no orphaned promotion entry');

    assert.equal(mock.actionState.badgeText, '', 'badge cleared once nothing is sharing');
    assert.equal(mock.actionState.popup, '');
  });

  await t.test('AC-C3: windows.onRemoved cleans up a promotion if the popup window is closed directly', async () => {
    mock.storageData.promotions = { '999': { tabId: 42, originWindowId: 1, originIndex: 0, originalTitle: null } };
    assert.equal(mock.onRemovedListeners.length, 1, 'background.js registered exactly one onRemoved listener');

    await mock.onRemovedListeners[0](999);

    assert.deepEqual(mock.storageData.promotions, {}, 'orphaned entry removed, no lingering metadata');
  });

  await t.test('reconcileOnWake drops promotions whose window no longer exists', async () => {
    mock.storageData.promotions = {
      '1': { tabId: 1, originWindowId: 1, originIndex: 0, originalTitle: null }, // live window id 1
      '777': { tabId: 2, originWindowId: 1, originIndex: 1, originalTitle: null }, // stale
    };

    await bg.reconcileOnWake();

    assert.deepEqual(Object.keys(mock.storageData.promotions), ['1']);
  });
});

test('background.js integration: AC-A2 non-promotable tab takes the direct path with a reason', async (t) => {
  const tabs = [{ id: 9, windowId: 3, index: 2, url: 'https://example.com', pinned: true, active: true }];
  const windows = [{ id: 3 }];
  const mock = createMockBrowser({ tabs, windows });
  globalThis.document = { title: 'Pinned tab' };

  const bg = await loadBackground(mock);

  await t.test('CF-2: the reason is persisted AND surfaced on the action button itself (badge + tooltip)', async () => {
    const calls = await withCapturedTimeouts(() => bg.runFastShare());

    assert.deepEqual(mock.storageData.promotions ?? {}, {}, 'no promotion created for a pinned tab');

    // Persisted for the idle HUD's best-effort rendering (secondary channel).
    assert.ok(mock.storageData.lastNotice, 'the reason is persisted to storage');
    assert.match(mock.storageData.lastNotice.reason, /pinned/i);

    // CF-2 fix: the primary channel is the action button — the idle popup is
    // unreachable from the toolbar in normal use (refreshBadgeAndPopup clears
    // the popup while idle, by AC-A3 design), so the reason must also reach
    // the user via badge text + tooltip, with no new permission required.
    assert.equal(mock.actionState.badgeText, '!', 'badge flashes a visible marker immediately');
    assert.match(mock.actionState.title, /pinned/i, 'tooltip carries the one-line reason');

    assert.equal(calls.length, 1, 'exactly one revert timer scheduled');
    assert.equal(calls[0].ms, bg.NOTICE_FLASH_MS, 'scheduled for the documented flash duration');

    // Simulate the timer firing and confirm it reverts to the TRUE idle
    // steady state (nothing is sharing here) rather than a hardcoded blank.
    calls[0].cb();
    await flushMicrotasks();

    assert.equal(mock.actionState.badgeText, '', 'reverts to idle steady state once the flash elapses');
    assert.equal(mock.actionState.popup, '', 'popup stays unset while idle (AC-A3 toolbar/keyboard parity)');
  });
});

test('background.js integration: CF-2 a skip while another tab is actively sharing never permanently clobbers the LIVE badge', async () => {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'https://meet.google.com/live', sharingState: { screen: 'Window' }, active: false },
    { id: 2, windowId: 1, index: 1, url: 'https://example.com', pinned: true, active: true },
  ];
  const windows = [{ id: 1 }];
  const mock = createMockBrowser({ tabs, windows });
  globalThis.document = { title: 'Pinned tab' };

  const bg = await loadBackground(mock);
  // Sanity: another tab is already sharing, so the steady-state badge is LIVE
  // before we ever touch the launcher (set during background.js's own wake
  // reconciliation, awaited via bg.ready in loadBackground()).
  assert.equal(mock.actionState.badgeText, 'LIVE');

  // The active tab (id 2) is pinned -> not promotable -> direct path + flash,
  // even though a DIFFERENT tab is the one currently sharing.
  const calls = await withCapturedTimeouts(() => bg.runFastShare());

  assert.equal(mock.actionState.badgeText, '!', 'the flash still surfaces the skip reason');
  assert.equal(calls.length, 1);

  calls[0].cb();
  await flushMicrotasks();

  assert.equal(mock.actionState.badgeText, 'LIVE', 'reverts to LIVE, not blank — sharing is still active elsewhere');
  assert.equal(mock.actionState.popup, 'popup/popup.html', 'popup stays reachable while sharing');
});
