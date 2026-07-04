// background.js — TabRelay event-page background script.
//
// Deliberately thin: all decision logic lives in ./lib/*.js (pure, unit
// tested with node:test). This file only wires browser.* calls to that
// logic. Loaded as an ES module (`"background": {"scripts": ["background.js"],
// "type": "module"}` in manifest.json) so it can `import` the same lib files
// the Node test suite imports — no bundler, no duplication.
//
// Single-writer discipline: background.js is the only context that mutates
// `origins` / `promotions` in storage.local. popup.js and options.js only
// read storage/tabs directly, or send a message here for anything stateful
// (fastShare, restorePromoted). This avoids two contexts racing on the same
// storage.local read-modify-write.

import { hostnameFromUrl } from './lib/origin.js';
import { assessPromotability } from './lib/promotability.js';
import { decideLaunchAction } from './lib/launcher.js';
import { isSharing, describeSharingState } from './lib/sharing.js';
import { getStagedShape, recordShape, deriveShape } from './lib/shape.js';
import {
  addPromotion,
  removePromotion,
  getPromotion,
  findPromotionByTabId,
  reconcileOrphans,
} from './lib/promotions.js';

// A fast-share invocation and the resulting `sharingState` transition are
// two separate async events (the user still has to click the native picker
// in between). We remember which origin/tab triggered the *last* launch so
// we can attribute the eventual share to it (AC-B2). Bounded TTL guards
// against attributing a much-later, unrelated share to a stale launch.
const PENDING_LAUNCH_TTL_MS = 5 * 60 * 1000;

const POPUP_PAGE = 'popup/popup.html';

// CF-2 fix: how long the AC-A2 "skip reason" badge/tooltip flash stays up
// before reverting to the real steady state (see flashNotice below).
const NOTICE_FLASH_MS = 8000;

// ---------------------------------------------------------------------------
// storage.local — single load/save helpers (spec §5 shape + extra bookkeeping
// keys `pendingLaunch` / `lastNotice`, which are not part of the two keys the
// spec requires backup/portability for, but live in the same storage area).
// ---------------------------------------------------------------------------

async function loadState() {
  return browser.storage.local.get({
    origins: {},
    promotions: {},
    pendingLaunch: null,
    lastNotice: null,
  });
}

async function saveState(patch) {
  return browser.storage.local.set(patch);
}

// ---------------------------------------------------------------------------
// Promotion / demotion (AC-A1, AC-C3)
// ---------------------------------------------------------------------------

async function promoteTab(tab) {
  const originWindowId = tab.windowId;
  const originIndex = tab.index;
  let originalTitle = null;

  // Verified-fact Q2: the activeTab grant does NOT survive tab adoption into
  // the new window. Read/inject everything needed BEFORE windows.create,
  // synchronously within this same user-action handler.
  try {
    const results = await browser.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const original = document.title;
        document.title = `\u{1F3AF} SHARING — ${original}`; // "🎯 SHARING — "
        return original;
      },
    });
    originalTitle = results?.[0]?.result ?? null;
  } catch (err) {
    // Best-effort only (AC-B3 degrades gracefully to lone-popup
    // distinctiveness). Never escalate to host_permissions for this.
    console.warn('TabRelay: title-prefix inject failed, continuing without it', err);
  }

  // Verified-fact Q1: windows.create({tabId, type:"popup"}) adopts an
  // existing tab into a chrome-stripped window. R1 mitigation: feature-detect
  // and fall back to a normal window if popup-type promotion is rejected
  // (e.g. incognito/cookieStoreId mismatch, older Firefox).
  let popupWindow;
  try {
    popupWindow = await browser.windows.create({
      tabId: tab.id,
      type: 'popup',
      width: 1280,
      height: 800,
    });
  } catch (err) {
    console.warn('TabRelay: popup-type promotion failed, falling back to a normal window', err);
    popupWindow = await browser.windows.create({
      tabId: tab.id,
      type: 'normal',
      width: 1280,
      height: 800,
    });
  }

  const state = await loadState();
  const promotions = addPromotion(state.promotions, popupWindow.id, {
    tabId: tab.id,
    originWindowId,
    originIndex,
    originalTitle,
  });
  await saveState({ promotions });

  return popupWindow;
}

async function demoteTab(windowId, entry) {
  if (!entry) return;

  try {
    await browser.tabs.move(entry.tabId, {
      windowId: entry.originWindowId,
      index: entry.originIndex,
    });
  } catch (err) {
    // Origin window may itself be gone (closed during the share) — leave the
    // tab where it is rather than throwing; nothing else we can safely do.
    console.warn('TabRelay: could not move promoted tab back to its origin window', err);
  }

  if (entry.originalTitle) {
    try {
      await browser.scripting.executeScript({
        target: { tabId: entry.tabId },
        func: (title) => {
          document.title = title;
        },
        args: [entry.originalTitle],
      });
    } catch {
      // Best-effort only. Per verified-fact #6: the promoted popup window
      // has no toolbar/action button, so activeTab typically will not have
      // survived to authorize this. Most SPAs re-title themselves anyway.
    }
  }

  try {
    await browser.windows.remove(windowId);
  } catch {
    // Already closed (e.g. the window auto-closed once its last tab moved
    // out, or the user closed it directly) — fine, nothing to do.
  }

  const state = await loadState();
  const promotions = removePromotion(state.promotions, windowId);
  await saveState({ promotions });
}

// ---------------------------------------------------------------------------
// Fast Share Launcher (AC-A1, AC-A2, AC-A3, AC-B1, AC-B2)
// ---------------------------------------------------------------------------

async function runFastShare() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;

  const hostname = hostnameFromUrl(tab.url);
  const promotability = assessPromotability(tab);
  const state = await loadState();
  const staged = hostname ? getStagedShape(state.origins, hostname) : null;
  const decision = decideLaunchAction({ promotability, stagedShape: staged?.shape ?? null });

  const patch = {};
  if (hostname) {
    patch.pendingLaunch = { hostname, tabId: tab.id, ts: Date.now() };
  }

  if (decision.action === 'promote') {
    await promoteTab(tab);
    patch.lastNotice = null;
    await saveState(patch);
    await refreshBadgeAndPopup();
  } else {
    // Direct path (AC-A2): bring the tab's window to the front so the very
    // next click is the site's own "Share screen" control -> native picker.
    try {
      await browser.windows.update(tab.windowId, { focused: true });
    } catch {
      // Already focused in the overwhelming majority of invocations.
    }
    patch.lastNotice = { reason: decision.reason, ts: Date.now() };
    await saveState(patch);

    // CF-2 fix: refreshBadgeAndPopup() alone would clear the action popup
    // whenever nothing is sharing (by design, for AC-A3 toolbar/keyboard
    // parity — see README), which made the idle HUD's lastNotice rendering
    // unreachable from the toolbar in normal use. Surface the one-line
    // reason directly on the action button instead (badge + tooltip), with
    // no new permission (no `notifications`, no `alarms`).
    await flashNotice(decision.reason);
  }
}

// ---------------------------------------------------------------------------
// sharingState -> badge/popup + shape recording + auto-demote (AC-C1, AC-B2,
// AC-C3)
// ---------------------------------------------------------------------------

async function handleSharingChange(tab) {
  const state = await loadState();
  const nowSharing = isSharing(tab);

  if (nowSharing) {
    const pending = state.pendingLaunch;
    if (
      pending &&
      pending.tabId === tab.id &&
      Date.now() - pending.ts < PENDING_LAUNCH_TTL_MS
    ) {
      const wasPromoted = Boolean(findPromotionByTabId(state.promotions, tab.id));
      const { shape, observedKind } = deriveShape({ wasPromoted, sharingState: tab.sharingState });
      const origins = recordShape(state.origins, pending.hostname, shape, observedKind, Date.now());
      await saveState({ origins, pendingLaunch: null });
    }
  } else {
    const promo = findPromotionByTabId(state.promotions, tab.id);
    if (promo) {
      await demoteTab(Number(promo.windowId), promo.entry);
    }
  }

  await refreshBadgeAndPopup();
}

// CF-2 fix: module-level handle for the pending "revert the notice flash"
// timer, so a second skip in quick succession restarts the flash window
// instead of stacking two independent reverts.
let noticeRevertTimer = null;

/**
 * Surface an AC-A2 one-line "why the launcher skipped promotion" reason via
 * the action button itself (badge text + tooltip) rather than the idle-only
 * HUD popup, which is unreachable from the toolbar while nothing is sharing
 * (CF-2). Reverts to the REAL steady state after NOTICE_FLASH_MS by calling
 * refreshBadgeAndPopup() again — never a hardcoded "blank" — so a skip that
 * happens while some OTHER tab is actively sharing (e.g. the keyboard
 * shortcut pressed on the meeting tab itself, or on a pinned tab) correctly
 * reverts to the "LIVE" badge instead of permanently clobbering it.
 *
 * No new permission is used: `setTimeout` needs none, and if the event page
 * is suspended before the timer fires, the next wake's reconcileOnWake()
 * recomputes the same correct steady state anyway (existing safety net) —
 * so this never requires `alarms`.
 *
 * @param {string} reason
 */
async function flashNotice(reason) {
  if (noticeRevertTimer !== null) {
    clearTimeout(noticeRevertTimer);
    noticeRevertTimer = null;
  }

  await browser.action.setBadgeText({ text: '!' });
  await browser.action.setBadgeBackgroundColor({ color: '#c77f00' });
  await browser.action.setTitle({ title: `TabRelay — ${reason}` });

  noticeRevertTimer = setTimeout(() => {
    noticeRevertTimer = null;
    refreshBadgeAndPopup().catch((err) => console.error('TabRelay: notice revert failed', err));
  }, NOTICE_FLASH_MS);
}

async function refreshBadgeAndPopup() {
  const tabs = await browser.tabs.query({});
  const sharingTabs = tabs.filter(isSharing);

  if (sharingTabs.length > 0) {
    await browser.action.setBadgeText({ text: 'LIVE' });
    await browser.action.setBadgeBackgroundColor({ color: '#d93025' });
    await browser.action.setTitle({
      title: `TabRelay — ${describeSharingState(sharingTabs[0].sharingState)}`,
    });
    // UX decision (documented in README): toolbar click opens the HUD popup
    // ONLY while something is sharing. While nothing is sharing, no popup is
    // set so action.onClicked fires directly -> identical launcher path as
    // the keyboard command (AC-A3 parity).
    await browser.action.setPopup({ popup: POPUP_PAGE });
  } else {
    await browser.action.setBadgeText({ text: '' });
    await browser.action.setTitle({ title: 'TabRelay — Fast Share' });
    await browser.action.setPopup({ popup: '' });
  }
}

// ---------------------------------------------------------------------------
// Reconciliation (AC-C3 "no orphan"): on every background wake (event pages
// re-run this whole script on wake) and whenever a window disappears.
// ---------------------------------------------------------------------------

async function reconcileOnWake() {
  const state = await loadState();
  const liveWindows = await browser.windows.getAll();
  const liveIds = liveWindows.map((w) => w.id);
  const { kept, orphaned } = reconcileOrphans(state.promotions, liveIds);

  if (orphaned.length > 0) {
    await saveState({ promotions: kept });
  }

  await refreshBadgeAndPopup();
}

browser.windows.onRemoved.addListener(async (windowId) => {
  const state = await loadState();
  if (getPromotion(state.promotions, windowId)) {
    const promotions = removePromotion(state.promotions, windowId);
    await saveState({ promotions });
  }
  await refreshBadgeAndPopup();
});

// ---------------------------------------------------------------------------
// Entry points: toolbar action, keyboard command, HUD popup messages
// ---------------------------------------------------------------------------

browser.action.onClicked.addListener(() => {
  // Only fires while no popup is set (i.e. nothing sharing) — see
  // refreshBadgeAndPopup(). This IS the toolbar launcher entry point.
  // (Returning the promise is harmless for Firefox — unused by this event —
  // and lets tests await completion deterministically.)
  return runFastShare().catch((err) => console.error('TabRelay: fast share failed', err));
});

browser.commands.onCommand.addListener((command) => {
  if (command === 'fast-share') {
    return runFastShare().catch((err) => console.error('TabRelay: fast share failed', err));
  }
  return undefined;
});

browser.runtime.onMessage.addListener((message) => {
  if (!message || typeof message.type !== 'string') return undefined;

  if (message.type === 'fastShare') {
    return runFastShare();
  }

  if (message.type === 'restorePromoted') {
    return (async () => {
      const state = await loadState();
      const entry = getPromotion(state.promotions, message.windowId);
      await demoteTab(Number(message.windowId), entry);
      await refreshBadgeAndPopup();
    })();
  }

  return undefined;
});

// Verified-fact #5 / #4: `properties: ["sharingState"]` filtering is valid in
// Firefox despite MDN omitting it from the onUpdated docs, but the field
// itself is Firefox-only and undocumented — feature-detect the filter and
// degrade to an unfiltered listener (still correct, just less efficient) if
// registration throws.
function onTabUpdated(tabId, changeInfo, tab) {
  if (!('sharingState' in changeInfo)) return;
  handleSharingChange(tab).catch((err) => console.error('TabRelay: sharingState handling failed', err));
}

try {
  browser.tabs.onUpdated.addListener(onTabUpdated, { properties: ['sharingState'] });
} catch (err) {
  console.warn('TabRelay: filtered tabs.onUpdated unsupported, falling back to unfiltered', err);
  browser.tabs.onUpdated.addListener(onTabUpdated);
}

browser.runtime.onStartup.addListener(() => {
  reconcileOnWake().catch((err) => console.error('TabRelay: startup reconciliation failed', err));
});

// Event pages re-execute this whole script on every wake (not just full
// browser startup), so also reconcile unconditionally at module load.
// Exposed as `ready` (below) so tests can deterministically await it instead
// of racing the fire-and-forget call Firefox itself relies on.
const ready = reconcileOnWake().catch((err) => console.error('TabRelay: reconciliation failed', err));

// Named exports below are unused by Firefox (a background script's exports
// are simply ignored) and exist ONLY so test/background.integration.test.js
// can drive this thin wiring layer directly against a mocked `browser`,
// without needing to fish registered listener callbacks out of a fake
// registry. Keeps background.js the single source of truth for the wiring
// (no logic duplicated into the test).
export {
  ready,
  runFastShare,
  handleSharingChange,
  refreshBadgeAndPopup,
  reconcileOnWake,
  promoteTab,
  demoteTab,
  flashNotice,
  NOTICE_FLASH_MS,
};
