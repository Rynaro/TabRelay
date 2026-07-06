// lib/remote.js — Track 4 (v3): remote tab control, two tiers. Pure decision
// layer only — background.js wires the actual tabs.*/scripting.* calls this
// describes; nothing here touches browser.* so it's unit-testable directly.
//
// Base tier (ships default, no permission): tabs.reload/goBack/goForward/
// setZoom are documented no-permission APIs (MDN, re-verified 2026-07-06) —
// they act on a tab by id and expose no page content. Enhanced tier
// (scroll/media-toggle/laser) needs `scripting` into the hosted tab's
// *arbitrary* origin, which requires the optional `<all_urls>` grant —
// default OFF, runtime-requested from a cockpit gesture (see background.js).
//
// Consolidation (spec "Track 4 decision"): the SAME Enhanced Control grant
// also gates Track 3's live-refreshing confidence thumbnail (AC-326/327) —
// `canCaptureLiveThumbnail` below is the one shared capability check both
// features call, so neither can ever run an `<all_urls>`-requiring capture/
// script without the grant.

export const BASE_ACTIONS = ['reload', 'back', 'forward', 'zoom-in', 'zoom-out'];
export const ENHANCED_ACTIONS = ['scroll', 'media-toggle', 'laser'];

export function isBaseAction(actionId) {
  return BASE_ACTIONS.includes(actionId);
}

export function isEnhancedAction(actionId) {
  return ENHANCED_ACTIONS.includes(actionId);
}

// Firefox's own standard zoom steps (View > Zoom), used so "zoom in/out"
// lands on familiar increments rather than an arbitrary +/-10%.
const ZOOM_LEVELS = [0.3, 0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.2, 1.33, 1.5, 1.7, 2, 2.4, 3];

/**
 * @param {number} current  the tab's current zoom factor (`tabs.getZoom`)
 * @param {"in"|"out"} direction
 * @returns {number} the next zoom factor to pass to `tabs.setZoom`
 */
export function nextZoomFactor(current, direction) {
  const c = typeof current === 'number' && Number.isFinite(current) ? current : 1;
  let closest = 0;
  for (let i = 1; i < ZOOM_LEVELS.length; i += 1) {
    if (Math.abs(ZOOM_LEVELS[i] - c) < Math.abs(ZOOM_LEVELS[closest] - c)) closest = i;
  }
  const nextIdx = direction === 'in' ? Math.min(closest + 1, ZOOM_LEVELS.length - 1) : Math.max(closest - 1, 0);
  return ZOOM_LEVELS[nextIdx];
}

/**
 * @typedef {object} RemoteActionOutcome
 * @property {boolean} runnable
 * @property {"base"|"enhanced"} [tier]
 * @property {string} [reason]  set when !runnable
 * @property {{tabId: number}} [target]  set when runnable
 */

/**
 * Decide whether/how a remote-control action can run right now (AC-331,
 * AC-332, AC-334). Base actions never need the grant; enhanced actions need
 * `hasEnhancedControl`. Scoping is ALWAYS the hosted tab — this function
 * takes only `hostedTabId`, never an arbitrary target, so there is no
 * parameter shape that could point scripting at any other tab (AC-334's
 * safety guarantee is structural, not just a convention).
 *
 * @param {string} actionId
 * @param {{hostedTabId: number|null, hasEnhancedControl?: boolean}} input
 * @returns {RemoteActionOutcome}
 */
export function describeRemoteAction(actionId, { hostedTabId = null, hasEnhancedControl = false } = {}) {
  if (isBaseAction(actionId)) {
    if (hostedTabId == null) return { runnable: false, tier: 'base', reason: 'no-hosted-tab' };
    return { runnable: true, tier: 'base', target: { tabId: hostedTabId } };
  }

  if (isEnhancedAction(actionId)) {
    if (!hasEnhancedControl) return { runnable: false, tier: 'enhanced', reason: 'locked' };
    if (hostedTabId == null) return { runnable: false, tier: 'enhanced', reason: 'no-hosted-tab' };
    return { runnable: true, tier: 'enhanced', target: { tabId: hostedTabId } };
  }

  return { runnable: false, reason: 'unknown-action' };
}

/**
 * AC-327: the one gate a live-refreshing confidence-card capture must pass —
 * shared with the opt-in remote tier by design (one consolidated grant, not
 * two — see the spec's "Consolidation" rationale).
 *
 * @param {{hasEnhancedControl?: boolean}} input
 * @returns {boolean}
 */
export function canCaptureLiveThumbnail({ hasEnhancedControl = false } = {}) {
  return Boolean(hasEnhancedControl);
}
