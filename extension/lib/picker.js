// lib/picker.js — tabrelay-preshare-picker (Track P2): pure candidate-list
// construction for the sidebar's browsable pre-share tab picker. Plain-data
// in/out, JSDoc-typed, NO browser.* references — same discipline as every
// other lib/*.js module (node --test covered, see test/picker.test.js).
//
// This module shares exactly ONE eligibility rule with
// `lib/launcher.js#pickSidebarPresentTarget` (`isEligibleCandidate` +
// `byRecencyDesc`, both imported below) so the existing single-tab auto-pick
// and this new browsable list never drift apart (AC-377): a tab that would
// never be picked automatically never appears in the list either.
//
// Unlike auto-pick's tier-1 (active-tab-per-window), the browsable list is
// the FULL eligible set, ordered by `lastAccessed` descending (AC-371) — the
// same recency ordering auto-pick's tier-2 already uses, so entry[0] is
// always the same tab auto-pick would choose (the default selection).
//
// Redaction (AC-375/376) is never faked: a candidate is `redacted:false`
// ONLY when Firefox actually handed back a `title`/`favIconUrl` (activeTab
// grant on that tab, or Enhanced Control's `<all_urls>`); otherwise the label
// is built ONLY from `id`/`windowId`/`lastAccessed` — mirrors AC-325's
// confidence-card discipline (never invent a title/favicon).
//
// Thumbnails (AC-385) are produced by the BACKGROUND, never this module or
// the renderer (mirrors `refreshLiveThumbnail`, background.js) —
// `shouldCaptureThumbnail` below is only the pure scheduling contract: a
// min-interval + per-refresh-count + cache-TTL throttle so a picker refresh
// tick never fires more `captureTab` calls than the budget allows.

import { isEligibleCandidate, byRecencyDesc } from './launcher.js';

const MINUTE_MS = 60 * 1000;

/**
 * @typedef {object} PickerCandidate
 * @property {number} tabId
 * @property {number} windowId
 * @property {number} lastAccessed
 * @property {boolean} redacted
 * @property {string|null} title    real title, only when `redacted:false`
 * @property {string|null} favIconUrl  real favicon, only when `redacted:false`
 * @property {string} label   an honest, always-present accessible label
 */

/**
 * AC-375/376: the one place a candidate's display label is decided. Real
 * title when readable; otherwise a generated label built ONLY from
 * id/windowId/lastAccessed — never an invented title/favicon.
 *
 * @param {{id?: number, windowId?: number, lastAccessed?: number, title?: string|null, favIconUrl?: string|null}} tab
 * @param {{now?: number, windowOrdinals?: Record<string|number, number>}} [options]
 * @returns {string}
 */
export function labelForCandidate(tab, { now = Date.now(), windowOrdinals = {} } = {}) {
  if (tab?.title) return tab.title;

  const ordinal = windowOrdinals?.[tab?.windowId] ?? windowOrdinals?.[String(tab?.windowId)] ?? '?';
  const minutesAgo = Math.max(0, Math.round((now - (tab?.lastAccessed ?? now)) / MINUTE_MS));
  return `Tab — Window ${ordinal} · last used ${minutesAgo}m ago`;
}

/**
 * AC-371 (full eligible set, recency-ordered), AC-372/373/374 (exclusions,
 * via the shared predicate), AC-375/376 (honest redaction annotation),
 * AC-391 (a fresh call re-sorts when recency changes — this function holds
 * no state of its own, so calling it again with updated inputs is the whole
 * "re-sort").
 *
 * @param {Array<{id: number, windowId: number, pinned?: boolean, url?: string, title?: string, favIconUrl?: string, lastAccessed?: number}>|undefined|null} allTabs
 * @param {{meetingTabIds?: Iterable<number>, promotedTabIds?: Iterable<number>, ownPageUrlPrefix?: string|null, now?: number, windowOrdinals?: Record<string|number, number>}} [options]
 * @returns {PickerCandidate[]}
 */
export function buildCandidateList(
  allTabs,
  { meetingTabIds = [], promotedTabIds = [], ownPageUrlPrefix, now = Date.now(), windowOrdinals = {} } = {},
) {
  if (!Array.isArray(allTabs)) return [];

  const meetingIds = meetingTabIds instanceof Set ? meetingTabIds : new Set(meetingTabIds ?? []);
  const promotedIds = promotedTabIds instanceof Set ? promotedTabIds : new Set(promotedTabIds ?? []);
  const eligibilityOptions = { meetingTabIds: meetingIds, promotedTabIds: promotedIds };
  if (ownPageUrlPrefix !== undefined) eligibilityOptions.ownPageUrlPrefix = ownPageUrlPrefix;

  return allTabs
    .filter((t) => isEligibleCandidate(t, eligibilityOptions))
    .slice()
    .sort(byRecencyDesc)
    .map((t) => {
      // Redaction is atomic in this codebase's experience: Firefox hands
      // back title/favIconUrl together (activeTab/host-permission match) or
      // withholds both — see lib/launcher.js's own header. Treat "neither is
      // present" as redacted; never invent one from the other.
      const redacted = t.title == null && t.favIconUrl == null;
      return {
        tabId: t.id,
        windowId: t.windowId,
        lastAccessed: t.lastAccessed ?? 0,
        redacted,
        title: redacted ? null : (t.title ?? null),
        favIconUrl: redacted ? null : (t.favIconUrl ?? null),
        label: labelForCandidate(t, { now, windowOrdinals }),
      };
    });
}

/**
 * AC-385: pure throttle decision for background-executed thumbnail capture.
 * Returns true only when ALL three hold: the per-refresh budget is not yet
 * spent, the cached image (if any) has aged past the TTL, and the per-tab
 * min-interval has elapsed since that cached image was captured. Holds no
 * state itself — the caller (background.js) supplies the running
 * `capturedThisRefresh` count and the persistent, tabId-keyed cache.
 *
 * @param {number} tabId
 * @param {Record<string|number, {ts: number}>|Map<number, {ts: number}>|null|undefined} cache
 * @param {number} now
 * @param {{minIntervalMs?: number, maxPerRefresh?: number, ttlMs?: number, capturedThisRefresh?: number}} [limits]
 * @returns {boolean}
 */
export function shouldCaptureThumbnail(
  tabId,
  cache,
  now,
  { minIntervalMs = 10_000, maxPerRefresh = 3, ttlMs = 30_000, capturedThisRefresh = 0 } = {},
) {
  if (capturedThisRefresh >= maxPerRefresh) return false;

  const cached = cache instanceof Map ? cache.get(tabId) : cache?.[tabId];
  if (!cached || cached.ts == null) return true;

  const age = now - cached.ts;
  if (age < ttlMs) return false; // still fresh — no need to recapture yet
  if (age < minIntervalMs) return false; // too soon since the last attempt

  return true;
}
