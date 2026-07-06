// lib/promotability.js — pure rules for "can this tab be promoted into its
// own popup window for sharing?" (AC-A1 / AC-A2).
//
// Deliberately takes a plain data shape (not a live browser.tabs.Tab) so it
// stays unit-testable without any browser.* mocking.

/**
 * @typedef {object} PromotabilityInput
 * @property {string} [url]
 * @property {boolean} [pinned]
 * @property {{screen?: string, camera?: boolean, microphone?: boolean}} [sharingState]
 */

/**
 * @typedef {object} PromotabilityResult
 * @property {boolean} promotable
 * @property {string|null} reason  one-line, user-facing (AC-A2)
 */

const PRIVILEGED_SCHEMES = ['about:', 'moz-extension:', 'chrome:', 'file:', 'data:', 'view-source:'];

// Only an active *screen* capture blocks self-promotion: moving the tab into
// a new window mid-capture would disrupt the very surface being shared.
// Camera/microphone alone survive a window move untouched, so they must NOT
// block promotion (that conflation is what made Fast Share unusable the moment
// you turned your camera on in a meeting).
function isScreenSharingActive(sharingState) {
  return Boolean(sharingState?.screen);
}

/**
 * @param {PromotabilityInput} tab
 * @returns {PromotabilityResult}
 */
export function assessPromotability(tab) {
  const url = typeof tab?.url === 'string' ? tab.url : '';

  if (isScreenSharingActive(tab?.sharingState)) {
    return { promotable: false, reason: 'This is already the tab that is sharing its screen.' };
  }

  if (tab?.pinned) {
    return { promotable: false, reason: 'Pinned tabs are not promoted — unpin it first, or share directly.' };
  }

  if (url === '') {
    return { promotable: false, reason: 'This tab has no shareable page loaded.' };
  }

  const lower = url.toLowerCase();
  const scheme = PRIVILEGED_SCHEMES.find((s) => lower.startsWith(s));
  if (scheme) {
    return { promotable: false, reason: `Privileged ${scheme.replace(':', '')} pages cannot be promoted.` };
  }

  if (!lower.startsWith('http:') && !lower.startsWith('https:')) {
    return { promotable: false, reason: 'Only http(s) pages can be promoted.' };
  }

  return { promotable: true, reason: null };
}
