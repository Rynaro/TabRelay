// lib/promotions.js — pure operations over the `promotions` map
// ({ [windowId]: PromotionEntry }), per the v2 state shape (spec §5, redesign).
//
// v2 schema change (S2 live share-swap): the entry's promoted-tab field is
// renamed `tabId` -> `hostedTabId` (the tab CURRENTLY hosted in the promoted
// window — it changes across a live swap), and gains `swappedOut`: an
// append-only history of every tab this promotion has ever hosted and since
// released, each carrying its own restore coordinates. `swapShare` (in
// background.js) already returns each swapped-out tab home immediately for a
// snappy UI (AC-212), but the entry keeps the record too so `endShare`/
// `restorePromoted` can multi-restore defensively at share-end (AC-221) even
// if an individual immediate restore silently failed (origin window closed
// mid-share, etc.) — restoring an already-correctly-placed tab a second time
// is a harmless no-op, so this is belt-and-suspenders, not a correctness
// requirement for the common case.
//
// Kept side-effect-free and browser.*-free so promotion bookkeeping,
// swap-entry construction, and reconciliation (AC-C3 "no orphan") are
// unit-testable without mocking any WebExtension API.

/**
 * @typedef {object} RestoreTarget
 * @property {number} tabId
 * @property {number} originWindowId
 * @property {number} originIndex
 * @property {string|null} originalTitle
 */

/**
 * @typedef {object} PromotionEntry
 * @property {number} hostedTabId       the tab currently hosted in the promoted window
 * @property {number} originWindowId    where hostedTabId came from
 * @property {number} originIndex
 * @property {string|null} originalTitle
 * @property {RestoreTarget[]} swappedOut  tabs this promotion has previously hosted and released
 */

function key(windowId) {
  return String(windowId);
}

/**
 * @param {Record<string, PromotionEntry>|undefined|null} promotions
 * @param {number|string} windowId
 * @param {PromotionEntry} entry
 * @returns {Record<string, PromotionEntry>} new map (input not mutated)
 */
export function addPromotion(promotions, windowId, entry) {
  return { ...(promotions ?? {}), [key(windowId)]: entry };
}

/**
 * @param {Record<string, PromotionEntry>|undefined|null} promotions
 * @param {number|string} windowId
 * @returns {Record<string, PromotionEntry>} new map (input not mutated)
 */
export function removePromotion(promotions, windowId) {
  const next = { ...(promotions ?? {}) };
  delete next[key(windowId)];
  return next;
}

/**
 * @param {Record<string, PromotionEntry>|undefined|null} promotions
 * @param {number|string} windowId
 * @returns {PromotionEntry|null}
 */
export function getPromotion(promotions, windowId) {
  if (!promotions) return null;
  return promotions[key(windowId)] ?? null;
}

/**
 * Find the promotion (if any) whose *currently hosted tab* is tabId — powers
 * CF-3 (re-invoke on an already-promoted tab focuses instead of re-promoting,
 * AC-204), the popup's "Restore promoted tab" affordance, and share-end
 * attribution.
 *
 * @param {Record<string, PromotionEntry>|undefined|null} promotions
 * @param {number} tabId
 * @returns {{windowId: string, entry: PromotionEntry}|null}
 */
export function findPromotionByTabId(promotions, tabId) {
  if (!promotions) return null;
  for (const [windowId, entry] of Object.entries(promotions)) {
    if (entry?.hostedTabId === tabId) {
      return { windowId, entry };
    }
  }
  return null;
}

/**
 * Find the promotion (if any) that is *actually live* right now — i.e. whose
 * hosted tab id is in the given set of currently screen-sharing tab ids
 * (AC-210: routes fast-share to swap only while a promoted window is
 * genuinely capturing). Kept pure: background.js computes the sharing-tab-id
 * set from `browser.tabs.query({})` + `isScreenSharing`, this just matches it
 * against the bookkeeping.
 *
 * @param {Record<string, PromotionEntry>|undefined|null} promotions
 * @param {Iterable<number>} sharingTabIds
 * @returns {{windowId: string, entry: PromotionEntry}|null}
 */
export function findLivePromotion(promotions, sharingTabIds) {
  const ids = sharingTabIds instanceof Set ? sharingTabIds : new Set(sharingTabIds ?? []);
  for (const [windowId, entry] of Object.entries(promotions ?? {})) {
    if (ids.has(entry?.hostedTabId)) {
      return { windowId, entry };
    }
  }
  return null;
}

/**
 * Build the next entry for a live swap: the incoming tab becomes the hosted
 * tab, and the previously-hosted tab is appended to `swappedOut` (its restore
 * coordinates preserved) — pure bookkeeping only; background.js#swapShare
 * performs the actual `tabs.move` calls (moving the new tab in, the old tab
 * home) around this.
 *
 * @param {PromotionEntry} entry  the entry before the swap
 * @param {RestoreTarget} incoming  the tab now being hosted
 * @returns {PromotionEntry}
 */
export function withSwap(entry, incoming) {
  const swappedOut = [
    ...(entry?.swappedOut ?? []),
    {
      tabId: entry.hostedTabId,
      originWindowId: entry.originWindowId,
      originIndex: entry.originIndex,
      originalTitle: entry.originalTitle,
    },
  ];

  return {
    hostedTabId: incoming.tabId,
    originWindowId: incoming.originWindowId,
    originIndex: incoming.originIndex,
    originalTitle: incoming.originalTitle,
    swappedOut,
  };
}

/**
 * Every tab a promotion needs to restore on share-end (AC-221): the
 * currently-hosted tab plus every tab it has ever swapped out, normalized to
 * the same `RestoreTarget` shape.
 *
 * @param {PromotionEntry} entry
 * @returns {RestoreTarget[]}
 */
export function allRestoreTargets(entry) {
  if (!entry) return [];
  return [
    {
      tabId: entry.hostedTabId,
      originWindowId: entry.originWindowId,
      originIndex: entry.originIndex,
      originalTitle: entry.originalTitle,
    },
    ...(entry.swappedOut ?? []),
  ];
}

/**
 * Reconcile the promotion map against the set of window ids that actually
 * still exist (`browser.windows.getAll()` at background wake, or the single
 * id from a `windows.onRemoved` event). Any promotion entry pointing at a
 * window that no longer exists is dropped — this is the defensive-demote
 * bookkeeping behind AC-C3 ("no orphan"): if the user closed the promoted
 * popup window directly (bypassing the Restore button), the tab living
 * inside it is gone too (it was the window's only tab), so there is nothing
 * left to move — we just stop remembering the dead entry.
 *
 * @param {Record<string, PromotionEntry>|undefined|null} promotions
 * @param {Iterable<number|string>} liveWindowIds
 * @returns {{kept: Record<string, PromotionEntry>, orphaned: Array<{windowId: string, entry: PromotionEntry}>}}
 */
export function reconcileOrphans(promotions, liveWindowIds) {
  const live = new Set(Array.from(liveWindowIds, key));
  const kept = {};
  const orphaned = [];

  for (const [windowId, entry] of Object.entries(promotions ?? {})) {
    if (live.has(windowId)) {
      kept[windowId] = entry;
    } else {
      orphaned.push({ windowId, entry });
    }
  }

  return { kept, orphaned };
}
