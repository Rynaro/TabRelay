// lib/sharing.js — pure helpers over Firefox's `tabs.Tab.sharingState`.
//
// CAVEAT (verified-fact #4, see spec addendum): `sharingState` is a
// Firefox-only field, no longer documented on MDN. Every accessor here is
// absence-tolerant (optional chaining, no throws on missing/undefined
// shapes) so a future Firefox removing/renaming the field degrades
// gracefully instead of throwing inside the background event page.

/**
 * @typedef {object} SharingState
 * @property {"Screen"|"Window"|"Application"|undefined} [screen]
 * @property {boolean} [camera]
 * @property {boolean} [microphone]
 */

/**
 * True if the given tab-like object is actively sharing anything
 * (screen/window/application capture, camera, or microphone).
 *
 * @param {{sharingState?: SharingState}} tab
 * @returns {boolean}
 */
export function isSharing(tab) {
  const s = tab?.sharingState;
  return Boolean(s && (s.screen || s.camera || s.microphone));
}

/**
 * True if the tab is actively sharing a *screen surface* (entire screen, a
 * window, or an application window) — i.e. a real screen capture, NOT merely
 * camera/microphone.
 *
 * This is the predicate every TabRelay decision keys on: the LIVE badge, the
 * toolbar HUD-popup swap, auto-demote, and "is this the tab that's sharing?".
 * The whole extension is about *screen*-share friction, so joining a meeting
 * with your camera/mic on must NOT flip the extension into its sharing state
 * — doing so used to hijack the toolbar away from the Fast Share launcher and
 * light up a "LIVE" badge at the exact moment you're about to present. Use
 * `isSharing` (any A/V capture) only for the human-readable description below.
 *
 * @param {{sharingState?: SharingState}} tab
 * @returns {boolean}
 */
export function isScreenSharing(tab) {
  return Boolean(tab?.sharingState?.screen);
}

/**
 * Human-readable, one-line description of an active sharingState, for the
 * HUD popup. Never mentions a tab title (we hold no "tabs" permission).
 *
 * @param {SharingState|undefined|null} sharingState
 * @returns {string}
 */
export function describeSharingState(sharingState) {
  if (!sharingState) {
    return 'Not sharing';
  }

  const parts = [];
  if (sharingState.screen === 'Screen') {
    parts.push('entire screen');
  } else if (sharingState.screen === 'Window') {
    parts.push('a window');
  } else if (sharingState.screen === 'Application') {
    parts.push('an application window');
  } else if (sharingState.screen) {
    // Unknown-but-truthy future value — degrade gracefully rather than hide it.
    parts.push(String(sharingState.screen));
  }

  if (sharingState.camera) parts.push('camera');
  if (sharingState.microphone) parts.push('microphone');

  if (parts.length === 0) {
    return 'Not sharing';
  }

  return `Sharing: ${parts.join(', ')}`;
}
