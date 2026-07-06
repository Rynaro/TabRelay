// background.js — TabRelay event-page background script.
//
// Deliberately thin: all decision logic lives in ./lib/*.js (pure, unit
// tested with node:test). This file only wires browser.* calls to that
// logic. Loaded as an ES module (`"background": {"scripts": ["background.js"],
// "type": "module"}` in manifest.json) so it can `import` the same lib files
// the Node test suite imports — no bundler, no duplication.
//
// v2 shape (spec "TabRelay v2 — Present to your meeting"): one context-aware
// action — `runFastShare` — always does the right next thing, driven entirely
// by `lib/launcher.js#decideLaunchAction`:
//   present-to-meeting (S1) -> stage this tab, then focus the meeting tab
//   live share-swap (S2)    -> move a different tab into the already-live
//                              shared window; the old one glides home
//   presenter continuity (S3) -> share-end restores every tab this
//                              promotion has ever hosted and refocuses the
//                              attributed meeting tab
//
// v3 shape (spec "TabRelay v3 — Presenter Cockpit, Share Deck, Picker
// Coaching & Remote Control", builds on v2): the SAME `runFastShare` gesture
// also opens the persistent sidebar cockpit (S1); promotion also takes a
// one-shot confidence snapshot under the still-valid activeTab grant (S2);
// deck-next/deck-prev cycle a registered set of tabs through the shared
// window by riding v2's `swapShare` (S4); a free base tier of remote tab
// control ships by default, with a richer opt-in "Enhanced Control" tier
// gated behind a runtime-requested `<all_urls>` permission (S5).
//
// Single-writer discipline: background.js is the only context that mutates
// storage.local. popup.js/sidebar.js/options.js only read storage/tabs
// directly, or send a message here for anything stateful.

import { hostnameFromUrl } from './lib/origin.js';
import { assessPromotability } from './lib/promotability.js';
import { decideLaunchAction, pickSidebarPresentTarget } from './lib/launcher.js';
import { isMeetingHost, pickMeetingTab } from './lib/meeting.js';
import { stopPresentingInPage } from './lib/meet-present.js';
import { isScreenSharing } from './lib/sharing.js';
import { buildHintText } from './lib/coach.js';
import { shouldCaptureThumbnail } from './lib/picker.js';
import { addEntry as addDeckEntry, nextIndex as deckNextIndex, prevIndex as deckPrevIndex, reconcileDeck } from './lib/deck.js';
import { describeRemoteAction, nextZoomFactor, canCaptureLiveThumbnail } from './lib/remote.js';
import {
  addPromotion,
  removePromotion,
  getPromotion,
  findPromotionByTabId,
  withSwap,
  allRestoreTargets,
  reconcileOrphans,
} from './lib/promotions.js';
import { resolveLiveShare, attributePromotion } from './lib/liveShare.js';

const POPUP_PAGE = 'popup/popup.html';

// CF-2 (v1, carried): how long the "skip reason"/failure badge/tooltip flash
// stays up before reverting to the real steady state (see flashNotice below).
const NOTICE_FLASH_MS = 8000;

// AC-201/202: the only host permission the manifest carries (AC-341). Query
// filtering by `url` is only honoured for origins we hold a host permission
// for — this is that permission's entire reason to exist beyond the Stop
// injection and the meet-coach content script (AC-321).
const MEET_TAB_QUERY = { url: 'https://meet.google.com/*' };

// AC-342: the single optional permission Enhanced Control requests.
const ENHANCED_CONTROL_PERMISSIONS = { origins: ['<all_urls>'] };

// Bug-fix (live operator report): the WINDOW-level marker for a promoted/
// shared window. `windows.create`/`windows.update`'s `titlePreface` is a
// Firefox-only property that needs NO permission and NO script injection —
// unlike the old `document.title` prefix, it doesn't depend on an
// `activeTab` grant (which a sidebar-initiated present never receives, and
// which never survives a swap's tab move anyway), and it survives page
// navigation, since Firefox recomposes the visible window title from this
// preface plus the page's own title every time either changes. Set once at
// window-creation time; never needs re-setting on a swap, since the WINDOW
// (not the tab) carries it.
const SHARING_MARKER = '\u{1F3AF} SHARING — '; // "🎯 SHARING — "

// ---------------------------------------------------------------------------
// storage.local — single load/save helpers (see lib/state.js for the
// documented default shape).
// ---------------------------------------------------------------------------

async function loadState() {
  return browser.storage.local.get({
    promotions: {},
    presentSession: null,
    lastNotice: null,
    settings: { autoReturnToMeeting: true },
    capabilities: { swapIntoPopupWindow: true, windowCaptureFollowsActiveTab: true },
    cockpitNudge: false,
    deck: null,
    snapshot: null,
    enhancedControl: false,
  });
}

async function saveState(patch) {
  return browser.storage.local.set(patch);
}

// AC-241/242 (S5, v2): a v1 install may still have a legacy `origins` key
// (v1's per-origin share-shape memory module, retired entirely — see the
// README's "Deviations" section). Drop it on every wake; nothing since v2
// reads or writes it again.
async function migrateLegacyStorage() {
  const legacy = await browser.storage.local.get('origins');
  if (Object.prototype.hasOwnProperty.call(legacy, 'origins')) {
    await browser.storage.local.remove('origins');
  }
}

/**
 * Track 3 (v3): a one-shot promote-time confidence capture (AC-323), still
 * under the activeTab grant, still before the tab is moved. Falls back to
 * title/favicon-only (never a fake thumbnail) if captureTab is unavailable
 * or returns nothing (AC-325, PF-5 false).
 *
 * @param {{id: number, title?: string, favIconUrl?: string}} tab
 */
async function captureSnapshot(tab) {
  try {
    const dataUrl = await browser.tabs.captureTab(tab.id, { format: 'jpeg', quality: 60 });
    return { dataUrl: dataUrl ?? null, title: tab.title ?? null, favIconUrl: tab.favIconUrl ?? null, ts: Date.now() };
  } catch (err) {
    console.warn('TabRelay: promote-time snapshot capture failed, falling back to title/favicon', err);
    return { dataUrl: null, title: tab.title ?? null, favIconUrl: tab.favIconUrl ?? null, ts: Date.now() };
  }
}

// ---------------------------------------------------------------------------
// Promotion (AC-201/205) and multi-tab restore (AC-221, S3 continuity)
// ---------------------------------------------------------------------------

/**
 * Promote a tab into its own dedicated, 🎯-titled window (AC-201/205).
 *
 * R1/PF-2 fallback (S2 risk, live-unverified in this headless build — see
 * README "Platform facts pending live verification"): if a *previous* swap
 * ever learned that Firefox rejects `tabs.move` into a `type:"popup"` window,
 * `capabilities.swapIntoPopupWindow` is false and every future promotion
 * skips straight to a `type:"normal"` window (still a dedicated, focused
 * window — just with slightly more browser chrome) so swap keeps working
 * without ever retrying a call already known to fail.
 *
 * Bug-fix note: the window marker is `titlePreface` (see SHARING_MARKER
 * above), not a `document.title` injection — it needs no `activeTab` grant
 * at all, so promotion is marked reliably regardless of which gesture
 * triggered it (toolbar, keyboard, OR the sidebar cockpit, which never
 * receives an activeTab grant — see runSidebarPresent). `tab.title`/
 * `tab.favIconUrl` are read directly from the tab object the caller already
 * has (best-effort metadata for the deck/confidence card only, not required
 * for the marker) — for a toolbar/keyboard-invoked tab these are visible
 * (activeTab was just granted on it); for a sidebar-picked target they may
 * be `undefined` (Firefox redacts them without activeTab/host permission on
 * that specific tab), which degrades gracefully (AC-325's title/favicon
 * fallback already handles a fully-empty confidence card).
 *
 * @param {{id: number, windowId: number, index: number, title?: string, favIconUrl?: string}} tab
 * @returns {Promise<object>} the created/adopted window
 */
async function promoteTab(tab) {
  const originWindowId = tab.windowId;
  const originIndex = tab.index;
  const originalTitle = tab.title ?? null;

  // AC-323: still a one-shot snapshot attempt under whatever grant this
  // gesture carries (activeTab on toolbar/keyboard; none from the sidebar —
  // see captureSnapshot's own honest fallback). No injection needed any more
  // for the window marker itself (see titlePreface below), so there's
  // nothing else that must happen before windows.create.
  const snapshot = await captureSnapshot(tab);

  const state = await loadState();
  const preferNormalWindow = state.capabilities?.swapIntoPopupWindow === false;

  let popupWindow;
  if (preferNormalWindow) {
    popupWindow = await browser.windows.create({ tabId: tab.id, type: 'normal', width: 1280, height: 800, titlePreface: SHARING_MARKER });
  } else {
    try {
      // Verified-fact Q1 (v1, carried): windows.create({tabId, type:"popup"})
      // adopts an existing tab into a chrome-stripped window.
      popupWindow = await browser.windows.create({ tabId: tab.id, type: 'popup', width: 1280, height: 800, titlePreface: SHARING_MARKER });
    } catch (err) {
      console.warn('TabRelay: popup-type promotion failed, falling back to a normal window', err);
      popupWindow = await browser.windows.create({ tabId: tab.id, type: 'normal', width: 1280, height: 800, titlePreface: SHARING_MARKER });
    }
  }

  const entry = {
    hostedTabId: tab.id,
    originWindowId,
    originIndex,
    originalTitle,
    swappedOut: [],
  };
  const promotions = addPromotion(state.promotions, popupWindow.id, entry);
  await saveState({ promotions, snapshot });

  return popupWindow;
}

async function restoreTarget(target) {
  try {
    await browser.tabs.move(target.tabId, { windowId: target.originWindowId, index: target.originIndex });
  } catch (err) {
    // Origin window may itself be gone (closed during the share) — leave the
    // tab where it is rather than throwing; nothing else we can safely do.
    console.warn('TabRelay: could not move a tab back to its origin window', err);
  }
  // No title restoration needed any more: titlePreface marks the WINDOW, not
  // the tab, so a tab being swapped/moved out never had its own title
  // touched in the first place (bug-fix note, see SHARING_MARKER above).
}

/**
 * Share-end continuity (AC-221/222, S3): restore every tab this promotion has
 * ever hosted (the currently-hosted tab plus every swapped-out tab —
 * `allRestoreTargets`), close its window, drop the bookkeeping (including the
 * v3 deck/snapshot, both scoped to a single live share), and — if this share
 * was attributed to a meeting tab (`presentSession`) — focus back into the
 * call.
 *
 * @param {number|string} windowId
 * @param {object|null} entry
 */
async function endShare(windowId, entry) {
  if (!entry) return;

  for (const target of allRestoreTargets(entry)) {
    await restoreTarget(target);
  }

  try {
    await browser.windows.remove(windowId);
  } catch {
    // Already closed (e.g. the window auto-closed once its last tab moved
    // out, or the user closed it directly) — fine, nothing to do.
  }

  const state = await loadState();
  const patch = {
    promotions: removePromotion(state.promotions, windowId),
    deck: null,
    snapshot: null,
  };

  const session = state.presentSession;
  if (session && String(session.hostedWindowId) === String(windowId)) {
    patch.presentSession = null;
    if (state.settings?.autoReturnToMeeting !== false && session.meetingTabId != null) {
      await focusMeetingTab(session.meetingTabId);
    }
  }

  await saveState(patch);
}

async function focusMeetingTab(meetingTabId) {
  try {
    const meetingTab = await browser.tabs.get(meetingTabId);
    await browser.tabs.update(meetingTab.id, { active: true });
    await browser.windows.update(meetingTab.windowId, { focused: true });
  } catch (err) {
    // The meeting tab closed meanwhile — nothing left to focus.
    console.warn('TabRelay: could not focus the attributed meeting tab', err);
  }
}

// ---------------------------------------------------------------------------
// Present-to-meeting (AC-201/202, S1) + sidebar cockpit gesture (AC-303/304/306/307)
// ---------------------------------------------------------------------------

async function queryMeetingTabs() {
  try {
    return await browser.tabs.query(MEET_TAB_QUERY);
  } catch (err) {
    console.warn('TabRelay: meeting tab query failed', err);
    return [];
  }
}

/**
 * Stage the given tab, then deliver the user to the best-guess meeting tab,
 * focused and one click from "Present now" (AC-201/202). Never relies on
 * `windows.create({focused:false})` (PF-1, unreliable in Firefox) — always
 * promote, then explicitly refocus the meeting window afterwards.
 *
 * @param {object} tab
 * @param {Array<object>} meetingTabs  pre-fetched via queryMeetingTabs()
 */
async function presentToMeeting(tab, meetingTabs) {
  const popupWindow = await promoteTab(tab);
  const meetingTab = pickMeetingTab(meetingTabs);

  if (meetingTab) {
    try {
      await browser.tabs.update(meetingTab.id, { active: true });
    } catch {
      // best-effort
    }
    try {
      await browser.windows.update(meetingTab.windowId, { focused: true });
    } catch {
      // best-effort
    }
    await saveState({
      presentSession: { hostedWindowId: popupWindow.id, meetingTabId: meetingTab.id, ts: Date.now() },
    });
  }

  return { popupWindow, meetingTab };
}

/**
 * Open the persistent cockpit in the given (normal) window (S1, v3).
 *
 * AC-306: callers MUST pass a normal window's id — never the chrome-stripped
 * promoted popup-type window, which cannot host a sidebar at all (PF-7).
 * AC-303/304: only ever called from within the present/stage gesture handler
 * (`runFastShare`'s 'present'/'stage-only' branches) — never from a
 * `sharingState` reaction, which has no user gesture to spend.
 * AC-307: if `sidebarAction.open()` ever throws (PF-6 false for this
 * session), degrade to a popup-only cockpit with a badge nudge to reopen —
 * never silently pretend the sidebar is there.
 *
 * @param {number} windowId
 */
async function openCockpitSidebar(windowId) {
  if (windowId == null) return;

  try {
    await browser.windows.update(windowId, { focused: true });
  } catch {
    // best-effort
  }

  try {
    await browser.sidebarAction.open();
    await saveState({ cockpitNudge: false });
  } catch (err) {
    console.warn('TabRelay: sidebarAction.open failed (PF-6 false for this session?)', err);
    await saveState({ cockpitNudge: true });
    await surfaceNotice('Cockpit didn’t open — click “Open cockpit” in the popup to try again.');
  }
}

// ---------------------------------------------------------------------------
// Live share-swap (AC-210..214, S2, v2)
//
// NOTE — platform facts pending live verification (see README): this
// implements the plan's PRIMARY branch, which assumes (A-1/A-2, gated
// PF-2/PF-3) that a Gecko window capture follows the captured window's active
// tab, and that `tabs.move` into an already-adopted `type:"popup"` window
// succeeds. Neither could be live-smoked in this headless build. The failure
// path below (AC-213/214) already covers PF-2 turning out false for a given
// window at runtime (never silently pretends the swap happened, and teaches
// future promotions to prefer `type:"normal"` windows instead — see
// promoteTab). If PF-3 turns out false (a window capture does NOT follow tab
// activation), this function is the sole place the "swap" behaviour lives —
// downgrading it to "stage the next tab + guidance to re-pick" (the plan's
// documented fallback, R2) only requires changing what happens inside this
// one function, not the decision table or any other call site.
//
// v3's share deck (S4) cycles by calling this SAME function between deck
// entries — see deckCycle below — so both v2's ad-hoc swap and v3's deck
// cycling inherit the identical PF-2 failure handling and PF-3 exposure.
// ---------------------------------------------------------------------------

/**
 * @param {{id: number, windowId: number, index: number, title?: string}} newTab  the tab to swap in
 * @param {{windowId: string, entry: object}|null} livePromo  the currently-live promotion
 * @returns {Promise<{swapped: boolean, reason?: string}>}
 */
async function swapShare(newTab, livePromo) {
  if (!livePromo) return { swapped: false, reason: 'no-live-share' };

  const { windowId, entry } = livePromo;
  const incomingOriginWindowId = newTab.windowId;
  const incomingOriginIndex = newTab.index;
  const incomingOriginalTitle = newTab.title ?? null;

  try {
    await browser.tabs.move(newTab.id, { windowId: Number(windowId), index: 0 });
    await browser.tabs.update(newTab.id, { active: true });
  } catch (err) {
    // AC-213/214: PF-2 false for this window — Firefox rejected moving a tab
    // into it. Never silently pretend the swap happened: leave promotion
    // bookkeeping untouched, remember the fact so the NEXT promotion prefers
    // a type:"normal" window (R1 fallback, see promoteTab), and flash an
    // honest failure notice. (No title to revert any more — the window's
    // titlePreface was never touched by this attempt; see SHARING_MARKER.)
    console.warn('TabRelay: swap failed — tabs.move into the shared window was rejected', err);

    const state = await loadState();
    await saveState({ capabilities: { ...state.capabilities, swapIntoPopupWindow: false } });
    await surfaceNotice('Couldn’t swap — Firefox didn’t allow moving that tab into the shared window.');
    return { swapped: false, reason: 'move-rejected' };
  }

  // AC-212: return the previously-hosted tab home immediately — a snappy
  // swap, not a deferred one. The swappedOut bookkeeping written below is a
  // defensive safety net share-end also relies on (AC-221) in case this
  // best-effort move silently fails (e.g. its origin window closed mid-share).
  await restoreTarget({
    tabId: entry.hostedTabId,
    originWindowId: entry.originWindowId,
    originIndex: entry.originIndex,
    originalTitle: entry.originalTitle,
  });

  const nextEntry = withSwap(entry, {
    tabId: newTab.id,
    originWindowId: incomingOriginWindowId,
    originIndex: incomingOriginIndex,
    originalTitle: incomingOriginalTitle,
  });

  const state = await loadState();
  const promotions = addPromotion(state.promotions, windowId, nextEntry);
  await saveState({ promotions });
  await refreshBadgeAndPopup();

  return { swapped: true };
}

// ---------------------------------------------------------------------------
// Share deck (AC-311..316, S4, v3) — cycling rides swapShare above.
// ---------------------------------------------------------------------------

/**
 * Register a tab into the ordered share deck (AC-311). Seeds the deck with
 * whatever is currently hosted the first time it's used, so `hostedIndex` is
 * meaningful from the start.
 *
 * @param {{id: number, windowId: number, index: number, title?: string, favIconUrl?: string}} tab
 */
async function addToDeck(tab) {
  const state = await loadState();
  const live = await currentLiveShare(state);
  if (live.mode !== 'managed') {
    // Bug-fix audit: every guard-condition bail must be visible, never a
    // silent no-op — this branch used to return with no notice at all.
    await surfaceNotice('Nothing is live to add to the deck yet.');
    return { added: false, reason: 'no-live-share' };
  }
  const livePromo = live.promotion;

  let deck = state.deck;
  if (!deck || !Array.isArray(deck.entries) || deck.entries.length === 0) {
    let hostedTab = null;
    try {
      hostedTab = await browser.tabs.get(livePromo.entry.hostedTabId);
    } catch {
      // best-effort
    }
    deck = {
      entries: [
        {
          tabId: livePromo.entry.hostedTabId,
          title: hostedTab?.title ?? livePromo.entry.originalTitle ?? null,
          favIconUrl: hostedTab?.favIconUrl ?? null,
          originWindowId: livePromo.entry.originWindowId,
          originIndex: livePromo.entry.originIndex,
        },
      ],
      hostedIndex: 0,
    };
  }

  if (deck.entries.some((e) => e.tabId === tab.id)) {
    await surfaceNotice('That tab is already in the deck.');
    return { added: false, reason: 'already-in-deck' };
  }

  const entries = addDeckEntry(deck.entries, {
    tabId: tab.id,
    title: tab.title ?? null,
    favIconUrl: tab.favIconUrl ?? null,
    originWindowId: tab.windowId,
    originIndex: tab.index,
  });

  await saveState({ deck: { entries, hostedIndex: deck.hostedIndex } });
  return { added: true };
}

/**
 * Cycle the hosted tab forward/backward through the deck (AC-312/313),
 * riding v2's `swapShare` between deck entries. AC-315: if PF-3 is known
 * false for this session (`capabilities.windowCaptureFollowsActiveTab`),
 * refuse the cycle rather than risk silently showing viewers the wrong tab
 * — the cockpit's notice (lib/hud.js) covers the rest. AC-316: any
 * `swapShare` failure leaves the deck (and promotion) bookkeeping untouched.
 *
 * Bug-fix audit: EVERY early return below now surfaces an honest notice
 * (`surfaceNotice`) — this function used to leave three of its five failure
 * branches ('no-live-share', 'deck-too-small' ×2, 'target-tab-gone')
 * completely silent, which — combined with lib/hud.js previously never
 * showing `lastNotice` while a share was live — made a stalled deck-next/
 * prev click indistinguishable from a dead one.
 *
 * @param {"next"|"prev"} direction
 */
async function deckCycle(direction) {
  const state = await loadState();
  const live = await currentLiveShare(state);
  if (live.mode !== 'managed') {
    await surfaceNotice('Nothing is live to cycle right now.');
    return { cycled: false, reason: 'no-live-share' };
  }
  const livePromo = live.promotion;

  if (state.capabilities?.windowCaptureFollowsActiveTab === false) {
    await surfaceNotice('Cycling is paused — TabRelay hasn’t confirmed capture follows the active tab here.');
    return { cycled: false, reason: 'pf3-degraded' };
  }

  const deck = state.deck;
  if (!deck || !Array.isArray(deck.entries) || deck.entries.length < 2) {
    await surfaceNotice('Add another tab to the deck before cycling.');
    return { cycled: false, reason: 'deck-too-small' };
  }

  const targetIndex = direction === 'next' ? deckNextIndex(deck.entries, deck.hostedIndex) : deckPrevIndex(deck.entries, deck.hostedIndex);
  if (targetIndex == null) {
    await surfaceNotice('Add another tab to the deck before cycling.');
    return { cycled: false, reason: 'deck-too-small' };
  }

  const targetEntry = deck.entries[targetIndex];
  let liveTab;
  try {
    liveTab = await browser.tabs.get(targetEntry.tabId);
  } catch {
    await surfaceNotice('That deck entry’s tab no longer exists — try “Add this tab to the deck” again.');
    return { cycled: false, reason: 'target-tab-gone' };
  }

  const result = await swapShare(liveTab, livePromo);
  if (!result.swapped) {
    // swapShare already surfaced its own honest notice (AC-213/214) — no
    // second, possibly-conflicting notice here.
    return { cycled: false, reason: result.reason };
  }

  await saveState({ deck: { entries: deck.entries, hostedIndex: targetIndex } });
  return { cycled: true };
}

// ---------------------------------------------------------------------------
// Remote tab control (AC-331..335, S5, v3) — base tier needs no permission;
// enhanced tier needs the optional Enhanced Control grant and is always
// scoped to the hosted tab (lib/remote.js#describeRemoteAction's shape has
// no parameter for "some other tab" — AC-334's safety guarantee is
// structural).
// ---------------------------------------------------------------------------

// Self-contained by contract (same discipline as lib/meet-present.js's
// injected function — these run in the PAGE via scripting.executeScript, so
// they must reference nothing outside their own body).
const REMOTE_ENHANCED_SCRIPTS = {
  scroll: () => {
    window.scrollBy({ top: Math.round(window.innerHeight * 0.8), left: 0, behavior: 'smooth' });
  },
  'media-toggle': () => {
    const media = document.querySelector('video, audio');
    if (!media) return { toggled: false };
    if (media.paused) media.play();
    else media.pause();
    return { toggled: true, paused: media.paused };
  },
  laser: () => {
    const id = 'tabrelay-laser-pointer';
    const existing = document.getElementById(id);
    if (existing) {
      existing.remove();
      return { active: false };
    }
    const dot = document.createElement('div');
    dot.id = id;
    Object.assign(dot.style, {
      position: 'fixed',
      top: '50%',
      left: '50%',
      width: '14px',
      height: '14px',
      borderRadius: '50%',
      background: 'red',
      zIndex: 2147483647,
      pointerEvents: 'none',
      boxShadow: '0 0 8px 2px rgba(255,0,0,0.6)',
    });
    document.body.appendChild(dot);
    document.addEventListener('mousemove', (event) => {
      dot.style.top = `${event.clientY}px`;
      dot.style.left = `${event.clientX}px`;
    });
    return { active: true };
  },
};

// Bug fix (live operator report — split-brain: sidebar showed live/managed,
// Remote Control said "Nothing is being presented right now"): every guard
// below resolves "what's live, and is it a TabRelay-managed share" through
// this ONE call — see lib/liveShare.js#resolveLiveShare's own header for the
// confirmed root cause (Firefox tags the Meet/calling tab, not the hosted
// one) and why a single shared resolver, not a per-call-site criterion, is
// the fix.
async function currentLiveShare(state) {
  const tabs = await browser.tabs.query({});
  return resolveLiveShare(state, tabs);
}

// Bug-fix audit: human-readable copy for every way runRemoteAction can fail
// to run — every one of these used to return with NO notice at all (see
// surfaceNotice's own doc comment for why that made a working button
// indistinguishable from a dead one while a share is live).
const REMOTE_ACTION_FAILURE_COPY = {
  locked: 'Turn on Enhanced Control first — this action needs it.',
  'no-hosted-tab': 'Nothing is being presented right now.',
  'unknown-action': 'That control isn’t available.',
  'action-failed': 'That remote action didn’t go through.',
};

/**
 * @param {string} actionId
 * @returns {Promise<{ok: boolean, reason?: string, result?: unknown}>}
 */
async function runRemoteAction(actionId) {
  const state = await loadState();
  const live = await currentLiveShare(state);
  const hostedTabId = live.hostedTabId;

  // AC-334: the outcome's target is ALWAYS derived from the hosted tab this
  // function looked up itself — nothing from the caller/message can steer it
  // at any other tab.
  const outcome = describeRemoteAction(actionId, { hostedTabId, hasEnhancedControl: state.enhancedControl });
  if (!outcome.runnable) {
    await surfaceNotice(REMOTE_ACTION_FAILURE_COPY[outcome.reason] ?? 'That control isn’t available right now.');
    return { ok: false, reason: outcome.reason };
  }

  const targetTabId = outcome.target.tabId;

  try {
    if (outcome.tier === 'base') {
      if (actionId === 'reload') await browser.tabs.reload(targetTabId);
      else if (actionId === 'back') await browser.tabs.goBack(targetTabId);
      else if (actionId === 'forward') await browser.tabs.goForward(targetTabId);
      else if (actionId === 'zoom-in' || actionId === 'zoom-out') {
        const current = await browser.tabs.getZoom(targetTabId);
        const next = nextZoomFactor(current, actionId === 'zoom-in' ? 'in' : 'out');
        await browser.tabs.setZoom(targetTabId, next);
      }
      return { ok: true };
    }

    const func = REMOTE_ENHANCED_SCRIPTS[actionId];
    if (!func) {
      await surfaceNotice(REMOTE_ACTION_FAILURE_COPY['unknown-action']);
      return { ok: false, reason: 'unknown-action' };
    }
    const results = await browser.scripting.executeScript({ target: { tabId: targetTabId }, func });
    return { ok: true, result: results?.[0]?.result };
  } catch (err) {
    console.warn(`TabRelay: remote action "${actionId}" failed`, err);
    await surfaceNotice(REMOTE_ACTION_FAILURE_COPY['action-failed']);
    return { ok: false, reason: 'action-failed' };
  }
}

/**
 * AC-326/327: a live confidence-thumbnail refresh is gated by the exact same
 * consolidated capability check the opt-in remote tier uses
 * (`lib/remote.js#canCaptureLiveThumbnail`) — it can never run without the
 * Enhanced Control grant, by construction, not by convention.
 */
async function refreshLiveThumbnail() {
  const state = await loadState();
  if (!canCaptureLiveThumbnail({ hasEnhancedControl: state.enhancedControl })) {
    return { ok: false, reason: 'locked' };
  }

  const live = await currentLiveShare(state);
  const hostedTabId = live.hostedTabId;
  if (hostedTabId == null) return { ok: false, reason: 'no-live-share' };

  try {
    const dataUrl = await browser.tabs.captureTab(hostedTabId, { format: 'jpeg', quality: 50 });
    return { ok: true, dataUrl: dataUrl ?? null };
  } catch (err) {
    console.warn('TabRelay: live thumbnail refresh failed', err);
    return { ok: false, reason: 'capture-failed' };
  }
}

// tabrelay-preshare-picker (Track P3, AC-382/385): background-executed,
// Enhanced-Control-gated, throttled thumbnail capture for the sidebar's
// pre-share picker — mirrors refreshLiveThumbnail's discipline exactly
// (same gate, same `captureTab({format:'jpeg', quality:50})` shape). Per the
// critic's remediation note: this handler stays STATELESS about the
// candidate set itself — the sidebar already computed the candidate list
// (lib/picker.js#buildCandidateList) and sends the tabIds it wants refreshed;
// the only thing this function keeps is the small in-memory, tabId-keyed
// thumbnail cache the throttle needs (never persisted to storage.local — no
// new state, per D3/§State).
const pickerThumbnailCache = new Map();

/**
 * @param {Array<number>|undefined} candidateTabIds  the tabIds the sidebar's
 *   rendered candidate list currently holds
 * @returns {Promise<Record<string, string>>} tabId -> dataUrl, only for the
 *   candidates the throttle admitted AND whose capture actually succeeded
 */
async function refreshPickerThumbnails(candidateTabIds) {
  const state = await loadState();
  // AC-382: without the grant, zero captureTab calls for ANY candidate tab —
  // checked first, before the throttle even runs.
  if (!state.enhancedControl) return {};

  const ids = Array.isArray(candidateTabIds) ? candidateTabIds : [];
  const now = Date.now();
  const results = {};
  let capturedThisRefresh = 0;

  for (const tabId of ids) {
    // AC-385: the pure throttle contract — min-interval + per-refresh budget
    // + cache TTL, all enforced here, none of it in the renderer.
    if (!shouldCaptureThumbnail(tabId, pickerThumbnailCache, now, { capturedThisRefresh })) continue;

    capturedThisRefresh += 1;
    try {
      const dataUrl = await browser.tabs.captureTab(tabId, { format: 'jpeg', quality: 50 });
      if (dataUrl) {
        pickerThumbnailCache.set(tabId, { dataUrl, ts: now });
        results[tabId] = dataUrl;
      }
    } catch (err) {
      // Honest, non-fatal: this candidate simply shows no thumbnail this
      // tick (the row already has its favicon/label) — never a fake image.
      console.warn('TabRelay: picker thumbnail capture failed', err);
    }
  }

  return results;
}

// ---------------------------------------------------------------------------
// Picker coaching (AC-321..322, S2, v3) — answers the meet-coach content
// script's hint request. The hint text is now a fixed, marker-naming string
// (see lib/coach.js#buildHintText's header for why it no longer embeds a
// captured tab title) — this stays `async` for interface stability even
// though it no longer needs to read storage.
// ---------------------------------------------------------------------------

async function buildCoachHint() {
  return buildHintText();
}

// ---------------------------------------------------------------------------
// Fast Share — the single context-aware entry point (AC-201..206, AC-210,
// AC-303/304/306/307)
// ---------------------------------------------------------------------------

async function runFastShare() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;

  const originWindowId = tab.windowId; // captured before any promotion can move this tab
  const hostname = hostnameFromUrl(tab.url);
  const promotability = assessPromotability(tab);
  const state = await loadState();

  const alreadyPromoted = Boolean(findPromotionByTabId(state.promotions, tab.id));
  const live = await currentLiveShare(state);
  const livePromo = live.mode === 'managed' ? live.promotion : null;
  const meetingTabs = await queryMeetingTabs();

  const decision = decideLaunchAction({
    promotability,
    isMeetingHost: hostname ? isMeetingHost(hostname) : false,
    alreadyPromoted,
    livePromotedShare: Boolean(livePromo),
    meetingTabPresent: meetingTabs.length > 0,
  });

  if (decision.action === 'present') {
    const { meetingTab } = await presentToMeeting(tab, meetingTabs);
    await saveState({ lastNotice: null });
    await refreshBadgeAndPopup();
    // AC-303/306: the SAME gesture opens the cockpit, in the meeting
    // window (never the chrome-stripped promoted window, PF-7/AC-306).
    await openCockpitSidebar(meetingTab ? meetingTab.windowId : originWindowId);
    return;
  }

  if (decision.action === 'stage-only') {
    await promoteTab(tab);
    await saveState({
      lastNotice: {
        reason: 'Staged — open a meeting when you’re ready, then Fast Share again to present it.',
        ts: Date.now(),
      },
    });
    await refreshBadgeAndPopup();
    // AC-303: staging alone is still a Present/Stage gesture — opens the
    // cockpit in the tab's own (normal) origin window.
    await openCockpitSidebar(originWindowId);
    return;
  }

  if (decision.action === 'swap') {
    await swapShare(tab, livePromo);
    return;
  }

  if (decision.action === 'focus-existing') {
    const existing = findPromotionByTabId(state.promotions, tab.id);
    if (existing) {
      try {
        await browser.windows.update(Number(existing.windowId), { focused: true });
      } catch {
        // Already focused in the overwhelming majority of invocations.
      }
    }
    return;
  }

  // 'direct' (not promotable) and 'guidance' (meeting host) both just bring
  // the current tab's window forward and surface the one-line reason. No
  // cockpit gesture here — this is not a present/stage action (AC-304's
  // spirit: only a genuine present/stage click spends the gesture).
  try {
    await browser.windows.update(tab.windowId, { focused: true });
  } catch {
    // Already focused in the overwhelming majority of invocations.
  }
  await surfaceNotice(decision.reason);
}

// ---------------------------------------------------------------------------
// Sidebar-initiated present/stage (bug fix — live operator report: "Present
// this tab to your meeting" did nothing when clicked in the sidebar cockpit;
// then, after the first fix, a follow-up report: the picker always returned
// the honest-null notice in the common single-window setup).
//
// Confirmed root causes (all real; the third only surfaced once the first
// two were fixed):
//  H1 (semantic) — the cockpit always lives in the MEETING window (AC-306),
//     so `tabs.query({active:true, currentWindow:true})` from a
//     sidebar-triggered message always resolves to the meeting tab itself.
//     `decideLaunchAction` correctly routes a meeting-host tab to guidance,
//     never promotion — so re-using `runFastShare` unmodified could never
//     present anything from where the sidebar lives, by construction.
//  H2 (permission) — a sidebar interaction is not one of the gesture types
//     that grants `activeTab` in Firefox, unlike a browser-action click,
//     context-menu item, or `commands` keyboard shortcut. `captureSnapshot`
//     (tabs.captureTab) already degrades honestly without it (AC-325); the
//     window-marking mechanism no longer needs it at all now that it's
//     `titlePreface` instead of an injected `document.title` (see
//     SHARING_MARKER) — so this fix also happens to close H2 structurally
//     for the marker, not just defensively.
//  H3 (picker regression) — the first fix's target picker excluded the
//     ENTIRE invoking (meeting) window, on the assumption the meeting always
//     lives in a dedicated window. In the common single-window setup (one
//     window holding both the Meet tab and the content tabs), that left zero
//     candidates, so the picker always returned null. Corrected to a
//     tab-level (not window-level) exclusion — see
//     `lib/launcher.js#pickSidebarPresentTarget`'s header for the revised,
//     two-tier semantics (documented gap-fill, not a named AC — flagged for
//     the plan's drift record; supersedes the original bug-fix-2 decision).
// ---------------------------------------------------------------------------

async function runSidebarPresent() {
  const state = await loadState();
  const [allTabs, meetingTabs] = await Promise.all([browser.tabs.query({}), queryMeetingTabs()]);

  const promotedTabIds = Object.values(state.promotions ?? {}).map((entry) => entry.hostedTabId);

  const target = pickSidebarPresentTarget(allTabs, {
    meetingTabIds: meetingTabs.map((t) => t.id),
    promotedTabIds,
  });

  if (!target) {
    // H2's non-negotiable requirement: never a silent no-op. Honest notice,
    // same channel every other skip/failure uses.
    await surfaceNotice('Nothing to present yet — open a content tab (slides, doc, or site), then try again.');
    return;
  }

  if (meetingTabs.length > 0) {
    await presentToMeeting(target, meetingTabs);
    await saveState({ lastNotice: null });
  } else {
    await promoteTab(target);
    await saveState({
      lastNotice: { reason: 'Staged — open a meeting when you’re ready, then present it.', ts: Date.now() },
    });
  }

  await refreshBadgeAndPopup();
  // No openCockpitSidebar() call here: this gesture originated INSIDE the
  // already-open sidebar (AC-303's "same gesture" requirement is already
  // satisfied by construction — there is nothing to open), and re-focusing
  // the meeting window would only fight presentToMeeting's own focus step.
}

// ---------------------------------------------------------------------------
// tabrelay-preshare-picker (Track P1, AC-361..366/396): the EXPLICIT pick
// from the sidebar's browsable candidate list. Distinct from
// runSidebarPresent above (the auto-pick keyboard/no-selection fallback,
// still list[0] of the very same eligibility rule — see
// lib/launcher.js#pickSidebarPresentTarget/lib/picker.js#buildCandidateList)
// and from runFastShare (the toolbar/keyboard path). The sidebar renderer
// computes the candidate list and sends the chosen tabId; this function never
// re-derives "what the list looked like" — it only re-validates the ONE
// chosen tab against fresh exclusions before acting (R4/AC-365).
// ---------------------------------------------------------------------------

/**
 * @param {number} tabId  the candidate the user actually clicked in the
 *   sidebar's browsable list
 */
async function runSidebarPresentTab(tabId) {
  let tab;
  try {
    // AC-364: in Firefox this REJECTS (it does not return null) once the tab
    // is gone — caught here, never left to bubble, never a silent no-op.
    tab = await browser.tabs.get(tabId);
  } catch (err) {
    console.warn('TabRelay: presentTab lookup rejected — the tab is likely gone', err);
    await surfaceNotice('That tab is no longer available — pick another.');
    return;
  }

  const state = await loadState();
  const meetingTabs = await queryMeetingTabs();
  const promotedTabIds = Object.values(state.promotions ?? {}).map((entry) => entry.hostedTabId);

  // AC-365 (R4, TOCTOU guard): re-validate against FRESHLY queried
  // meeting/promoted sets — the chosen tab may have become a meeting-host
  // tab or been promoted since the sidebar's list was rendered. Never trust
  // stale UI state for the real action, same discipline as
  // deckCycle/runSidebarPresent.
  if (meetingTabs.some((t) => t.id === tabId) || promotedTabIds.includes(tabId)) {
    await surfaceNotice('That tab is no longer available to present — pick another.');
    return;
  }

  const live = await currentLiveShare(state);
  const livePromo = live.mode === 'managed' ? live.promotion : null;

  // AC-361/362/363: reuse the v2 decision table wholesale — no parallel
  // logic. The sidebar path deliberately does not re-run privileged-scheme
  // checks (same as runSidebarPresent above): `promotability` is assumed
  // true by construction, `isMeetingHost`/`alreadyPromoted` are false by
  // construction (the tab was just re-validated against both sets above).
  const decision = decideLaunchAction({
    promotability: { promotable: true, reason: null },
    isMeetingHost: false,
    alreadyPromoted: false,
    livePromotedShare: Boolean(livePromo),
    meetingTabPresent: meetingTabs.length > 0,
  });

  if (decision.action === 'swap') {
    // AC-363: picking a candidate while a share is live swaps it in, rather
    // than creating a second promotion — inherits swapShare's PF-2/PF-3
    // handling wholesale.
    await swapShare(tab, livePromo);
  } else if (decision.action === 'present') {
    // AC-361
    await presentToMeeting(tab, meetingTabs);
    await saveState({ lastNotice: null });
  } else if (decision.action === 'stage-only') {
    // AC-362
    await promoteTab(tab);
    await saveState({
      lastNotice: { reason: 'Staged — open a meeting when you’re ready, then present it.', ts: Date.now() },
    });
  }
  // 'focus-existing'/'guidance'/'direct' are unreachable here by
  // construction (promotability is assumed promotable, and the tab was just
  // re-validated as neither a meeting host nor already promoted) — no branch
  // needed for them, same discipline as runSidebarPresent above.

  await refreshBadgeAndPopup();
  // AC-396: no openCockpitSidebar() call — this gesture originated INSIDE
  // the already-open sidebar, exactly like runSidebarPresent.
}

// ---------------------------------------------------------------------------
// sharingState -> badge/popup + share-end continuity (AC-221/222). AC-304:
// this reaction NEVER opens the sidebar — there is no user gesture here to
// spend, only an async platform event.
// ---------------------------------------------------------------------------

async function handleSharingChange(tab) {
  // Screen capture only — camera/mic going active is not a "share" for our
  // purposes (see lib/sharing.js#isScreenSharing) and must not trip
  // share-end continuity.
  if (!isScreenSharing(tab)) {
    const state = await loadState();
    // Bug fix: this used to match only the DIRECT route (`tab.id ===
    // entry.hostedTabId`), which never fires for a real production share —
    // Firefox clears sharingState on the Meet tab, not the hosted one, when
    // a genuine present-to-meeting share ends. `attributePromotion` (same
    // module/criteria `resolveLiveShare` uses) also recognises the
    // meeting-tab route, so share-end continuity now actually fires for the
    // flow this whole bug report came from.
    const promo = attributePromotion(state, tab.id);
    if (promo) {
      await endShare(Number(promo.windowId), promo.entry);
    }
  }

  await refreshBadgeAndPopup();
}

// CF-2 (v1, carried): module-level handle for the pending "revert the notice
// flash" timer, so a second skip/failure in quick succession restarts the
// flash window instead of stacking two independent reverts.
let noticeRevertTimer = null;

/**
 * Surface a one-line "why the launcher skipped/couldn't" reason via the
 * action button itself (badge text + tooltip) rather than a popup-only
 * rendering, which is unreachable from the toolbar in the exact moment the
 * user needs it (CF-2, v1). Reverts to the REAL steady state after
 * NOTICE_FLASH_MS by calling refreshBadgeAndPopup() again — never a
 * hardcoded "blank" — so a skip/failure that happens while some OTHER window
 * is actively sharing correctly reverts to the "LIVE" badge instead of
 * permanently clobbering it.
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

/**
 * Bug fix (live operator report — "all Remote Control buttons are dead
 * clicks, Stop presenting too"): `flashNotice` above ONLY ever touched the
 * toolbar badge/tooltip — it never wrote `lastNotice` to storage.local, and
 * `lib/hud.js`'s live-cockpit/live-unmanaged states used to hardcode
 * `notice: null` regardless. Together, that meant a guard-condition bail
 * (locked Enhanced Control tier, no hosted tab, a rejected deck-cycle move,
 * an empty/exhausted deck, ...) had NO visible surface at all while a share
 * was live — exactly when the sidebar's remote-control/deck/stop buttons are
 * clickable. A handful of call sites already separately paired their own
 * `saveState({lastNotice})` with `flashNotice` (inconsistently); this helper
 * is now the ONE way any code path surfaces a user-facing notice, so nothing
 * can flash the badge without also being visible in the cockpit body once
 * `lib/hud.js` reads `lastNotice` in every state (see buildLiveCockpit/
 * buildLiveUnmanaged).
 *
 * @param {string} reason
 */
async function surfaceNotice(reason) {
  await saveState({ lastNotice: { reason, ts: Date.now() } });
  await flashNotice(reason);
}

async function refreshBadgeAndPopup() {
  const tabs = await browser.tabs.query({});
  const sharingTabs = tabs.filter(isScreenSharing);

  // The toolbar icon ALWAYS opens the popup — an honest state view plus an
  // explicit, opt-in primary action. A bare click never auto-pops a window.
  // Only the badge tracks live state.
  await browser.action.setPopup({ popup: POPUP_PAGE });

  if (sharingTabs.length > 0) {
    await browser.action.setBadgeText({ text: 'LIVE' });
    await browser.action.setBadgeBackgroundColor({ color: '#d93025' });
    await browser.action.setTitle({ title: 'TabRelay — you’re live' });
  } else {
    await browser.action.setBadgeText({ text: '' });
    await browser.action.setTitle({ title: 'TabRelay — not sharing' });
  }
}

// ---------------------------------------------------------------------------
// Reconciliation (AC-C3 "no orphan", carried; AC-314 deck reconcile) + legacy
// migration (AC-241) + Enhanced Control grant re-sync: on every background
// wake (event pages re-run this whole script on wake) and whenever a window
// disappears.
// ---------------------------------------------------------------------------

async function reconcileOnWake() {
  await migrateLegacyStorage();

  const state = await loadState();
  const liveWindows = await browser.windows.getAll();
  const liveIds = liveWindows.map((w) => w.id);
  const { kept, orphaned } = reconcileOrphans(state.promotions, liveIds);

  const patch = {};
  if (orphaned.length > 0) {
    patch.promotions = kept;
  }

  if (state.deck) {
    const liveTabs = await browser.tabs.query({});
    const liveTabIds = new Set(liveTabs.map((t) => t.id));
    const reconciledDeck = reconcileDeck(state.deck, liveTabIds);
    if (
      reconciledDeck.hostedIndex !== state.deck.hostedIndex ||
      reconciledDeck.entries.length !== state.deck.entries.length
    ) {
      patch.deck = reconciledDeck;
    }
  }

  // Re-sync enhancedControl against the actual grant (belt-and-suspenders —
  // permissions.onAdded/onRemoved are the primary sync path, this just
  // guards against a wake that missed one, e.g. a browser restart).
  if (browser.permissions && typeof browser.permissions.contains === 'function') {
    try {
      const hasAllUrls = await browser.permissions.contains(ENHANCED_CONTROL_PERMISSIONS);
      if (hasAllUrls !== state.enhancedControl) {
        patch.enhancedControl = hasAllUrls;
      }
    } catch {
      // permissions API unavailable in this environment — leave as-is.
    }
  }

  if (Object.keys(patch).length > 0) {
    await saveState(patch);
  }

  await refreshBadgeAndPopup();
}

browser.windows.onRemoved.addListener(async (windowId) => {
  const state = await loadState();
  const patch = {};

  if (getPromotion(state.promotions, windowId)) {
    patch.promotions = removePromotion(state.promotions, windowId);
  }
  if (state.presentSession && String(state.presentSession.hostedWindowId) === String(windowId)) {
    patch.presentSession = null;
  }
  if (Object.keys(patch).length > 0) {
    await saveState(patch);
  }

  await refreshBadgeAndPopup();
});

// AC-333/335: keep `enhancedControl` in sync with the actual optional grant.
// Registered unconditionally — `permissions` is always available once
// `optional_permissions` is declared in the manifest.
if (browser.permissions?.onAdded?.addListener) {
  browser.permissions.onAdded.addListener((perms) => {
    if (perms?.origins?.includes('<all_urls>')) {
      saveState({ enhancedControl: true }).catch((err) => console.error('TabRelay: enhancedControl grant sync failed', err));
    }
  });
}

if (browser.permissions?.onRemoved?.addListener) {
  browser.permissions.onRemoved.addListener((perms) => {
    if (perms?.origins?.includes('<all_urls>')) {
      // AC-335: revoke re-locks immediately. Nothing else to do here —
      // runRemoteAction/refreshLiveThumbnail both re-check `enhancedControl`
      // fresh from storage on every call, so no in-flight capture/scripting
      // can straddle the revoke, and the sidebar re-renders via its own
      // storage.onChanged listener.
      saveState({ enhancedControl: false }).catch((err) => console.error('TabRelay: enhancedControl revoke sync failed', err));
    }
  });
}

// ---------------------------------------------------------------------------
// Entry points: toolbar action, keyboard commands, HUD popup/sidebar messages
// ---------------------------------------------------------------------------

// No action.onClicked launcher: the toolbar always opens the popup (see
// refreshBadgeAndPopup), so a bare click never auto-pops a window. Fast Share
// is explicit — the popup's primary button (a fastShare message) or the
// keyboard command below.
browser.commands.onCommand.addListener((command) => {
  if (command === 'fast-share') {
    return runFastShare().catch((err) => console.error('TabRelay: fast share failed', err));
  }
  if (command === 'deck-next') {
    return deckCycle('next').catch((err) => console.error('TabRelay: deck-next failed', err));
  }
  if (command === 'deck-prev') {
    return deckCycle('prev').catch((err) => console.error('TabRelay: deck-prev failed', err));
  }
  return undefined;
});

browser.runtime.onMessage.addListener((message) => {
  if (!message || typeof message.type !== 'string') return undefined;

  if (message.type === 'fastShare') {
    return runFastShare();
  }

  // Bug fix: the sidebar's Present-to-meeting/Stage-only buttons dispatch
  // this DISTINCT message (never 'fastShare') — see runSidebarPresent's own
  // header for why reusing runFastShare's "active tab of the invoking
  // window" logic can never work from inside the sidebar itself (AC-306
  // means that's always the meeting tab).
  if (message.type === 'presentFromSidebar') {
    return runSidebarPresent();
  }

  // tabrelay-preshare-picker: the EXPLICIT pick from the sidebar's browsable
  // candidate list — distinct from 'presentFromSidebar' (the auto-pick
  // fallback above) and from 'fastShare'. Carries the tabId the user
  // actually clicked (AC-361..366, 396).
  if (message.type === 'presentTab') {
    return runSidebarPresentTab(message.tabId);
  }

  // tabrelay-preshare-picker: background-executed, Enhanced-Control-gated,
  // throttled thumbnail refresh for the picker (AC-382/385). The sidebar
  // sends the candidate tabIds it wants refreshed; this handler stays
  // stateless about the candidate SET itself.
  if (message.type === 'refreshPickerThumbnails') {
    return refreshPickerThumbnails(message.tabIds);
  }

  if (message.type === 'restorePromoted') {
    return (async () => {
      const state = await loadState();
      const entry = getPromotion(state.promotions, message.windowId);
      await endShare(Number(message.windowId), entry);
      await refreshBadgeAndPopup();
    })();
  }

  // Meet-only: the popup/sidebar's real "Stop presenting" button. Inject a
  // one-shot click of Meet's own stop control into the presenting tab.
  // Scoped by host_permissions to meet.google.com — executeScript throws
  // (caught below) for any other tab, so a stray message can't reach a
  // non-Meet page. Returns the injected result so the caller can fall back
  // honestly if the control couldn't be found (AC-223).
  if (message.type === 'stopMeetPresenting') {
    return (async () => {
      try {
        const results = await browser.scripting.executeScript({
          target: { tabId: message.tabId },
          func: stopPresentingInPage,
        });
        const result = results?.[0]?.result;
        // A screen share ending fires tabs.onUpdated(sharingState) on its
        // own, which refreshes the badge/popup — but nudge it here too so
        // the HUD is correct immediately on a successful stop.
        if (result?.clicked) await refreshBadgeAndPopup();
        return result ?? { clicked: false, reason: 'no-result' };
      } catch (err) {
        console.warn('TabRelay: stop-presenting injection failed', err);
        return { clicked: false, reason: 'injection-failed' };
      }
    })();
  }

  // v3: share deck (AC-311..313).
  if (message.type === 'addToDeck') {
    return (async () => {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (!tab) return { added: false, reason: 'no-active-tab' };
      return addToDeck(tab);
    })();
  }

  if (message.type === 'deckNext') {
    return deckCycle('next');
  }

  if (message.type === 'deckPrev') {
    return deckCycle('prev');
  }

  // v3: remote tab control (AC-331/334).
  if (message.type === 'remoteAction') {
    return runRemoteAction(message.actionId);
  }

  // v3: Enhanced-Control-gated live thumbnail refresh (AC-326/327).
  if (message.type === 'refreshLiveThumbnail') {
    return refreshLiveThumbnail();
  }

  // v3: picker coaching hint request from content/meet-coach.js (AC-322).
  if (message.type === 'coachHintRequest') {
    return (async () => ({ hintText: await buildCoachHint() }))();
  }

  // v3: AC-307's manual retry from the popup's "Open cockpit" nudge button.
  if (message.type === 'openCockpit') {
    return (async () => {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (tab) await openCockpitSidebar(tab.windowId);
    })();
  }

  return undefined;
});

// Verified-fact #5 / #4 (v1, carried): `properties: ["sharingState"]`
// filtering is valid in Firefox despite MDN omitting it from the onUpdated
// docs, but the field itself is Firefox-only and undocumented —
// feature-detect the filter and degrade to an unfiltered listener (still
// correct, just less efficient) if registration throws.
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
  presentToMeeting,
  swapShare,
  handleSharingChange,
  endShare,
  refreshBadgeAndPopup,
  reconcileOnWake,
  migrateLegacyStorage,
  promoteTab,
  flashNotice,
  NOTICE_FLASH_MS,
  openCockpitSidebar,
  runSidebarPresent,
  runSidebarPresentTab,
  addToDeck,
  deckCycle,
  runRemoteAction,
  refreshLiveThumbnail,
  refreshPickerThumbnails,
  buildCoachHint,
  captureSnapshot,
};
