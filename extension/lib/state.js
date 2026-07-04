// lib/state.js — the single storage.local shape (spec §5) and small pure
// helpers around it. Kept separate from background.js so "what does a fresh
// install's state look like" and "how do we merge a partial patch" are
// unit-testable without touching `browser.storage`.

/**
 * @typedef {object} TabRelayState
 * @property {Record<string, {shape: string, observedKind: string|null, lastUsed: number}>} origins
 * @property {Record<string, {tabId: number, originWindowId: number, originIndex: number, originalTitle: string|null}>} promotions
 */

/**
 * @returns {TabRelayState}
 */
export function defaultState() {
  return { origins: {}, promotions: {} };
}

/**
 * Shallow-merge a partial state patch onto a base state, defaulting missing
 * top-level keys. Never mutates either argument.
 *
 * @param {Partial<TabRelayState>|undefined|null} base
 * @param {Partial<TabRelayState>} patch
 * @returns {TabRelayState}
 */
export function mergeState(base, patch) {
  const b = { ...defaultState(), ...(base ?? {}) };
  return { ...b, ...patch };
}
