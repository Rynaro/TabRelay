// lib/liveShare.js — the SINGLE source of truth for "is a share live right
// now, and if so is it a TabRelay-managed one" (`resolveLiveShare`). Both
// popup.js/sidebar.js (which feed lib/hud.js#buildHudModel) and every
// background.js action guard (runRemoteAction, deckCycle, addToDeck,
// runFastShare's swap decision, refreshLiveThumbnail, and share-end
// continuity) MUST resolve liveness/attribution through this module — no
// criterion is duplicated anywhere else (grep for `sharingState.screen` /
// `hostedTabId ===` outside this file to confirm).
//
// BUG FIX (live operator report — split-brain): "the sidebar cockpit renders
// the LIVE state (remote controls, deck strip visible), but clicking Remote
// Control surfaces 'Nothing is being presented right now.'"
//
// Root cause: Firefox sets `tabs.Tab.sharingState.screen` on the tab that
// *calls* `getDisplayMedia()` — for TabRelay's present-to-meeting flow,
// that's the Meet tab, since "Present now" lives on Meet's own page — NOT on
// the tab whose content is actually being shown (the promoted/hosted tab,
// living in its own dedicated 🎯 window, per `promoteTab`). Every prior
// liveness criterion in this codebase assumed the opposite:
//  - `background.js#currentHostedTabId` -> `lib/promotions.js#findLivePromotion`
//    checked whether some *sharing* tab id was a promotion's `hostedTabId`.
//  - `popup.js`/`sidebar.js`'s `loadView()` checked the exact same thing via
//    `findPromotionByTabId(promotions, sharingTabs[0].id)`.
// Both call sites encode the SAME (wrong, for this flow) criterion, so they
// never actually disagreed with each other about the concrete "is X the
// hosted tab" question — but neither could ever resolve a hosted tab for a
// genuine, live, TabRelay-initiated share, while the cockpit's coarser
// "is *anything* sharing" signal (`sharingTab` truthy alone drives the
// "You're live" banner AND, via `withSidebarRemoteEverywhere`, the always-
// visible remote-control row, independent of whether `promo` resolved) still
// lit up, since the Meet tab genuinely is sharing. The result, from the
// user's seat: a cockpit that looks live and in control, sitting on top of
// action guards that can never find anything to act on — a split-brain
// between "is live" and "can resolve what's live."
//
// Fix: attribute a live share to a TabRelay promotion via EITHER of two
// routes, both checked per currently-sharing tab:
//   (a) direct    — the sharing tab IS the promotion's hosted tab. Covers a
//       hypothetical/future Firefox that tags the captured tab itself, and
//       keeps every existing swap/deck-cycle unit test (which models this
//       directly, with no Meet tab involved at all) meaningful and green.
//   (b) attributed — the sharing tab is the exact tab `presentSession`
//       recorded as "the meeting tab" for a promotion that still exists.
//       This is the route that fires for the real production flow this bug
//       report came from: `presentToMeeting` already recorded, at present
//       time, which meeting tab a promotion was presented to (validated via
//       `lib/meeting.js#isMeetingHost` at record time) — this module just
//       trusts that record rather than re-deriving it, and re-checks it's
//       still the tab actually reporting as sharing right now.
//
// Deterministic tie-break: if more than one promotion is attributable at
// once (a synthetic/edge case outside the normal one-live-share model), the
// most recently created promoted window wins — Firefox (and this codebase's
// own mock) assigns window ids monotonically, so the highest numeric window
// id is the most recent. This is a documented, deterministic choice, not a
// guess (see `pickMostRecent`).
//
// Honest boundary: a share manually (re-)picked from within an
// already-staged/idle promotion, without ever going through the
// present-to-meeting gesture again (so nothing ever recorded which meeting
// tab it belongs to), and where Firefox tags the calling tab rather than the
// hosted one, cannot be attributed by this resolver — `resolveLiveShare`
// honestly reports `mode: "unmanaged"` rather than guessing. Same "never
// fake it" discipline the rest of this codebase already follows (AC-325's
// snapshot fallback, etc).

import { isScreenSharing } from './sharing.js';
import { findPromotionByTabId } from './promotions.js';

/**
 * @typedef {object} LiveShareResolution
 * @property {"none"|"unmanaged"|"managed"} mode
 * @property {number|null} meetingTabId   the tab attributed as "presenting into the meeting", if known
 * @property {number|null} hostedTabId    the tab to act on (remote control / deck / stop), if managed
 * @property {{windowId: string, entry: object}|null} promotion
 * @property {object|null} sharingTab     the tab Firefox is reporting as actively screen-sharing (chosen one, if several)
 */

function windowIdNum(windowId) {
  const n = Number(windowId);
  return Number.isFinite(n) ? n : -Infinity;
}

/**
 * Find the promotion (if any) a given tab id is attributed to — either
 * because it IS that promotion's hosted tab (direct route), or because it's
 * the meeting tab `presentSession` recorded for a promotion that still
 * exists (attributed route). This is the single per-tab attribution
 * primitive both `resolveLiveShare` (below, "what's live right now") and
 * `background.js#handleSharingChange` (share-end continuity — "did the
 * share THIS specific, now-stopped tab was attributed to just end") build
 * on, so neither re-derives its own version of the criteria.
 *
 * @param {{promotions?: Record<string, object>|null, presentSession?: {hostedWindowId: number|string, meetingTabId: number}|null}} state
 * @param {number} tabId
 * @returns {{windowId: string, entry: object}|null}
 */
export function attributePromotion(state, tabId) {
  const direct = findPromotionByTabId(state?.promotions, tabId);
  if (direct) return direct;

  const session = state?.presentSession ?? null;
  if (session && session.meetingTabId === tabId) {
    const entry = state?.promotions ? state.promotions[String(session.hostedWindowId)] : undefined;
    if (entry) return { windowId: String(session.hostedWindowId), entry };
  }

  return null;
}

/**
 * Deterministic tie-break for more than one attributable candidate at once
 * (see the module header) — the most recently created promoted window wins.
 *
 * @param {Array<{promotion: {windowId: string, entry: object}, sharingTab: object}>} candidates
 */
function pickMostRecent(candidates) {
  return candidates.reduce((best, c) => (windowIdNum(c.promotion.windowId) > windowIdNum(best.promotion.windowId) ? c : best));
}

/**
 * @param {{promotions?: Record<string, object>|null, presentSession?: {hostedWindowId: number|string, meetingTabId: number}|null}} state
 * @param {Array<{id: number, sharingState?: object}>} tabsSnapshot  a `browser.tabs.query({})` result
 * @returns {LiveShareResolution}
 */
export function resolveLiveShare(state, tabsSnapshot) {
  const tabs = Array.isArray(tabsSnapshot) ? tabsSnapshot : [];
  const sharingTabs = tabs.filter(isScreenSharing);

  if (sharingTabs.length === 0) {
    return { mode: 'none', meetingTabId: null, hostedTabId: null, promotion: null, sharingTab: null };
  }

  const candidates = [];
  for (const sharingTab of sharingTabs) {
    const promotion = attributePromotion(state, sharingTab.id);
    if (promotion) candidates.push({ promotion, sharingTab });
  }

  if (candidates.length === 0) {
    return { mode: 'unmanaged', meetingTabId: null, hostedTabId: null, promotion: null, sharingTab: sharingTabs[0] };
  }

  const chosen = pickMostRecent(candidates);
  const isAttributedRoute = chosen.sharingTab.id !== chosen.promotion.entry.hostedTabId;
  const session = state?.presentSession ?? null;
  const meetingTabId = isAttributedRoute
    ? chosen.sharingTab.id
    : session && String(session.hostedWindowId) === String(chosen.promotion.windowId)
      ? session.meetingTabId ?? null
      : null;

  return {
    mode: 'managed',
    meetingTabId,
    hostedTabId: chosen.promotion.entry.hostedTabId,
    promotion: chosen.promotion,
    sharingTab: chosen.sharingTab,
  };
}
