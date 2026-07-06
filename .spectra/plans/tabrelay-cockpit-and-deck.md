---
eidolon: ramza
kind: spec
version: 1.0.0
created_at: 2026-07-06
plan: tabrelay-cockpit-and-deck
tier: full
state: .spectra/plans/tabrelay-cockpit-and-deck.state.json
acceptance: .spectra/plans/tabrelay-cockpit-and-deck.acceptance.md
supersedes: none
builds_on: tabrelay-meeting-redesign
---

# TabRelay v3 — Presenter Cockpit, Share Deck, Picker Coaching & Remote Control

Decision-ready spec extending the shipped v2 (`tabrelay-meeting-redesign`: promote/
present/swap/restore core, 22/22 ACs, 110/110 tests, frozen permission surface). v2's
core works but is "replicable manually"; the operator's two live pains remain — **the
picker choice is still guesswork**, and there is **no controlling** during a share. This
plan adds four operator-approved surfaces that only a Firefox-specific extension can
deliver, while keeping the install-time permission surface frozen and moving every
permission-hungry extra behind a single, default-off, runtime-granted opt-in.

## Scope

- **Intent class:** CHANGE (feature expansion over a shipped, frozen base).
- **In:** (1) a persistent `sidebarAction` cockpit; (2) a multi-tab share deck with
  next/prev cycling; (3) a meet.google.com picker-coaching content script + a promote-
  time confidence snapshot; (4) remote tab control (free base tier + opt-in enhanced
  tier); the manifest surfaces those require; test-suite growth; README smoke rewrite.
- **Out:** replacing/bypassing/reading the getDisplayMedia OS picker (chrome-privileged,
  untouchable); synthetic user activation; tab/system audio capture (Gecko limit, carried
  from v2 G2); Zoom/Teams injection; telemetry; any *install-time* permission beyond v2's
  frozen set.
- **Deferred:** Zoom/Teams cockpit parity; deck reordering UI (drag); per-tab remote-
  control presets; sidebar theming beyond the v2 cozy language.
- **Hard constraints (P0, firefox-maintainer skill):** install-time `permissions` +
  `host_permissions` stay EXACTLY `[activeTab, storage, scripting]` + `https://meet.google.com/*`
  (AC-341); `optional_permissions` additions are allowed but MUST be default-off and
  runtime-requested from a user gesture with honest copy (AC-342/333); AMO-signable, no
  obfuscation, no stable-ID leak; zero network calls; privacy-preserving defaults.

## Relationship to v2 (referenced, not amended)

v2's frozen artifacts (`.spectra/plans/tabrelay-meeting-redesign.*`) are unchanged. This
plan consumes v2's outputs: `lib/hud.js` (buildHudModel), `lib/promotions.js`
(`hostedTabId` + `swappedOut` restore records), `swapShare`, `presentSession`
attribution, and v2's still-PENDING live smoke facts **PF-2** (`tabs.move` into a popup
window) and **PF-3** (window capture follows active-tab change). The deck (Track 2)
*is* repeated swap, so it inherits PF-2/PF-3 and is ordered after they are smoke-verified.

## Platform facts to verify (new; carried PF-2/PF-3 from v2 still PENDING)

| PF | Claim | If false → fallback |
|---|---|---|
| PF-2 (carried) | `tabs.move` moves a tab into a `type:"popup"` window | Promote as `type:"normal"` window; swap/deck survive |
| PF-3 (carried) | A window capture tracks the active tab shown in that window | Deck/swap downgrade to "stage next + re-pick" guidance (AC-315) |
| PF-5 | `tabs.captureTab(activeTabId)` succeeds under the `activeTab` grant at the promote gesture, before the tab is adopted into the stripped window | Confidence card falls back to title+favicon only (AC-325) |
| PF-6 | `sidebarAction.open()` works when called from a user-gesture handler (popup button click) and the panel persists across tab switches / survives blur | Cockpit becomes popup-only during a share; badge nudge to reopen |
| PF-7 | A `type:"popup"` promoted window cannot host a sidebar | Confirms cockpit must live in the normal meeting window (AC-306) — design already assumes this |

*Not a fact to verify:* `tabs.reload` / `tabs.goBack` / `tabs.goForward` / `tabs.setZoom` are **documented no-permission APIs** (MDN, re-verified 2026-07-06) — they act on a tab by id and expose no page content, so the Track-4 base tier needs no host permission and no live-smoke gate.

## Gap Analysis delta (what these tracks buy over stock Firefox / Chrome)

| Pain | Stock Firefox | Chrome+Meet | v3 answer | Firefox-only lever |
|---|---|---|---|---|
| "Which window do I pick?" | tiny picker preview, no help | tab pane w/ live previews | In-page coach naming the 🎯 window + a snapshot confidence card | host-permitted content script + `tabs.captureTab` |
| "Did I pick the right thing?" | none post-pick | the tab pane implies it | promote-time snapshot thumbnail in the cockpit | `tabs.captureTab` (Chrome has `tabCapture`, but no post-pick confidence surface) |
| "I can't control anything mid-share" | none | none (Chrome ext can't even see share state) | reload/back/fwd/zoom free; scroll/media/laser opt-in | `sharingState` + `sidebarAction` persistence |
| "The popup vanishes when I click away" | n/a | n/a | persistent sidebar cockpit for the whole call | `sidebarAction` (Firefox-only; Chrome side panel differs) |
| "One share, many things to show" | re-pick each time | "share this tab instead" (one at a time) | ordered deck, next/prev cycles the hosted tab | `tabs.move` into the captured window (builds on v2 swap) |

**Hard limits restated (no workaround attempted):** the getDisplayMedia picker is
chrome-privileged — we coach *in the Meet page*, never render into or read the picker
(AC-322); no tab/system audio (G2); no synthetic activation to auto-open the picker or
auto-open the sidebar (AC-304); live continuous thumbnail needs `<all_urls>`, so it is
opt-in only (AC-326), never default.

## KEEP / EXTEND / NEW (module-level)

| Module | Verdict | Why |
|---|---|---|
| extension/lib/hud.js (from v2) | **EXTEND** | Add a `surface: "popup"|"sidebar"` argument; sidebar model adds deck + remote-control + confidence-card sections; single source of truth for both surfaces (AC-305) |
| extension/sidebar/ (html/css/js) | **NEW** | Thin renderer of buildHudModel(surface:"sidebar"); reuses v2's cozy CSS tokens; persistent cockpit |
| extension/lib/deck.js | **NEW** | Pure ordered-deck ops over state (`add`, `next`, `prev`, `reconcile`); browser-free, unit-tested |
| extension/lib/promotions.js (from v2) | **EXTEND** | Multi-entry `swappedOut` already present; deck cycling reuses it |
| extension/lib/state.js (from v2) | **EXTEND** | New `deck` + `snapshot` (bounded data-URL) fields; wake reconcile drops dead deck entries |
| extension/content/meet-coach.js | **NEW** | Declared content script on the *existing* meet host; present-intent → in-page hint; no new permission (AC-321) |
| extension/lib/remote.js | **NEW** | Pure decision layer: which control is base (no perm) vs opt-in (needs grant); background wires tabs.*/scripting |
| extension/background.js (from v2) | **EXTEND** | Wire sidebar open (gesture), deck commands, captureTab snapshot at promote-time, remote-control messages, permissions.request routing |
| extension/popup/* (from v2) | **EXTEND** | Popup stays the quick-launcher; its Present/Stage click also opens the sidebar (the one gesture we get, AC-303) |
| extension/manifest.json | **EXTEND** | +`sidebar_action`, +`content_scripts`, +`optional_permissions`, extend `commands`; install-time `permissions`/`host_permissions` UNCHANGED |
| extension/options/* (from v2) | **EXTEND (slim)** | Add an Enhanced Control status/revoke row + shortcut pointer |

## Approach

### Track 1 decision — popup vs sidebar (verdict)

**Keep both; distinct roles, one view-model.**
- **Popup = transient quick-launcher.** Toolbar affordance; idle states; the Present/
  Stage primary action. Dies on click-away — fine, it is a launcher.
- **Sidebar = persistent LIVE cockpit.** Survives blur and tab switches for the whole
  call; hosts status, swap, deck next/prev, confidence card, remote controls.
- **They never diverge:** both render `buildHudModel(state, {surface})` (AC-305); the
  sidebar surface simply unlocks the richer sections. `lib/hud.js` stays the single
  source of truth.
- **Opening the sidebar:** `sidebarAction.open()` needs a user gesture (PF-6), so we open
  it from the popup's Present/Stage click — the same click that stages the tab opens the
  cockpit (AC-303). We NEVER open it from a `sharingState` event (no gesture, AC-304).
  Fallback when the user closed it mid-call: badge + a popup "Open cockpit" nudge.
- **Where the cockpit lives:** the shared content sits in a chrome-stripped `type:"popup"`
  window that cannot host a sidebar (PF-7). The cockpit therefore opens in the **normal
  meeting window** (AC-306) — which is where the user is anyway.

### Track 2 decision — the deck

`lib/deck.js` holds an ordered array of staged tab descriptors in `state.deck`
(`{tabId, title, favIconUrl, originWindowId, originIndex}`) plus `hostedIndex`.
`next`/`prev` are v2's `swapShare` applied between deck entries: move the hosted tab home,
move `deck[target]` into the captured window as the active tab. Persisted in
storage.local; wake-reconciled against live tabs (AC-314). **Inherits PF-2 + PF-3**;
cycling is only correct if capture follows the active tab (AC-315 fallback if not).

### Track 3 decision — coaching + the captureTab permission verdict

**Coaching:** a declared `content_scripts` entry on `https://meet.google.com/*` (uses the
*existing* host permission — no new permission, AC-321). On detected present-intent it
renders an in-page hint: "In the share picker, choose the window titled 🎯 SHARING — <name>."
It **cannot** touch the OS picker (chrome-privileged) — in-page only (AC-322).

**`tabs.captureTab` permission verdict (the load-bearing honest answer):**
`tabs.captureTab(tabId)` requires **`<all_urls>` OR `activeTab` for that specific tab**.
Under the frozen surface we have `activeTab` but NOT `<all_urls>`, and (v2 fact Q2) the
`activeTab` grant does **not** survive the tab's adoption into the stripped promoted
window, nor is opening the cockpit a gesture on that tab. Therefore:
- **A live, continuously-refreshing thumbnail is NOT possible under the frozen surface.**
  Stated plainly, per mission requirement.
- **A one-shot snapshot at promote-time IS possible under the frozen surface:** at the
  Present/Stage gesture, `activeTab` is granted on the content tab *before* it is moved.
  In that same synchronous handler (where v2 already reads `document.title` and injects
  the 🎯 marker) we call `tabs.captureTab(activeTabId)` → bounded data-URL → store in
  `state.snapshot` → the cockpit shows a "staged at share start" confidence card
  (AC-323/324). Honest: a snapshot, not a live feed.
- **Fallback (PF-5 false / no image):** title + favicon confirmation card, never a fake
  thumbnail (AC-325). favicon/title come from the tab object read under the same grant.
- **Live refresh is offered ONLY behind the opt-in Enhanced Control grant** (AC-326),
  which supplies the `<all_urls>` that continuous captureTab needs. Default off.

### Track 4 decision — remote control, two tiers

- **Base tier (frozen surface, ships default):** `tabs.reload`, `tabs.goBack`,
  `tabs.goForward`, `tabs.setZoom` on the hosted tab by id — these need **no host
  permission** — `tabs.reload/goBack/goForward/setZoom` are documented no-permission APIs (MDN, verified 2026-07-06; they expose no page content). Cockpit buttons (AC-331).
- **Opt-in "Enhanced Control" tier (default OFF):** scroll, media play/pause, laser-
  pointer overlay — all via `scripting` into the *arbitrary* hosted tab, which needs host
  access for that tab's origin. Requested at runtime via `browser.permissions.request(
  {origins:["<all_urls>"]})` from a cockpit-button gesture, with honest copy shown first
  (AC-332/333). Scripting runs **only** against the hosted tab (AC-334). Revoke re-locks
  the tier and stops all capture/scripting (AC-335).
- **Consolidation:** the SAME `<all_urls>` grant powers Track 3's live thumbnail and
  Track 4's opt-in controls — one "Enhanced Control" permission, not two (hyp-B rationale).

### Cozy interface intent

The sidebar reuses v2's warm-cream / terracotta tokens, 12px radii, soft shadows,
breathing status dot (reduced-motion-aware), `prefers-color-scheme`. Cockpit layout:
status header (You're live / snapshot card) → deck strip (next/prev, current-of-N) →
remote row (base controls always; opt-in controls visibly *locked* until Enhanced
Control, AC-332). Exactly one dominant action per state; opt-in copy is calm and honest
about what access it asks for and that it is revocable.

## Stories

Executor: **Vivi (coder Eidolon), standard tier.** Output contract per story:
implementation + named tests green (`npm test`), `npx web-ext lint --source-dir extension`
0 errors, no install-time permission drift (AC-341 mechanically tested).

**Integration mock note (S1/S2/S4/S5):** before these stories' integration cases run, `test/background.integration.test.js`'s `browser.*` mock must gain `sidebarAction.open`, `tabs.captureTab`, `permissions.request` / `permissions.onRemoved`, and `tabs.setZoom` / `tabs.goBack` / `tabs.goForward`.

**S1 — Presenter sidebar cockpit** *(3d, P0)* — ACs 301–307, 341, 343.
Build `sidebar/` (html/css/js) as a thin renderer; extend `lib/hud.js` with the `surface`
argument; add `sidebar_action` to the manifest; wire `sidebarAction.open()` from the
popup Present/Stage gesture; assert no gestureless open. New `test/hud.test.js` surface
cases, `test/manifest.test.js` for the new keys.
**PF dependency: PF-6** (sidebar opens from the popup gesture and persists) **+ PF-7** (a promoted popup-type window can't host a sidebar → the cockpit lives in the normal meeting window). Both are smoke-verified in S3; **AC-307** specifies the PF-6-false fallback (cockpit degrades to a popup-only surface with a badge nudge to reopen).

**S2 — Picker coaching + confidence snapshot** *(3d, P0)* — ACs 321–325, 327.
New `content/meet-coach.js` (declared content script on the existing meet host);
present-intent detection + in-page hint; promote-time `tabs.captureTab` snapshot stored
in `state.snapshot`; cockpit confidence card with the title/favicon fallback. New
`test/coach.test.js`, `test/hud.test.js` confidence cases, integration snapshot case.
**PF-5** gates the snapshot path (fallback specified if false). Directly attacks the
operator's "picker pain remains".

**S3 — Live smoke: PF-2/PF-3/PF-5/PF-6/PF-7** *(1d, P0 for facts)* — AC-351 (partial).
Run the carried-from-v2 PF-2/PF-3 items FIRST (they gate the deck), plus PF-5 (snapshot),
PF-6 (sidebar gesture/persistence), PF-7 (popup window can't host sidebar). README
checklist rewrite; dated observed results. **Blocks S4.**

**S4 — Share deck** *(3d, P0)* — ACs 311–316.
New `lib/deck.js` (pure); `state.deck` + wake reconcile; `deck-next`/`deck-prev` commands
(≤4 suggested-key ceiling, no fast-share collision — AC-343); background cycling via v2
`swapShare`; PF-3 degradation + move-failure notices. New `test/deck.test.js`, integration
cycle + failure cases, `test/hud.test.js` deck-notice case.
**Gated by S3 (PF-2/PF-3).**

**S5 — Remote tab control (base + opt-in)** *(3d, P1)* — ACs 331–335, 342.
New `lib/remote.js` (base-vs-opt-in decision, pure); background wires
reload/back/fwd/zoom (base, no perm) and scroll/media/laser (opt-in via scripting);
`optional_permissions:["<all_urls>"]` in manifest; runtime `permissions.request` from a
cockpit gesture with honest copy; revoke re-lock. Options page Enhanced Control row. New
`test/remote.test.js`, `test/hud.test.js` opt-in-lock/unlock/revoke cases, `test/manifest.test.js`
optional_permissions default-off + install-time freeze cases.
Base tier rests on the documented no-permission tabs control APIs above — no PF gate required.

**S6 — Live smoke full pass** *(1d, P1)* — AC-351 (full).
PF-2/3/5/6/7 + all four track flows against a real Meet call via about:debugging;
dated results; verify install-time surface unchanged and Enhanced Control default-off.

**Track order:** S1 → S2 → S3 (PF gate) → S4 → S5 → S6.
Rationale: cockpit first (foundation, no PF risk); coaching/snapshot next (highest-value,
attacks the stated picker pain, only PF-5); then the PF gate that unblocks the deck; then
deck; then remote control; then the full live pass. Deck sits behind the PF gate it
inherits from v2; opt-in tier is last so the frozen-surface value ships and is testable
before any runtime-permission machinery.

## Risks

- **R1 (P0): PF-3 false — capture doesn't follow the active tab.** Guts deck cycling AND
  v2 swap. Smoke-verified in S3 before S4. Fallback: deck degrades to "stage next + re-
  pick guidance" (AC-315); plan amended via `ramza-freeze --amend`.
- **R2 (P0): PF-5 false — captureTab can't snapshot under activeTab.** Confidence card
  degrades to title+favicon (AC-325) — still a real confidence signal, no fake image.
- **R3 (P1): PF-6 false — sidebar won't open from the popup gesture or won't persist.**
  Cockpit degrades to popup-only during a share (loses persistence, the marquee feature);
  badge nudge remains. Flag to operator — this is the track's core value.
- **R4 (P1): Meet DOM drift breaks present-intent detection / stop-injection.** Honest-
  fallback contract retained (coach simply doesn't show; stop shows manual fallback).
  Content script is best-effort, never blocks the picker.
- **R5 (P1): `<all_urls>` optional grant is broad.** Privacy-sensitive. Mitigation:
  default-off, runtime-requested from a gesture, honest copy, revocable, scripting scoped
  to the hosted tab only (AC-334); ONE consolidated grant, not per-feature. Flagged for
  AMO data-collection preamble. **Scope decision — committed to `<all_urls>`, not
  per-origin** (rationale in Rejected Alternatives): one informed, revocable grant beats
  a per-origin request that re-prompts on every deck-cycle to a new origin.
- **R6 (P2): command ceiling.** fast-share + deck-next + deck-prev = 3 suggested keys;
  ≤4 honored (AC-343). No 4th suggested key added unless justified.
- **Hard limits (no workaround):** picker untouchable (G1); no tab/system audio (G2); no
  synthetic activation (AC-304). Fallback UX stated per row above.

## Rejected Alternatives

- **hyp-A "frozen-only, no opt-in" (76.5, solid but under-delivers):** ship sidebar +
  deck + snapshot + base remote control, drop the opt-in tier entirely. Safest, but the
  operator explicitly approved Track 4's opt-in scroll/media/laser; dropping it under-
  delivers. Kept as the guaranteed floor if the opt-in tier slips.
- **hyp-C "broad opt-in up front" (62, weak):** request `<all_urls>` on first present,
  live thumbnail always on. Best delight, worst privacy default — pushes users to the
  broad grant early; violates the privacy-preserving-default guardrail. Rejected.
- **hyp-D "sidebar-only, kill the popup" (66, weak):** one surface. Simpler mental model
  but loses the toolbar quick-launch and, worse, the gesture path to *open* the sidebar
  (sidebarAction.open needs a gesture; without the popup button the first open is clunky)
  and breaks v2's shipped toolbar flow. Rejected.
- **scoped per-origin optional grant (rejected — permission-scope fork closed):**
  `permissions.request({origins:[hostedOrigin]})` is legal when `<all_urls>` is declared
  optional, but the deck hosts different-origin tabs, so cycling would re-prompt on every
  new origin — training users to click through permission dialogs, a worse privacy outcome
  than a single informed, revocable `<all_urls>` grant. Committed to `<all_urls>`.

## Acceptance Criteria

Canonical frozen criteria in `.spectra/plans/tabrelay-cockpit-and-deck.acceptance.md`
(29 EARS blocks, ears-lint clean). Index: AC-301..307 sidebar cockpit · AC-311..316
deck · AC-321..327 coaching + confidence · AC-331..335 remote control · AC-341..343
manifest surface + freeze · AC-351 live smoke gate.

## Verification

- **Structural:** `ramza-lint` (this file) + `ramza-ears-lint` (acceptance) — green.
- **Dependency / call-site:** every module verdict names its consumer; test surface per
  story explicit (hud, manifest, deck, coach, remote, integration).
- **Constraint:** timeboxes 1–3d/story, 14d total; install-time freeze mechanically
  tested (AC-341); optional_permissions default-off tested (AC-342); command ceiling
  tested (AC-343); zero-network re-grep in S6.
- **Self-consistency (full tier):** three lenses over the SAME six-story set {S1…S6}
  (groupings, not competing decompositions of different cardinality). (a) *by surface*:
  S1→sidebar, S4→deck, S2→coach, S5→remote (S3/S6 = the live-smoke spine). (b) *by
  permission tier*: frozen-default {S1, S2 snapshot, S4, S5 base} vs opt-in {S2 live-thumb,
  S5 scroll/media/laser}. (c) *by user journey*: S2-confirm → S2-coach → S5-control →
  S4-cycle → stop. All three preserve the same three ordering anchors — cockpit (S1)
  first, deck (S4) strictly behind the S3 PF gate, opt-in tier last — and none reorders
  them; that shared-anchor invariance is the self-consistency signal, not a cardinality
  overlap between differently-shaped trees.
- **Adversarial (full tier):** the sharpest self-attack is "the captureTab live thumbnail
  is the headline and it can't ship on the frozen surface" — addressed head-on by the
  Track-3 verdict (snapshot default, live only opt-in) rather than hidden. Second attack:
  "deck depends on unverified PF-3" — addressed by ordering deck strictly after the S3 PF
  gate. Third: "opt-in `<all_urls>` is a privacy regression" — addressed by default-off +
  gesture + honest copy + revoke + the committed `<all_urls>` rationale (scoped-per-origin rejected as re-prompt-training).
- **Critic (full tier, REQUIRED before Assemble):** maker≠checker. This session has a
  single author identity; see the Confidence section and escalation — a dispatched critic
  must review before implementation begins.
- **Post-handoff:** `ramza-drift --range <base>..<head>` against the declared scope;
  criteria hash frozen via `ramza-freeze`.

## Confidence

Computed via `ramza-score --rubric confidence` (see state file gates[]). Two structural
gaps keep this below AUTO_PROCEED and demand human involvement, consistent with the
complexity=human_loop routing:
1. **No independent critic in-session** — full tier mechanically requires author≠checker
   before Assemble; a critic agent must review these artifacts.
2. **Five platform facts gate design branches** — PF-2/PF-3 (carried, still pending from
   v2), PF-5, PF-6, PF-7; the S3 live smoke must run before S4/S5 solidify.
Validation asks: (1) operator/critic sign-off on the two-tier permission model and the
captureTab verdict; (2) S3 PF gate run before deck/remote implementation.
