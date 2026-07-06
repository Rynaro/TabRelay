// lib/deck.js — Track 2 (v3): the ordered share deck. Pure operations over
// `state.deck` (`{ entries: DeckEntry[], hostedIndex: number }`). Browser-free
// so registering/cycling/reconciling entries is unit-testable without any
// browser.* mocking; background.js wires the actual tabs.move/tabs.query
// calls around this (deck-next/deck-prev cycling literally rides v2's
// `swapShare` — see background.js#deckCycle).

/**
 * @typedef {object} DeckEntry
 * @property {number} tabId
 * @property {string|null} title
 * @property {string|null} favIconUrl
 * @property {number} originWindowId
 * @property {number} originIndex
 */

/**
 * @typedef {object} DeckState
 * @property {DeckEntry[]} entries
 * @property {number} hostedIndex  index into `entries` of the tab currently hosted in the shared window
 */

/**
 * Append a new, ordered entry to the deck (AC-311). A tab already present is
 * left alone (no duplicate entries) — returns a new array either way, never
 * mutates the input.
 *
 * @param {DeckEntry[]|undefined|null} entries
 * @param {DeckEntry} entry
 * @returns {DeckEntry[]}
 */
export function addEntry(entries, entry) {
  const list = Array.isArray(entries) ? entries : [];
  if (list.some((e) => e.tabId === entry.tabId)) return list.slice();
  return [...list, entry];
}

/**
 * @param {DeckEntry[]|undefined|null} entries
 * @param {number} tabId
 * @returns {number} index, or -1 if not present
 */
export function indexOfTab(entries, tabId) {
  if (!Array.isArray(entries)) return -1;
  return entries.findIndex((e) => e.tabId === tabId);
}

/**
 * The index to cycle to on deck-next (AC-312): wraps around; null when the
 * deck doesn't have at least two distinct entries to cycle between.
 *
 * @param {DeckEntry[]|undefined|null} entries
 * @param {number} hostedIndex
 * @returns {number|null}
 */
export function nextIndex(entries, hostedIndex) {
  if (!Array.isArray(entries) || entries.length < 2) return null;
  const from = Number.isInteger(hostedIndex) && hostedIndex >= 0 && hostedIndex < entries.length ? hostedIndex : 0;
  const idx = (from + 1) % entries.length;
  return idx === from ? null : idx;
}

/**
 * The index to cycle to on deck-prev (AC-313): wraps around; null when the
 * deck doesn't have at least two distinct entries to cycle between.
 *
 * @param {DeckEntry[]|undefined|null} entries
 * @param {number} hostedIndex
 * @returns {number|null}
 */
export function prevIndex(entries, hostedIndex) {
  if (!Array.isArray(entries) || entries.length < 2) return null;
  const from = Number.isInteger(hostedIndex) && hostedIndex >= 0 && hostedIndex < entries.length ? hostedIndex : 0;
  const idx = (from - 1 + entries.length) % entries.length;
  return idx === from ? null : idx;
}

/**
 * Drop deck entries whose tab no longer exists (AC-314, wake reconciliation).
 * Re-clamps `hostedIndex` if the previously-hosted entry itself was dropped
 * (falls back to 0 — background.js's own live-promotion lookup is the real
 * source of truth for "what's actually hosted right now" and will correct
 * this further on the next cycle/reconcile).
 *
 * @param {DeckState|undefined|null} deck
 * @param {Iterable<number>} liveTabIds
 * @returns {DeckState}
 */
export function reconcileDeck(deck, liveTabIds) {
  if (!deck || !Array.isArray(deck.entries) || deck.entries.length === 0) {
    return { entries: [], hostedIndex: 0 };
  }

  const live = liveTabIds instanceof Set ? liveTabIds : new Set(liveTabIds ?? []);
  const hostedTabId = deck.entries[deck.hostedIndex]?.tabId;
  const entries = deck.entries.filter((e) => live.has(e.tabId));
  const hostedIndex = Math.max(indexOfTab(entries, hostedTabId), 0);

  return { entries, hostedIndex };
}
