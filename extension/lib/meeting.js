// lib/meeting.js — recognise known real-time meeting hosts.
//
// The meeting tab is the surface you present *into*, not the content you
// present. So Fast Share pressed while you're ON a meeting tab should guide
// you to stage the content tab (slides / doc / site) instead of promoting the
// meeting tab itself into a chrome-stripped window — which is never what you
// want, and was a real source of "I clicked share and it did something weird"
// confusion (you'd end up with the call UI torn off into a lone window).
//
// Pure + string-only so it stays unit-testable with no browser.* mocking.
// Matches against the plain hostname lib/origin.js already derives — same
// dependency-free stance (no wildcards, no public-suffix list).

// Exact hostnames of the call UIs we recognise.
const MEETING_HOSTS = new Set(['meet.google.com', 'teams.microsoft.com', 'teams.live.com']);

// Vendors that serve the call UI from many subdomains (Zoom's web client is
// e.g. app.zoom.us / us02web.zoom.us; Webex is *.webex.com). We match the
// registrable apex plus any subdomain of it, and nothing else.
const MEETING_APEXES = ['zoom.us', 'webex.com'];

/**
 * @param {string|null|undefined} hostname  plain hostname (lib/origin.js output)
 * @returns {boolean}
 */
export function isMeetingHost(hostname) {
  if (!hostname || typeof hostname !== 'string') return false;
  const h = hostname.toLowerCase();
  if (MEETING_HOSTS.has(h)) return true;
  return MEETING_APEXES.some((apex) => h === apex || h.endsWith(`.${apex}`));
}

/**
 * Pick the single best "the meeting tab" candidate out of several open Meet
 * tabs (v2, S1: `presentToMeeting` focuses this one). Pure + data-only so it
 * stays unit-testable without any browser.* mocking; background.js supplies
 * the candidate list via a host-permitted `tabs.query({url: 'https://meet.google.com/*'})`.
 *
 * Preference order:
 *  1. A tab already showing in-call signals (camera or microphone active) —
 *     the strongest signal that this is the call you're actually in, not a
 *     stale/idle Meet tab left open from an earlier call.
 *  2. Otherwise, the most recently accessed candidate (`tab.lastAccessed`,
 *     falling back to 0 for tabs that don't report it).
 *
 * @param {Array<{id: number, windowId: number, lastAccessed?: number, sharingState?: {camera?: boolean, microphone?: boolean}}>|undefined|null} candidates
 * @returns {object|null}
 */
export function pickMeetingTab(candidates) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;

  const inCall = candidates.filter((t) => Boolean(t?.sharingState?.camera || t?.sharingState?.microphone));
  const pool = inCall.length > 0 ? inCall : candidates;

  return pool.slice().sort((a, b) => (b?.lastAccessed ?? 0) - (a?.lastAccessed ?? 0))[0];
}
