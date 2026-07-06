---
eidolon: ramza
kind: spec
version: 1.0.0
created_at: 2026-07-06
plan: tabrelay-meeting-redesign
tier: lite
state: .spectra/plans/tabrelay-meeting-redesign.state.json
acceptance: .spectra/plans/tabrelay-meeting-redesign.acceptance.md
---

# TabRelay v2 — "Present to your meeting" (meeting-first orchestration + live swap)

Decision-ready spec for the next iteration. Operator verdict on v1: stock Firefox is
currently BETTER than the extension. This plan pivots the product so that a Meet user
on Firefox is measurably faster and calmer WITH TabRelay than without it, approaching
the Chrome+Meet flow wherever Gecko allows and beating Chrome in one place it can't
follow (live share-swap driven by Firefox-only `sharingState`).

## Scope

- **Intent class:** STRATEGIC + CHANGE (product-direction pivot over an existing codebase).
- **In:** launcher/orchestration redesign, live share-swap, presenter continuity
  (return-to-meeting), cozy popup cockpit, shape-memory retirement, storage migration,
  test-suite realignment, README/manual smoke checklist.
- **Out:** any new permission (`tabs`, `notifications`, new host permissions), sidebar UI,
  content scripts, native messaging, Zoom/Teams *injection* (detection-only guidance stays),
  telemetry of any kind, AMO submission mechanics.
- **Deferred:** Teams/Zoom stop-button injection parity; sidebar cockpit; window
  position/size memory for the promoted window.
- **Hard constraints (P0, from firefox-maintainer skill):** never weaken a security or
  privacy boundary; permission surface frozen at exactly `[activeTab, storage, scripting]`
  + host permission `https://meet.google.com/*` (AC-235); AMO-signable, no obfuscation,
  no stable-ID leak; zero network calls.
- **Assumptions (risk-if-wrong):**
  - A-1: A window capture in Gecko tracks the native window's composited content, so
    activating a different tab inside the captured window changes what viewers see
    (PF-3). *Risk: kills Track 2's value; verified live before Track 2 merge.*
  - A-2: `tabs.move` can move a tab into a `type:"popup"` window (PF-2). *Risk: swap
    needs the `type:"normal"` fallback branch (specified in Track 2).*
  - A-3: The keyboard command counts as user interaction granting `activeTab` (PF-4).
    *Risk: title/url of the invoking tab unavailable on the shortcut path; popup path
    unaffected.*
  - A-4 (carried, verified in v1): `windows.create({tabId, type:"popup"})` adopts a tab;
    `sharingState` fires without the `tabs` permission; `sharingState.screen`
    distinguishes Screen/Window/Application.
- CLARIFY skipped: mission statement fully specifies goal, constraints, knowledge base,
  and deliverables (recorded here per methodology).

## Gap Analysis — Chrome+Meet vs stock Firefox, and what a signed WebExtension can reach

| # | Chromium/Meet capability | Stock Firefox | Reachable from a signed WebExtension? | v2 answer |
|---|---|---|---|---|
| G1 | "Chrome Tab" pane in the getDisplayMedia picker: pick a *tab*, live previews | No tab surface at all; window/screen dropdown with small preview | **No** — the picker is chrome-privileged Gecko UI; extensions cannot add surfaces or previews | Approximate: promote tab into a dedicated window with an unmistakable 🎯 SHARING title marker; the window list becomes self-explanatory |
| G2 | Tab audio (and partial system audio) capture with the share | getDisplayMedia audio capture unsupported in Gecko | **No** — engine-limited; Firefox has no tabCapture API either | Hard limit. Honest microcopy in the cockpit when presenting; never fake it |
| G3 | "Share this tab instead" pill — swap the shared tab without re-picking | Nothing; re-pick from scratch | **Yes, better than parity** — move a different tab INTO the already-captured window (`tabs.move`); capture follows the window (PF-2/PF-3) | **Track 2: live share-swap.** One shortcut swaps what viewers see; Chrome extensions cannot even observe share state (`sharingState` is Firefox-only) |
| G4 | "You're presenting" pill + return-to-meeting affordance | Tab-strip icon only | **Yes** — `sharingState` events drive badge, cockpit, auto-restore, and meeting refocus | Tracks 3–4 |
| G5 | Present-a-tab affordance from inside Meet (tab list) | n/a | **Partially** — listing other tabs' titles requires the `tabs` permission (rejected: privacy surface); synthesizing a click on Meet's "Present now" cannot mint transient user activation (and attempting to forge activation would be boundary-weakening — forbidden) | Approximate with the content-first flow: invoke FROM the content tab; TabRelay parks it and delivers you to Meet ready to click Present now |
| G6 | Auto-focus behaviors (CaptureController.setFocusBehavior) | Not implemented in Gecko | **Yes, approximated** — extension-managed `windows.update` focus choreography | Tracks 1 & 3 |
| G7 | Meeting awareness (which tab is the call) | n/a | **Yes** — host-permitted `tabs.query({url})` for Meet; hostname classification for Zoom/Teams/Webex guidance | lib/meeting.js extension |

Engine differentiator we lead with (per addons.md design rule): `tabs.Tab.sharingState`
+ filtered `tabs.onUpdated` are Firefox-only. TabRelay always knows, in real time, which
tab is screen-sharing — the entire cockpit/continuity/swap loop hangs off a signal Chrome
extensions do not have.

## KEEP / CUT / REDESIGN

| Module | Verdict | Why (against the "must beat stock Firefox" bar) |
|---|---|---|
| extension/background.js | **REDESIGN** | Becomes the orchestrator: presentToMeeting, swapShare, share-end continuity. Thin-wiring discipline kept |
| extension/lib/launcher.js | **REDESIGN** | Decision table rebuilt: {promotability, isMeetingHost, meetingTabPresent, livePromotedShare, alreadyPromoted} → present / swap / guidance / focus-existing / stage-only. Shape-memory input removed; fixes CF-3 |
| extension/lib/meeting.js | **KEEP + EXTEND** | Host classification stays; add pure `pickMeetingTab(candidates)` (prefer in-call signals: camera/mic sharingState, then lastAccessed) |
| extension/lib/meet-present.js | **KEEP** | Stop-presenting injection is the only honest in-extension stop; contract unchanged |
| extension/lib/promotability.js | **KEEP** | Rules still correct; reason copy refreshed to v2 voice |
| extension/lib/promotions.js | **EXTEND** | Entry gains `hostedTabId` + swapped-out restore records (multi-tab restore) |
| extension/lib/sharing.js | **KEEP** | Core Firefox-only signal helpers; unchanged |
| extension/lib/origin.js | **KEEP** | Hostname derivation feeds meeting detection |
| extension/lib/shape.js | **CUT** | Per-origin share-shape memory is the v1 feature that lost to stock Firefox: it fires rarely, adds a decision branch users can't predict, and the v2 flow always promotes. Storage key dropped (AC-241/242) |
| extension/lib/state.js | **REDESIGN** | New schema: `promotions` (extended), `presentSession` (meetingTabId attribution), `lastNotice`; `origins` removed + wake migration |
| extension/popup/* | **REDESIGN** | State-machine cockpit with cozy design language; render logic extracted to pure `lib/hud.js` |
| extension/options/* | **REDESIGN (slim)** | Origins viewer dies with shape memory; page shrinks to shortcut remap pointer + a single "auto-return to meeting" toggle |
| extension/manifest.json | **KEEP** | Permissions frozen (AC-235); description/copy updated only |

## Approach

**The product shape (single coherent experience):** TabRelay is the *presenting flow*
for meetings on Firefox. One context-aware action (toolbar primary button + one keyboard
shortcut) that always does the right next thing:

1. **Idle, on a content tab, Meet call open** → *Present this tab to your meeting*:
   promote the tab into a clean 🎯-titled window, then deliver the user to the Meet
   tab, focused, one click away from Present now → A window → the obvious 🎯 pick.
2. **Idle, no meeting open** → *Stage this tab*: promote + gentle notice.
3. **On the meeting tab** → guidance, never promotion (you present *into* a meeting).
4. **Share live** → the same shortcut becomes *swap*: move the tab you're on into the
   already-shared window; the old one glides back home. Viewers never see a re-pick.
5. **Share ends** (Meet stop, cockpit Stop, or window closed) → everything returns to
   its exact origin and focus lands back in the call.

**Cozy interface intent (popup):** one warm, calm surface, ~320px, zero-config.
Warm-cream palette (light `#faf6f0` / dark `#2a2622`), terracotta accent, 12px radii,
soft shadows, system font stack, generous whitespace; a status dot that breathes while
LIVE (disabled under `prefers-reduced-motion`); `prefers-color-scheme` support; friendly
microcopy ("You're live", "Welcome back — everything's back where it was"). Exactly one
dominant primary button per state; secondary actions are quiet. No onboarding, no
settings required for the happy path.

**Zero-config happy path:** install → join Meet → switch to your slides tab → press
the shortcut (or click TabRelay's one button) → land in Meet → Present now → pick the
🎯 window → LIVE badge; press the same shortcut on any other tab to swap it into the
share; stop in Meet or in the cockpit → tabs restored, Meet refocused.

**Anti-pattern carried from v1 memory (Pattern phase):** per-origin shape memory
("remember you shared a window last time, skip promotion") made behavior unpredictable
and beat nothing — retired, not iterated. Patterns reused (>85% match): pure-lib +
thin-wiring background, node:test suite conventions, absence-tolerant `sharingState`
accessors, honest-fallback injection contract, single-writer storage discipline.

## Stories

Each story: user story → GIVEN/WHEN/THEN sketch, timebox, risk, executor hint.
Executor: **Vivi (coder Eidolon), standard tier** — output contract: implementation +
named tests green (`npm test`), `web-ext lint` clean, no permission drift.

**S1 — Present this tab to my meeting** *(Track 1, 2d, P0)* — ACs 201–206.
As a Meet user on Firefox, when I'm on the thing I want to show, one action stages it
and delivers me to my call ready to present.
GIVEN slides tab active and a Meet tab open, WHEN I hit the shortcut, THEN the slides
become a 🎯 window and Meet is focused in front of me.
Action plan: extend meeting.js (`pickMeetingTab`), rebuild launcher.js decision table
(swap/guidance/focus-existing/stage-only/present), background `presentToMeeting`
(promote → query Meet tabs via host permission → focus window+tab → record
`presentSession`), CF-3 fix (re-invoke focuses existing promotion). Tests:
launcher.test.js rewrite, meeting.test.js extend, integration cases.
Note: do NOT rely on `windows.create({focused:false})` (PF-1 unreliable in Firefox);
always promote then explicitly refocus the meeting window — deterministic on all builds.

**S2 — Swap what I'm sharing, live** *(Track 2, 2d, P0)* — ACs 210–214.
As a presenter, I switch what viewers see without touching the picker again.
GIVEN my 🎯 window is live, WHEN I hit the shortcut on another tab, THEN that tab moves
into the shared window and the previous one returns home.
Action plan: promotions.js entry schema (`hostedTabId`, `swappedOut[]` restore records),
background `swapShare` (move new tab in at index 0 + activate; move previous hosted tab
back), launcher routes fast-share→swap while live (AC-210), failure branch: badge notice
+ untouched state (PF-2 false ⇒ fallback decision: retry promotion as `type:"normal"`
window on next present, capability flag in storage). Tests: promotions.test.js,
launcher.test.js, integration swap cases.
**PF gate:** PF-2/PF-3 live-verified (Track 6 checklist run) before this track merges.

**S3 — Land back in the call** *(Track 3, 1d, P1)* — ACs 221–223.
As a presenter, when the share ends everything snaps back and I'm in the meeting again.
Action plan: share-end handler restores hosted + swapped-out tabs (multi-restore),
focuses `presentSession.meetingTabId` when attributed, clears session; cockpit Stop
keeps honest clicked:false fallback. Tests: integration share-end cases, hud test for
fallback hint.

**S4 — A cozy cockpit that always knows the state** *(Track 4, 2d, P1)* — ACs 231–235.
As a user, the popup always shows exactly one obvious next step, warmly.
Action plan: new pure `lib/hud.js` `buildHudModel(...)` → five states (idle-content-with-
meeting, idle-no-meeting, idle-on-meeting, live-cockpit, live-unmanaged); popup.js
becomes a thin renderer; popup.css rebuilt to the design language above; a11y
(aria-live kept, focus order, reduced-motion). Tests: new test/hud.test.js, new
test/manifest.test.js (permission freeze).

**S5 — Retire shape memory cleanly** *(Track 5, 1d, P2)* — ACs 241–242.
Action plan: delete lib/shape.js + shape.test.js, state.js new default shape +
wake migration dropping `origins`, options page slimmed (origins viewer removed,
auto-return toggle added), manifest description + README flows rewritten. Tests:
integration migration case, grep check, prune dead tests.

**S6 — Live smoke gate** *(Track 6, 1d, P0 for facts)* — AC 251.
Action plan: README checklist rewrite with PF-1..PF-4 + the five story flows against a
real Meet call via about:debugging; record dated observed results. PF-2/PF-3 items run
FIRST (they gate S2's design branch).

**Track order:** S1 → S6(PF-2/PF-3 items) → S2 → S3 → S4 → S5 → S6(full pass).

## Risks

- **R1 (P0): PF-2 false — `tabs.move` into a popup window rejected.** Fallback specified:
  capability flag + `type:"normal"` promoted window (still a dedicated window, slightly
  more chrome); swap survives. Never silently pretend the swap happened (AC-213/214).
- **R2 (P0): PF-3 false — window capture doesn't follow tab activation.** Would gut S2's
  value; smoke-checked before S2 merges. Fallback: S2 downgrades to "stage next tab +
  guidance to re-pick", plan amended via `ramza-freeze --amend`.
- **R3 (P1): Meet DOM drift breaks stop-injection.** Existing honest-fallback contract
  retained; failure is visible, never silent (AC-223).
- **R4 (P1): `sharingState` is Firefox-only and undocumented.** Absence-tolerant
  accessors stay; if removed upstream, extension degrades to launcher-only (badge/cockpit
  dark) rather than throwing.
- **R5 (P2): PF-4 false — shortcut doesn't grant activeTab.** Title-marker injection
  degrades gracefully (already best-effort); popup path unaffected.
- **Hard limits (explicit, no workaround will be attempted):** no tab/system audio
  capture in Gecko getDisplayMedia (G2); no extension-added surfaces/previews in the
  native picker (G1); no synthetic user activation to auto-open Meet's picker (G5) —
  forging activation would weaken a security boundary and is forbidden by the skill
  guardrails. Fallback UX for each is stated in the Gap Analysis row.

## Rejected Alternatives

- **hyp-A "polish in place" (65.5, weak):** keep shape memory + prettier popup. Fails
  the core bar — the flow stays inverted and stock Firefox stays simpler.
- **hyp-C "tabs-permission cockpit + sidebar" (68.5, weak):** in-popup tab picker and
  sidebar cockpit. Max delight but requires the `tabs` permission (privacy-sensitive,
  contradicts the frozen minimal surface) and adds ceremony; rejected on
  simplicity/risk. Revisit only if operator explicitly accepts the permission trade.
- **hyp-D "deep Meet DOM integration" (51, weak):** content scripts, MutationObservers,
  in-page overlays. Chronic breakage against obfuscated, localized Meet DOM; violates
  the maintainability bar and multiplies the injection surface.

## Acceptance Criteria

Canonical, frozen criteria live in
`.spectra/plans/tabrelay-meeting-redesign.acceptance.md` (22 EARS blocks, AC-201..AC-251,
ears-lint clean). Index: AC-201..206 present-to-meeting · AC-210..214 live swap ·
AC-221..223 continuity · AC-231..235 cockpit + permission freeze · AC-241..242 shape
retirement · AC-251 live smoke gate.

## Verification

- Structural: `ramza-lint` (this file) + `ramza-ears-lint` (acceptance file) — green.
- Dependency/call-site: every module verdict above names its consumer changes; test
  surface per story is explicit (launcher, meeting, promotions, hud, manifest,
  integration, migration; shape.test.js deleted).
- Constraint: timeboxes 1–2d/story, 9d total; permission freeze mechanically tested
  (AC-235); zero-network invariant re-checked by grep in S6.
- Executor gate: `npm test` green + `npx web-ext lint --source-dir extension` 0 errors
  required per track before the next track starts.
- Post-handoff: `ramza-drift --state ... --range <base>..<head>` against the declared
  scope below; criteria hash frozen via `ramza-freeze`.

## Confidence

Computed via `ramza-score --rubric confidence` (see state file gates[]): expected band
VALIDATE — two live platform facts (PF-2, PF-3) gate Track 2's branch choice and the
product pivot itself deserves operator sign-off before Vivi starts. Validation asks:
(1) operator confirms the product shape (§Approach), (2) S6 PF-2/PF-3 smoke items run
before S2 implementation.
