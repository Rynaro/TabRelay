// lib/state.js — the single storage.local shape (v2 redesign, S5) and small
// pure helpers around it. Kept separate from background.js so "what does a
// fresh install's state look like" is unit-testable without touching
// `browser.storage`.
//
// v2 change (AC-241/242, shape-memory retirement): the `origins` key (v1's
// per-origin share-shape memory module, retired) is gone entirely — no
// default, no field, nothing reads or writes it any more. A legacy install upgrading
// from v1 may still have an `origins` key sitting in storage.local; dropping
// that stale key is a background-wake migration (background.js, not this
// module — see `migrateLegacyStorage`), because it needs `browser.storage`.
//
// v2 additions: `presentSession` (S3 continuity: attributes a live share to
// the meeting tab it was presented to, so share-end can refocus it) and
// `settings.autoReturnToMeeting` (S5: the one remaining options-page toggle).
// `capabilities.swapIntoPopupWindow` records the R1/PF-2 fallback fact — see
// background.js#promoteTab and the README's platform-facts section.
//
// v3 additions (tabrelay-cockpit-and-deck):
//  - `capabilities.windowCaptureFollowsActiveTab` — the PF-3 fact, same
//    "cheap to flip" shape as `swapIntoPopupWindow`: assumed true until a
//    live smoke (or an operator) ever learns otherwise, at which point
//    `lib/hud.js` surfaces the AC-315 degradation notice instead of
//    silently cycling the deck as if capture were following it.
//  - `cockpitNudge` — AC-307: set when `sidebarAction.open()` ever throws
//    (PF-6 false for this session), so the popup can offer a manual
//    "Open cockpit" retry instead of silently doing nothing.
//  - `deck` — Track 2's ordered share deck (`lib/deck.js`), or null before
//    the first tab is ever added to one.
//  - `snapshot` — Track 3's one-shot, promote-time confidence capture
//    (`{dataUrl, title, favIconUrl, ts}`), or null.
//  - `enhancedControl` — whether the optional `<all_urls>` "Enhanced
//    Control" permission is currently granted (background.js keeps this in
//    sync via `permissions.onAdded`/`onRemoved`, never by assuming).

/**
 * @typedef {object} PromotionEntry
 * @property {number} hostedTabId
 * @property {number} originWindowId
 * @property {number} originIndex
 * @property {string|null} originalTitle
 * @property {Array<{tabId: number, originWindowId: number, originIndex: number, originalTitle: string|null}>} swappedOut
 */

/**
 * @typedef {object} DeckEntry
 * @property {number} tabId
 * @property {string|null} title
 * @property {string|null} favIconUrl
 * @property {number} originWindowId
 * @property {number} originIndex
 */

/**
 * @typedef {object} TabRelayState
 * @property {Record<string, PromotionEntry>} promotions
 * @property {{hostedWindowId: number, meetingTabId: number, ts: number}|null} presentSession
 * @property {{reason: string, ts: number}|null} lastNotice
 * @property {{autoReturnToMeeting: boolean}} settings
 * @property {{swapIntoPopupWindow: boolean, windowCaptureFollowsActiveTab: boolean}} capabilities
 * @property {boolean} cockpitNudge
 * @property {{entries: DeckEntry[], hostedIndex: number}|null} deck
 * @property {{dataUrl: string|null, title: string|null, favIconUrl: string|null, ts: number}|null} snapshot
 * @property {boolean} enhancedControl
 */

/**
 * @returns {TabRelayState}
 */
export function defaultState() {
  return {
    promotions: {},
    presentSession: null,
    lastNotice: null,
    settings: { autoReturnToMeeting: true },
    capabilities: { swapIntoPopupWindow: true, windowCaptureFollowsActiveTab: true },
    cockpitNudge: false,
    deck: null,
    snapshot: null,
    enhancedControl: false,
  };
}

/**
 * Shallow-merge a partial state patch onto a base state, defaulting missing
 * top-level keys. Never mutates either argument. (Top-level only, matching
 * how `browser.storage.local.set(patch)` itself merges — nested objects like
 * `settings`/`capabilities` are replaced wholesale by a patch that names
 * them, same as storage.local's own semantics.)
 *
 * @param {Partial<TabRelayState>|undefined|null} base
 * @param {Partial<TabRelayState>} patch
 * @returns {TabRelayState}
 */
export function mergeState(base, patch) {
  const b = { ...defaultState(), ...(base ?? {}) };
  return { ...b, ...patch };
}
