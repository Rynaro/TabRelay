// lib/promotions.js — pure operations over the `promotions` map
// ({ [windowId]: {tabId, originWindowId, originIndex, originalTitle} }),
// per spec §5 state shape. windowId keys are normalized to strings (JSON /
// storage.local object keys are always strings; browser.windows ids are
// numbers) so callers can pass either.
//
// Kept side-effect-free and browser.*-free so promotion bookkeeping and
// reconciliation (AC-C3: "no orphan" windows/entries) are unit-testable
// without mocking any WebExtension API.

/**
 * @typedef {object} PromotionEntry
 * @property {number} tabId
 * @property {number} originWindowId
 * @property {number} originIndex
 * @property {string|null} originalTitle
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
 * Find the promotion (if any) whose *promoted tab* is tabId — used to
 * decide whether an active share was staged via tab-promotion (feeds
 * lib/shape.js#deriveShape) and to power the popup's "Restore promoted tab"
 * affordance.
 *
 * @param {Record<string, PromotionEntry>|undefined|null} promotions
 * @param {number} tabId
 * @returns {{windowId: string, entry: PromotionEntry}|null}
 */
export function findPromotionByTabId(promotions, tabId) {
  if (!promotions) return null;
  for (const [windowId, entry] of Object.entries(promotions)) {
    if (entry?.tabId === tabId) {
      return { windowId, entry };
    }
  }
  return null;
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
