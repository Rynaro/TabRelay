// lib/launcher.js — the v2 Fast Share decision table (redesign: AC-201..206,
// AC-210). One pure function decides what the single context-aware action
// (toolbar button + keyboard shortcut) does next, given only plain data —
// no browser.* call is needed to exercise the table (background.js computes
// each input and wires the resulting action to real browser.* calls).
//
// Decision order (first match wins) — mirrors the product shape in the spec
// (§Approach): a tab that cannot be promoted always short-circuits; a meeting
// tab always gets guidance, never promotion; re-invoking on a tab you already
// promoted just refocuses it (CF-3, AC-204); a genuinely live TabRelay share
// takes priority over "stage a new one" (AC-210: swap, not promote); a Meet
// tab open elsewhere means "present to it" (AC-201/202); otherwise stage the
// tab alone (AC-205/206).

/**
 * @typedef {object} LaunchDecision
 * @property {"direct"|"guidance"|"focus-existing"|"swap"|"present"|"stage-only"} action
 * @property {string|null} reason  one-line, user-facing reason (only set for "direct"/"guidance")
 */

/**
 * @param {object} input
 * @param {{promotable: boolean, reason: string|null}} input.promotability
 * @param {boolean} [input.isMeetingHost]        the active tab is itself a recognised meeting host
 * @param {boolean} [input.alreadyPromoted]      the active tab is the hosted tab of an existing promotion
 * @param {boolean} [input.livePromotedShare]     some TabRelay promotion is actively screen-sharing right now
 * @param {boolean} [input.meetingTabPresent]     a meeting tab is open in some window
 * @returns {LaunchDecision}
 */
export function decideLaunchAction({
  promotability,
  isMeetingHost = false,
  alreadyPromoted = false,
  livePromotedShare = false,
  meetingTabPresent = false,
} = {}) {
  if (!promotability || !promotability.promotable) {
    return { action: 'direct', reason: promotability?.reason ?? 'This tab cannot be promoted.' };
  }

  // You present *into* a meeting, you don't present the meeting tab itself.
  // This wins over every other branch below (swap included) — the meeting
  // tab is never a valid swap-in candidate.
  if (isMeetingHost) {
    return {
      action: 'guidance',
      reason:
        'You’re on a meeting tab. Fast Share the content tab you want to present (slides, doc, or site) first — then use the meeting’s "Present now" and pick the 🎯 window.',
    };
  }

  // CF-3: re-invoking on a tab you already promoted (staged or live) must
  // never create a second window — just bring the existing one forward.
  if (alreadyPromoted) {
    return { action: 'focus-existing', reason: null };
  }

  // AC-210: a live TabRelay share already exists and you're on a *different*
  // promotable tab — the same shortcut now means "swap what viewers see",
  // not "start a second share".
  if (livePromotedShare) {
    return { action: 'swap', reason: null };
  }

  // AC-201: a meeting is open somewhere — stage this tab, then deliver the
  // user to the meeting, one click from "Present now".
  if (meetingTabPresent) {
    return { action: 'present', reason: null };
  }

  // AC-205/206: no meeting yet — still stage the tab (zero-config happy
  // path never blocks on there being a call already open) and note it.
  return { action: 'stage-only', reason: null };
}

// ---------------------------------------------------------------------------
// Sidebar-present target selection (v3 bug fix — gap fill, no AC named this
// explicitly; flagged for the plan's drift record). REVISED — see the
// bug-fix-3 note below; this supersedes the original bug-fix-2 semantics,
// which excluded the entire invoking (meeting) window and broke the single-
// window setup entirely (a live-reported regression: the picker always
// returned null whenever the Meet tab and the content tabs shared one
// window, which is the common real-world case).
//
// The toolbar/keyboard entry point above always acts on "the active tab of
// the invoking window" — a meaningful signal there, because the user is
// genuinely looking at a content tab when they press the shortcut. The
// sidebar cockpit is different: per AC-306 it always lives in the MEETING
// window (or, just as often in practice, the meeting TAB lives in a window
// that also holds other tabs) — clicking a sidebar button never changes
// which tab is active, so "the active tab of the invoking window" is
// unreliable on its own: it might be the meeting tab, or it might be exactly
// the content tab the user means. A sidebar-initiated present/stage
// therefore needs its own target-selection, tab-level rather than
// window-level:
//
//  Tier 1 — the active tab of EVERY normal window (one candidate per
//    window, INCLUDING the invoking window: if the user is looking at a
//    content tab right there, that IS "this tab"), excluding: known
//    meeting-host tabs (by id), pinned tabs, and any tab already hosted by
//    an existing promotion (covers "the promoted 🎯 window's own tab" too,
//    since that tab always equals some promotion's hostedTabId). Ordered by
//    `lastAccessed` descending.
//  Tier 2 — only when tier 1 is empty (e.g. the user is sitting ON the Meet
//    tab in a single-window setup, so tier 1's only candidate was excluded
//    as a meeting-host tab): widen to EVERY tab of every normal window,
//    same exclusions, same recency ordering. This is what makes "one window,
//    Meet tab currently focused" work — the most recently used background
//    tab is the natural target.
//  Honest null (never a silent pick) only when both tiers are genuinely
//  empty — surfaced via the same badge-flash/lastNotice channel every other
//  skip uses (see background.js#runSidebarPresent).
//
// Deliberately does NOT re-run `assessPromotability`'s privileged-scheme
// checks: without an activeTab grant on the candidate (never issued for a
// sidebar gesture) or a host-permission match, `tab.url` is redacted by
// Firefox itself in the returned Tab objects, so there is nothing to check
// it against. Only fields Firefox never gates (id, windowId, active, pinned,
// lastAccessed) are used. This is a deliberate, narrower filter than the
// toolbar path's — see background.js#runSidebarPresent for how a tab that
// still turns out unpromotable degrades honestly rather than silently.
//
// The POPUP path (runFastShare/decideLaunchAction above) is intentionally
// NOT unified with this picker: it targets the current window's true active
// tab under a real `activeTab` gesture, which is a different, already-
// correct semantic — this function exists only for the sidebar's gestureless
// context.
// ---------------------------------------------------------------------------

// tabrelay-preshare-picker (AC-377): the eligibility predicate + recency
// comparator below are extracted so `pickSidebarPresentTarget` (this file)
// and `lib/picker.js#buildCandidateList` consume EXACTLY one rule — no
// separately-drifting criterion for "what counts as a promotable candidate
// tab" between the auto-pick and the new browsable list. Extracting this
// deliberately ADDS an own-extension-page exclusion to
// `pickSidebarPresentTarget`, which never had one before: every existing
// fixture in test/launcher.test.js has no `url` field at all, so the new
// `typeof tab.url === 'string'` guard below is false for all of them and
// none of those tests is affected — a new fixture (AC-377) pins the change.

const OWN_EXTENSION_URL_PREFIX = 'moz-extension://';

/**
 * @param {{id: number, windowId?: number, pinned?: boolean, url?: string}} tab
 * @param {{meetingTabIds?: Set<number>, promotedTabIds?: Set<number>, ownPageUrlPrefix?: string|null}} [options]
 * @returns {boolean}
 */
export function isEligibleCandidate(tab, { meetingTabIds = new Set(), promotedTabIds = new Set(), ownPageUrlPrefix = OWN_EXTENSION_URL_PREFIX } = {}) {
  if (!tab) return false;
  if (meetingTabIds.has(tab.id)) return false;
  if (promotedTabIds.has(tab.id)) return false;
  if (tab.pinned) return false;
  if (ownPageUrlPrefix && typeof tab.url === 'string' && tab.url.startsWith(ownPageUrlPrefix)) return false;
  return true;
}

/**
 * @param {{lastAccessed?: number}} a
 * @param {{lastAccessed?: number}} b
 * @returns {number}
 */
export function byRecencyDesc(a, b) {
  return (b?.lastAccessed ?? 0) - (a?.lastAccessed ?? 0);
}

/**
 * @param {Array<{id: number, windowId: number, active?: boolean, pinned?: boolean, lastAccessed?: number}>|undefined|null} allTabs  every tab across every window (e.g. `browser.tabs.query({})`)
 * @param {{meetingTabIds?: Iterable<number>, promotedTabIds?: Iterable<number>}} [options]
 * @returns {object|null}
 */
export function pickSidebarPresentTarget(allTabs, { meetingTabIds = [], promotedTabIds = [] } = {}) {
  if (!Array.isArray(allTabs) || allTabs.length === 0) return null;

  const meetingIds = meetingTabIds instanceof Set ? meetingTabIds : new Set(meetingTabIds ?? []);
  const promotedIds = promotedTabIds instanceof Set ? promotedTabIds : new Set(promotedTabIds ?? []);
  const isEligible = (t) => isEligibleCandidate(t, { meetingTabIds: meetingIds, promotedTabIds: promotedIds });

  const tier1 = allTabs.filter((t) => t?.active && isEligible(t)).sort(byRecencyDesc);
  if (tier1.length > 0) return tier1[0];

  const tier2 = allTabs.filter(isEligible).sort(byRecencyDesc);
  if (tier2.length > 0) return tier2[0];

  return null;
}
