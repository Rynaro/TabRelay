// lib/hud.js — the cockpit's pure view-model builder.
//
// v2 (S4, AC-231..234): five idle/live states for the popup.
// v3 (tabrelay-cockpit-and-deck, AC-301..307/324..327/332..335): the SAME
// `buildHudModel` now takes a `surface: "popup"|"sidebar"` argument (AC-305)
// — popup stays the transient quick-launcher (unchanged sections); sidebar
// is the persistent live cockpit and additionally exposes the deck strip,
// remote-control row, and confidence card. Both popup.js and sidebar.js are
// thin renderers over this one function; no state-classification logic is
// ever duplicated between them.
//
// Five states (unchanged from v2):
//  - "idle-no-meeting"           nothing sharing, no meeting tab open
//  - "idle-content-with-meeting" nothing sharing, a meeting tab is open elsewhere
//  - "idle-on-meeting"           nothing sharing, the active tab IS the meeting tab (guidance, no promote action)
//  - "live-cockpit"              a TabRelay-staged share is live (stop/swap/go-to-meeting/restore [+ deck/remote/confidence on sidebar])
//  - "live-unmanaged"            some tab is screen-sharing, but not one TabRelay promoted

import { describeSharingState } from './sharing.js';

const NOTICE_TTL_MS = 20 * 1000;

const PF3_DEGRADED_NOTICE =
  'TabRelay hasn’t confirmed window capture follows the active tab on this Firefox — cycling may not change what viewers see. Re-pick in the native picker if unsure.';

const ENHANCED_UNLOCK_COPY =
  'Enhanced Control lets TabRelay scroll, play/pause media, and show a laser pointer in the shared tab — and, as part of the same grant, keep the confidence thumbnail live. It asks for access to all sites (needed because the shared tab can be anything), stays off until you turn it on, and you can revoke it any time from Options.';

// tabrelay-preshare-picker (AC-383): honest upsell copy for the picker —
// names exactly what Enhanced Control reveals (tab names + previews) for the
// rows this build cannot otherwise show.
const PICKER_UPSELL_COPY =
  'Enhanced Control reveals real tab names and live previews for every tab in this list — right now, redacted tabs only show a generic label.';

function freshNotice(lastNotice, now) {
  if (!lastNotice) return null;
  if (now - lastNotice.ts >= NOTICE_TTL_MS) return null;
  return lastNotice.reason;
}

function stopFallbackHintFor(stopResult) {
  if (stopResult && stopResult.clicked === false) {
    return 'Couldn’t reach the Stop control automatically. Use Meet’s own “Stop presenting” bar, or Firefox’s sharing indicator in the tab bar.';
  }
  return null;
}

// ---------------------------------------------------------------------------
// Sidebar-only sections (v3): deck strip, remote-control row, confidence card
// ---------------------------------------------------------------------------

/**
 * AC-302 (deck affordances), AC-315 (PF-3 degradation notice).
 */
function buildDeckSection({ deck, capabilities }) {
  const entries = Array.isArray(deck?.entries) ? deck.entries : [];
  const total = entries.length;
  const canCycle = total >= 2;
  const current = total > 0 ? (deck?.hostedIndex ?? 0) + 1 : null; // 1-based "current of N"

  return {
    current,
    total,
    canNext: canCycle,
    canPrev: canCycle,
    notice: capabilities?.windowCaptureFollowsActiveTab === false ? PF3_DEGRADED_NOTICE : null,
  };
}

/**
 * AC-302 (remote controls listed), AC-332 (opt-in locked without grant),
 * AC-333 (honest unlock copy), AC-335 (revoke re-locks).
 */
function buildRemoteSection({ hasEnhancedControl }) {
  const base = [
    { id: 'remote-reload', label: 'Reload' },
    { id: 'remote-back', label: 'Back' },
    { id: 'remote-forward', label: 'Forward' },
    { id: 'remote-zoom-in', label: 'Zoom in' },
    { id: 'remote-zoom-out', label: 'Zoom out' },
  ];
  const enhancedActions = [
    { id: 'remote-scroll', label: 'Scroll' },
    { id: 'remote-media-toggle', label: 'Play / pause' },
    { id: 'remote-laser', label: 'Laser pointer' },
  ];
  const granted = Boolean(hasEnhancedControl);

  return {
    base,
    enhanced: {
      granted,
      locked: !granted,
      actions: enhancedActions,
      unlockAction: { id: 'enhanced-unlock', label: 'Turn on Enhanced Control' },
      unlockCopy: ENHANCED_UNLOCK_COPY,
    },
  };
}

/**
 * AC-324 (staged-snapshot label, never "live"), AC-325 (title/favicon
 * fallback, never a fake thumbnail), AC-326 (a fresher `liveThumbnail`
 * — only ever supplied by callers who already checked
 * `lib/remote.js#canCaptureLiveThumbnail` — takes priority once present).
 */
function buildConfidenceCard({ snapshot, liveThumbnail, hasEnhancedControl }) {
  if (hasEnhancedControl && liveThumbnail?.dataUrl) {
    return { kind: 'live', dataUrl: liveThumbnail.dataUrl, label: 'Live preview (Enhanced Control)' };
  }
  if (snapshot?.dataUrl) {
    return { kind: 'snapshot', dataUrl: snapshot.dataUrl, label: 'Staged at share start' };
  }
  if (snapshot?.title || snapshot?.favIconUrl) {
    return {
      kind: 'title-favicon',
      title: snapshot?.title ?? null,
      favIconUrl: snapshot?.favIconUrl ?? null,
      label: 'Staged at share start',
    };
  }
  return { kind: 'none', label: 'Staged at share start' };
}

function withSidebarSections(model, { deck, capabilities, hasEnhancedControl, snapshot, liveThumbnail }) {
  const deckPrevAction = { id: 'deck-prev', label: 'Previous' };
  const deckNextAction = { id: 'deck-next', label: 'Next' };
  return {
    ...model,
    actions: [...model.actions, deckPrevAction, deckNextAction],
    deck: buildDeckSection({ deck, capabilities }),
    remote: buildRemoteSection({ hasEnhancedControl }),
    confidence: buildConfidenceCard({ snapshot, liveThumbnail, hasEnhancedControl }),
  };
}

/**
 * Bug fix (live operator report): the Enhanced Control unlock affordance
 * lives inside `model.remote.enhanced`, but `remote` was previously only
 * ever attached inside `buildLiveCockpit`'s sidebar branch — meaning it was
 * invisible in every idle state and in `live-unmanaged`, i.e. "never appears
 * anywhere" unless the operator happened to be in a TabRelay-managed live
 * share at the exact moment they looked. Unlocking Enhanced Control doesn't
 * depend on there being a hosted tab yet (only the *base* remote actions
 * do), so it should be discoverable on the sidebar regardless of state
 * (AC-332/333 don't require a live share in their GIVEN clause either).
 * `deck`/`confidence` stay live-cockpit-only — both are inherently about an
 * actual promoted, hosted tab.
 */
function withSidebarRemoteEverywhere(model, { surface, hasEnhancedControl }) {
  if (surface !== 'sidebar' || model.remote) return model;
  return { ...model, remote: buildRemoteSection({ hasEnhancedControl }) };
}

/**
 * tabrelay-preshare-picker — the picker's view-model section (AC-381, 383,
 * 384, 392, 393). `candidates` is the plain-data array
 * `lib/picker.js#buildCandidateList` already produced (recency-ordered, each
 * entry carrying `{tabId, redacted, title, favIconUrl, label}`); this
 * function reduces it to ONLY stable per-row keys + flags —
 * `{tabId, label, redacted, isDefault}` — and NEVER image data (AC-393):
 * `hudModelsEqual` is a whole-model JSON.stringify compare (see below), so
 * any per-frame thumbnail data inside the model would make successive
 * renders unequal and rebuild the picker DOM mid-click — the exact
 * dead-click bug AC-393 guards against. Thumbnails are painted onto
 * already-rendered, stable row nodes by the renderer, entirely outside this
 * model (see sidebar.js).
 *
 * @param {{candidates?: Array<{tabId: number, label: string, redacted: boolean}>, hasEnhancedControl?: boolean}} input
 * @returns {object|undefined} the picker section, or undefined when there
 *   are no candidates to show
 */
function buildPickerSection({ candidates, hasEnhancedControl }) {
  const list = Array.isArray(candidates) ? candidates : [];
  if (list.length === 0) return undefined;

  // AC-392: exactly one entry flagged as the default target — entries[0],
  // since `candidates` already arrives recency-ordered (the same default
  // pickSidebarPresentTarget/buildCandidateList's own ordering guarantees).
  const entries = list.map((c, index) => ({
    tabId: c.tabId,
    label: c.label,
    redacted: Boolean(c.redacted),
    isDefault: index === 0,
  }));

  const redactedCount = entries.filter((e) => e.redacted).length;

  return {
    entries,
    defaultTabId: entries[0]?.tabId ?? null,
    redactedCount,
    // AC-383: only surfaced when Enhanced Control is NOT granted and at
    // least one row is genuinely redacted — never shown once granted, even
    // if some rows still happen to be redacted for some other reason.
    showUpsell: !hasEnhancedControl && redactedCount > 0,
    // AC-381: thumbnails are only ever requested/painted once this is true.
    thumbnailsEnabled: Boolean(hasEnhancedControl),
    upsellCopy: PICKER_UPSELL_COPY,
    // AC-384: the SAME action id the remote section's unlock button already
    // uses — reusing the one gesture-bound permissions.request path, not a
    // second permission mechanism.
    unlockAction: { id: 'enhanced-unlock', label: 'Turn on Enhanced Control' },
  };
}

/**
 * The picker section lives on the sidebar surface only, in EVERY state that
 * has at least one candidate — idle (browse, then pick) or live (AC-363's
 * swap-by-pick) alike. Mirrors `withSidebarRemoteEverywhere`'s "attach
 * regardless of live/idle" shape above, for the same reason: picking a tab
 * to present doesn't depend on there already being a hosted tab.
 */
function withSidebarPickerList(model, { surface, candidates, hasEnhancedControl }) {
  if (surface !== 'sidebar' || model.picker) return model;
  const picker = buildPickerSection({ candidates, hasEnhancedControl });
  if (!picker) return model;
  return { ...model, picker };
}

/**
 * Structural equality between two HUD models (both are JSON-safe plain data
 * — no functions or DOM references). Callers (sidebar.js) use this to skip
 * rebuilding the DOM when a re-render trigger produced no actual change.
 *
 * This matters more than it looks: the sidebar is persistent and reacts to
 * `tabs.onUpdated`/`onActivated`, which fire far more often than TabRelay's
 * own tracked state changes (any tab's title/favicon/audible flag changing
 * anywhere). If every one of those triggered a full DOM rebuild
 * (`app.replaceChildren()` + fresh elements), a user's mousedown and mouseup
 * could land on two different DOM node instances for what looks like the
 * same button, and the click event never fires on either — this was the
 * root cause of a real reported bug ("the cockpit renders but every button
 * is unresponsive"). Only rebuild the DOM when the computed model actually
 * differs from what's already rendered.
 *
 * @param {object|null} a
 * @param {object|null} b
 * @returns {boolean}
 */
export function hudModelsEqual(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function withCockpitNudge(model, { surface, cockpitNudge }) {
  if (surface !== 'popup' || !cockpitNudge) return model;
  return { ...model, actions: [...model.actions, { id: 'open-cockpit', label: 'Open cockpit' }] };
}

// ---------------------------------------------------------------------------
// Live states
// ---------------------------------------------------------------------------

function buildLiveCockpit(input) {
  const { sharingTab, canStopInMeet, stopResult, surface, lastNotice, now } = input;
  const stopAction = { id: 'stop', label: 'Stop presenting', capable: canStopInMeet };
  const swapAction = { id: 'swap', label: 'Swap in this tab' };
  const goToMeetingAction = { id: 'go-to-meeting', label: 'Go to the meeting' };
  const restoreAction = { id: 'restore', label: 'Restore promoted tab' };
  const actions = [stopAction, swapAction, goToMeetingAction, restoreAction];

  let model = {
    state: 'live-cockpit',
    live: true,
    banner: { text: 'You’re live', detail: describeSharingState(sharingTab.sharingState), tone: 'live' },
    primaryAction: canStopInMeet ? stopAction : goToMeetingAction,
    actions,
    // Bug fix: this used to be hardcoded null, meaning ANY background-
    // recorded failure notice (a rejected swap/deck-cycle/remote-control
    // action, all of which write `lastNotice` + flash the badge) was
    // invisible in the cockpit body for the entire time a share is live —
    // exactly when these buttons are clickable. A guard-condition bail that
    // never reaches the user this way is indistinguishable from a dead
    // click. See background.js's runRemoteAction/deckCycle/addToDeck.
    notice: freshNotice(lastNotice, now),
    hint: canStopInMeet
      ? 'If Stop doesn’t take, use Meet’s own “Stop presenting” bar or Firefox’s sharing indicator in the tab bar.'
      : 'To stop, use the app’s own control or Firefox’s sharing indicator in the tab bar.',
    stopFallbackHint: stopFallbackHintFor(stopResult),
  };

  if (surface === 'sidebar') {
    model = withSidebarSections(model, input);
  } else {
    model = withCockpitNudge(model, input);
  }

  return model;
}

function buildLiveUnmanaged(input) {
  const { sharingTab, canStopInMeet, stopResult, surface, lastNotice, now } = input;
  const goToAction = { id: 'go-to-meeting', label: canStopInMeet ? 'Go to the meeting' : 'Go to the sharing tab' };
  const actions = canStopInMeet ? [{ id: 'stop', label: 'Stop presenting', capable: true }, goToAction] : [goToAction];

  let model = {
    state: 'live-unmanaged',
    live: true,
    banner: { text: 'You’re live', detail: describeSharingState(sharingTab.sharingState), tone: 'live' },
    primaryAction: actions[0],
    actions,
    // Bug fix — see the identical note in buildLiveCockpit above.
    notice: freshNotice(lastNotice, now),
    hint: canStopInMeet
      ? 'If Stop doesn’t take, use Meet’s own “Stop presenting” bar or Firefox’s sharing indicator in the tab bar.'
      : 'To stop, use the app’s own control or Firefox’s sharing indicator in the tab bar — TabRelay can only stop Meet shares itself.',
    stopFallbackHint: stopFallbackHintFor(stopResult),
  };

  // A share TabRelay didn't promote has no deck/remote/confidence data to
  // show even on the sidebar surface — surface only the cockpitNudge escape
  // hatch, which is meaningful regardless of which live state this is.
  if (surface === 'popup') {
    model = withCockpitNudge(model, input);
  }

  return model;
}

/**
 * @param {object} input
 * @param {"popup"|"sidebar"} [input.surface]     which surface is rendering (AC-305); default "popup"
 * @param {{id: number, sharingState?: object}|null} [input.sharingTab]  the tab currently screen-sharing, if any
 * @param {{windowId: string, entry: object}|null} [input.promo]        the TabRelay promotion hosting sharingTab, if any
 * @param {boolean} [input.isActiveMeetingHost]   the active tab is itself a recognised meeting host
 * @param {boolean} [input.meetingTabPresent]     a meeting tab is open in some window
 * @param {boolean} [input.canStopInMeet]         a real Stop-presenting injection is possible (Meet share)
 * @param {{reason: string, ts: number}|null} [input.lastNotice]
 * @param {{clicked: boolean, reason?: string}|null} [input.stopResult]  result of the most recent Stop attempt
 * @param {boolean} [input.cockpitNudge]          AC-307: sidebarAction.open() failed earlier this session
 * @param {{entries: Array<object>, hostedIndex: number}|null} [input.deck]  Track 2 share-deck state
 * @param {{swapIntoPopupWindow: boolean, windowCaptureFollowsActiveTab: boolean}} [input.capabilities]
 * @param {boolean} [input.hasEnhancedControl]    the optional `<all_urls>` grant is currently held
 * @param {{dataUrl: string|null, title: string|null, favIconUrl: string|null}|null} [input.snapshot]  promote-time capture (AC-323/324/325)
 * @param {{dataUrl: string, ts: number}|null} [input.liveThumbnail]  latest Enhanced-Control interval refresh (AC-326)
 * @param {Array<{tabId: number, label: string, redacted: boolean}>|null} [input.candidates]  tabrelay-preshare-picker: the plain-data candidate list from lib/picker.js#buildCandidateList (AC-361/362/363's picker model)
 * @param {number} [input.now]
 * @returns {object} the HUD view-model for popup.js/sidebar.js to render
 */
export function buildHudModel({
  surface = 'popup',
  sharingTab = null,
  promo = null,
  isActiveMeetingHost = false,
  meetingTabPresent = false,
  canStopInMeet = false,
  lastNotice = null,
  stopResult = null,
  cockpitNudge = false,
  deck = null,
  capabilities = null,
  hasEnhancedControl = false,
  snapshot = null,
  liveThumbnail = null,
  candidates = null,
  now = Date.now(),
} = {}) {
  const input = {
    surface,
    sharingTab,
    promo,
    canStopInMeet,
    stopResult,
    cockpitNudge,
    deck,
    capabilities,
    hasEnhancedControl,
    snapshot,
    liveThumbnail,
    lastNotice,
    now,
  };

  let model;

  if (sharingTab) {
    model = promo ? buildLiveCockpit(input) : buildLiveUnmanaged(input);
  } else if (isActiveMeetingHost) {
    model = {
      state: 'idle-on-meeting',
      live: false,
      banner: { text: 'Not sharing', tone: 'idle' },
      primaryAction: null,
      actions: [],
      notice: freshNotice(lastNotice, now),
      hint: 'You’re on the meeting tab — you present *into* it, not it. Switch to the tab you want to show, then use the same shortcut there.',
      stopFallbackHint: null,
    };
  } else if (meetingTabPresent) {
    const primaryAction = { id: 'present-to-meeting', label: 'Present this tab to your meeting' };
    model = {
      state: 'idle-content-with-meeting',
      live: false,
      banner: { text: 'Not sharing', tone: 'idle' },
      primaryAction,
      actions: [primaryAction],
      notice: freshNotice(lastNotice, now),
      hint: 'Stages this tab in its own 🎯 window and brings you to the meeting — one click from “Present now”.',
      stopFallbackHint: null,
    };
  } else {
    const primaryAction = { id: 'stage', label: 'Stage this tab' };
    model = {
      state: 'idle-no-meeting',
      live: false,
      banner: { text: 'Not sharing', tone: 'idle' },
      primaryAction,
      actions: [primaryAction],
      notice: freshNotice(lastNotice, now),
      hint: 'Opens this tab as its own clean 🎯 window, ready for whenever you join a call.',
      stopFallbackHint: null,
    };
  }

  model = withSidebarRemoteEverywhere(model, { surface, hasEnhancedControl });
  model = withSidebarPickerList(model, { surface, candidates, hasEnhancedControl });
  return model;
}
