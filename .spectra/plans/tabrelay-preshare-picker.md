---
eidolon: ramza
kind: spec
version: 1.1.0
created_at: 2026-07-06
plan: tabrelay-preshare-picker
tier: full
state: .spectra/plans/tabrelay-preshare-picker.state.json
acceptance: .spectra/plans/tabrelay-preshare-picker.acceptance.md
supersedes: none
builds_on: tabrelay-cockpit-and-deck
---

# TabRelay — Pre-Share Tab Picker (sidebar cockpit)

Decision-ready spec for an explicit, user-facing pre-share tab picker in the sidebar
cockpit. Today TabRelay auto-picks the tab to promote (`lib/launcher.js#pickSidebarPresentTarget`
returns exactly one tab; the user never chooses). This feature augments that auto-pick
with a browsable, ordered list of candidate tabs (title, favicon, and — under Enhanced
Control — a thumbnail) that feeds the EXISTING promote/present/swap flow (the 🎯
`titlePreface` popup window + in-page picker coaching). It is a **staging picker in front
of** Firefox's native `getDisplayMedia` picker, which cannot be replaced (research A1).

> **Refine cycle 1 (independent critic REJECT → remediated):** thumbnail capture is
> **background-executed** (mirrors `refreshLiveThumbnail`), not renderer-executed; AC-386
> (snapshot reuse) was **withdrawn** (no `snapshot.tab` field; collides with AC-373) and
> deferred; per-row thumbnails live **outside** the `hudModelsEqual`-compared model; AC-364
> catches a `tabs.get` **rejection** (it does not return null); AC↔story ownership is now
> single-owner with every VERIFY file inside its owning story. See the per-section notes.

## Right-sizing

- `ramza-rightsize --files-est 11 --public-api --security --stakes med` → score **5 → full**
  (state gate recorded). The score sits exactly on the lite/full boundary; the decisive
  signals are (a) ~11 files touched, (b) the privacy/permission-sensitive redaction +
  `<all_urls>`-gated thumbnail surface (`--security`), and (c) a cross-module contract
  change (new `presentTab` + `refreshPickerThumbnails` runtime messages + a shared
  `buildHudModel` section + `pickSidebarPresentTarget` refactor). Full tier is taken
  deliberately, not as ceremony: the extra full-tier gates (independent critic,
  self-consistency, rejected-alternatives) bear directly on the permission/redaction
  decision that is this feature's whole risk. `--migration` and `--novel` were NOT claimed:
  state growth is additive with get-with-defaults (no migration code), and the design is
  heavily pattern-leveraged (pure lib + thin renderer + one view-model + typed messages),
  not novel architecture.
- Complexity `ramza-score --rubric complexity` → 8 → **extended** (scope 2, ambiguity 2,
  dependencies 2, risk 2).

## Scope

- **Intent class:** CHANGE (feature expansion over the shipped, frozen-permission v3 base).
- **In:** (1) a new pure `lib/picker.js` (candidate-list construction, honest labels,
  thumbnail throttle) with `test/picker.test.js`; (2) an explicit-pick path in
  `background.js` (`presentTab` message → `runSidebarPresentTab(tabId)`) that reuses the v2
  `decideLaunchAction` table to route the chosen tab to swap / present / stage, plus a
  background-executed thumbnail refresh (`refreshPickerThumbnails` message); (3) a `picker`
  section on `buildHudModel(surface:'sidebar')` and a browsable, keyboard-navigable list
  renderer in `sidebar/`; (4) degraded-but-honest rendering for redacted tabs plus a
  one-tap Enhanced Control upsell that reuses the existing `enhanced-unlock` gesture;
  (5) Enhanced-Control-gated, throttled `captureTab` thumbnails; (6) test-suite growth;
  (7) README picker smoke + accessibility checklist.
- **Out / non-goals:** replacing, restyling, pre-filtering, or reading the native
  getDisplayMedia picker (research A1, chrome-privileged); any tab MediaStream / tab
  capture (research A3–A5 — Firefox has none); Chrome-only picker-steering options
  (`preferCurrentTab`/`selfBrowserSurface`/... research A6); research approaches 2/3/4
  (in-page getDisplayMedia wrapping, a persistent dry-run staging page, an extension-hosted
  capture relay) — future layers; adding the `tabs` permission or any new install-time
  permission/host/command (D1); a separate picker page or options-page surface; persisting
  the candidate list or a thumbnail cache to `storage.local`.
- **Deferred:** in-page pre-share overlay upgrade of `meet-coach.js`; multi-select /
  batch-to-deck from the picker; drag reordering; picker on the transient popup surface
  (the popup dies on focus shift — research B1 — so the browsable list lives only on the
  persistent sidebar); **promote-time snapshot reuse in the picker** (withdrawn AC-386 —
  needs a `snapshot.tab` field the codebase does not have, and the snapshot's tab is the
  hosted tab, which AC-373 excludes from candidates; revisit only if snapshots ever record
  their source tab id).
- **Hard constraints (P0, from the orchestrator D1–D3):**
  - **D1 — three permissions, one host, frozen.** No `tabs` permission. Rich metadata
    (titles/favicons for arbitrary tabs) and `captureTab` thumbnails are gated on the
    EXISTING Enhanced Control (`<all_urls>`) opt-in. Without it, the list degrades to an
    honest mix: activeTab-granted / host-permitted tabs render richly; every other tab
    renders as "Tab — Window N · last used Xm ago" from the always-available fields
    (id/windowId/active/pinned/lastAccessed), plus a one-tap upsell.
  - **D2 — core UX is research approach 1 ("stage the window, then share").** Pick in
    TabRelay's list → promote via the existing 🎯 flow → existing coaching guides the
    native pick. Approaches 2/3 are out of scope.
  - **D3 — house conventions, strictly.** Pure decision logic in `lib/picker.js` with
    `node --test`; thin renderer in `sidebar/`; background stays the single storage writer;
    new message type(s) in the `onMessage` switch; state shape (if any) extended in
    `lib/state.js#defaultState` + `loadState`. (This plan persists **no** new state — see
    Approach §State — so `state.js` is untouched; the decision is recorded, not skipped.)

## Platform facts to verify (one new; carried facts unchanged)

| PF | Claim | If false → fallback |
|---|---|---|
| PF-P1 | `tabs.captureTab(bgTabId)` snapshots an **arbitrary background** candidate tab under `<all_urls>`, and `<all_urls>` un-redacts `title`/`favIconUrl` for background tabs | Picker shows favicon+title with no thumbnail; still-redacted tabs keep the honest generated label (AC-376). Documented-true per research B5 / MDN `tabs.captureTab`; smoke-confirmed in SP4 |
| PF-2 / PF-3 (carried) | `tabs.move` into the `type:"popup"` window; window capture follows the active tab | The picker's swap-while-live path (AC-363) rides the EXISTING `swapShare`, inheriting its AC-213/214 + AC-315 fallbacks verbatim — the picker adds no new platform exposure |

## File-level scope (KEEP / EXTEND / NEW)

| File | Verdict | Why |
|---|---|---|
| `extension/lib/picker.js` | **NEW** | Pure: `buildCandidateList(allTabs, ctx)`, `labelForCandidate(entry, {now, windowOrdinals})`, `shouldCaptureThumbnail(tabId, cache, now, limits)`. Browser-free, `node:test`-covered (AC-371..377, 385, 391) |
| `test/picker.test.js` | **NEW** | Plain-data unit tests for the module above |
| `extension/lib/launcher.js` | **EXTEND** | Extract the eligibility predicate + recency comparator so `pickSidebarPresentTarget` and `picker.js` share ONE rule (AC-377). This deliberately **adds an own-extension-page exclusion** to `pickSidebarPresentTarget` (a behavior change — its existing tests use reference-equality fixtures with no own-page/url case, so they stay green; a new own-page fixture pins the change) |
| `extension/lib/hud.js` | **EXTEND** | `buildHudModel(surface:'sidebar')` gains a `picker` section carrying only stable per-row keys + flags (`entries` = `{tabId, label, redacted, isDefault}`, `defaultTabId`, `redactedCount`, `showUpsell`, `thumbnailsEnabled`) — **never image data** (AC-393). Pure (AC-361 model support, 381, 383, 384, 392, 393) |
| `extension/sidebar/sidebar.js` | **EXTEND** | Thin renderer: compute candidates via `picker.js`, render the list (roving-tabindex listbox), wire row activation → `presentTab` message, wire upsell → existing `enhanced-unlock`; on a timer send `refreshPickerThumbnails` and paint any returned images onto **stable** row nodes keyed by tabId **after** render (images never enter the compared model) |
| `extension/sidebar/sidebar.css` | **EXTEND** | List rows, default highlight, focus ring, thumbnail slots, reduced-motion-aware (reuse v2 cozy tokens) |
| `extension/background.js` | **EXTEND** | New `presentTab` case → `runSidebarPresentTab(tabId)` (resolve+re-validate, reuse `decideLaunchAction`, route swap/present/stage, honest notices, no `sidebarAction.open`); new `refreshPickerThumbnails` case → Enhanced-Control gate + `shouldCaptureThumbnail` throttle + `captureTab` (mirrors `refreshLiveThumbnail`, background.js:680-691,1152). AC-361..366, 382, 396 |
| `extension/lib/state.js` | **UNCHANGED** | No new persisted state (candidate list is derived; thumbnail cache is background-side, keyed by tabId, in-memory). Decision recorded per D3 |
| `test/hud.test.js` | **EXTEND** | Picker view-model cases (AC-381, 383, 384, 392, 393) |
| `test/background.integration.test.js` | **EXTEND** | `presentTab` routing + re-validation + no-open cases; `refreshPickerThumbnails` no-capture-without-grant case (AC-361..365, 382, 396) |
| `test/launcher.test.js` | **EXTEND** | Shared-eligibility case incl. own-extension-page exclusion (AC-377) |
| `test/manifest.test.js` | **EXTEND** | No-new-permission/command freeze (AC-366) |
| `README.md` | **EXTEND** | PF-P1 + keyboard-a11y smoke checklists (AC-394/395) |

## Approach

Selected hypothesis **H-A "sidebar cockpit list, reuse-heavy"** (explore 85, elite; the
four alternatives — confirm-only 73, separate page 67.5, replace-autopick 66, live grid 60
— are rejected below). H-A adds the least new surface and rides four already-shipped
mechanisms: `buildHudModel`, `decideLaunchAction`, `promoteTab`/`presentToMeeting`/`swapShare`,
and the `enhanced-unlock` permission gesture.

### The pure core (`lib/picker.js`) — candidate-list rules as testable contracts

The list is a **derived, plain-data** projection of `browser.tabs.query({})`, built by one
pure function so both the browsable list and the existing auto-pick share exactly one
eligibility rule (no drift, AC-377):

- **`buildCandidateList(allTabs, { meetingTabIds, promotedTabIds, ownPageUrlPrefix, now, windowOrdinals })`**
  returns an ordered array of annotated entries. Rules (each a `picker.test.js` assertion):
  - **Eligibility (exclusions).** Drop: meeting-host tabs (by id, AC-372); already-promoted
    / hosted tabs (by id — covers the 🎯 window's own tab, since it always equals some
    promotion's `hostedTabId`, AC-373); pinned tabs (AC-374); TabRelay-owned `moz-extension://`
    pages when their url is readable (AC-374). The eligibility predicate + recency comparator
    are extracted from `launcher.js` and shared; sharing them **adds** the own-page exclusion
    to `pickSidebarPresentTarget` — a deliberate behavior change pinned by a new
    `launcher.test.js` own-page fixture (AC-377).
  - **Population.** Unlike auto-pick's tier-1 (active-per-window), the browsable list is the
    FULL eligible set (auto-pick's tier-2 breadth), so the user can reach any tab (AC-371).
  - **Ordering.** `lastAccessed` descending — most-recently-used on top (AC-371, AC-391);
    entry[0] is the default selection, equal to what auto-pick would choose.
  - **Redaction annotation (honest, never faked).** If `title`/`favIconUrl` are present the
    entry is `redacted:false` and carries them (AC-375). If Firefox redacted them (no
    activeTab grant / no host match), the entry is `redacted:true` and `labelForCandidate`
    builds a label from ONLY id/windowId/lastAccessed: `"Tab — Window <N> · last used <X>m ago"`,
    where `<N>` is a stable per-window ordinal from `windowOrdinals` and `<X>` from
    `now - lastAccessed` (AC-376). No title/favicon is ever invented — mirrors AC-325's
    confidence-card discipline.
- **`shouldCaptureThumbnail(tabId, cache, now, { minIntervalMs, maxPerRefresh, ttlMs })`**
  — pure throttle decision (AC-385): returns true only when the tab has no fresh cached
  image (age < ttl) AND the per-refresh budget is not spent AND the per-tab min-interval has
  elapsed. It is the scheduling contract; **the background** (not the renderer) performs the
  actual `captureTab` behind the Enhanced-Control gate (see §Thumbnails).

### Explicit pick → the existing flow (`background.js` + `decideLaunchAction`)

Row activation sends a new typed message `{ type: 'presentTab', tabId }` (distinct from the
auto-pick `presentFromSidebar`, which stays as the keyboard/no-selection fallback).
`runSidebarPresentTab(tabId)`:

1. `loadState()`; then look up the tab with **try/catch** around `await browser.tabs.get(tabId)`:
   in Firefox that call **rejects** (it does not return null) when the tab is gone — the
   catch surfaces an honest `surfaceNotice` ("That tab is no longer available — pick another.")
   and returns without promoting (AC-364). Never a silent no-op — same channel every other
   skip uses.
2. Re-validate against **freshly** queried meeting/promoted sets (TOCTOU guard: the tab may
   have become a meeting tab or been promoted since render): if now-excluded ⇒ honest
   notice, no promotion (AC-365). Matches the existing "never trust stale UI state" rule in
   `deckCycle`/`runSidebarPresent`.
3. Compute `decideLaunchAction` inputs for the chosen tab and **reuse the v2 table** (single
   decision surface, no parallel logic): `livePromotedShare = Boolean(currentLiveShare)`,
   `meetingTabPresent`, `alreadyPromoted` (false by construction), `isMeetingHost` (false by
   construction), `promotability` assumed promotable (the sidebar path deliberately does not
   re-run privileged-scheme checks — `launcher.js` header — degrading honestly if the move
   later fails). Route:
   - `swap` → `swapShare(target, livePromo)` — the picking-while-live path (AC-363);
     inherits `swapShare`'s PF-2/PF-3 handling wholesale.
   - `present` → `presentToMeeting(target, meetingTabs)` (AC-361).
   - `stage-only` → `promoteTab(target)` (AC-362).
   - `focus-existing` → focus the existing promoted window (defensive; unreachable while the
     picker excludes promoted tabs).
4. `refreshBadgeAndPopup()`. **No `openCockpitSidebar()`** — the gesture originated inside
   the already-open sidebar, so AC-303/304's "same gesture / never gestureless-open" is
   satisfied by construction (AC-396), exactly like `runSidebarPresent`.

### The view-model (`hud.js`) — no image data in the compared model

`buildHudModel(surface:'sidebar')` gains `model.picker = { entries[], defaultTabId,
redactedCount, showUpsell, thumbnailsEnabled }` whenever there is ≥1 candidate (idle OR live
— the live case powers swap-by-pick). Each `entries[i]` carries only **stable keys + flags**
(`{tabId, label, redacted, isDefault}`) — **never image bytes**. This is load-bearing:
`hudModelsEqual` is a whole-model `JSON.stringify` compare (hud.js:169-173), so any per-frame
thumbnail data inside the model would make successive renders unequal and rebuild the picker
DOM mid-click — the exact dead-click bug AC-393 guards. Because the model holds no image
data, an unrelated tab-churn event that leaves the entries value-identical compares equal and
skips the rebuild (AC-393). The picker section is part of the compared model (no special
"folding" — it is just more plain data), which is precisely why it must stay image-free.

### Thumbnails — background-executed, gated, throttled (mirrors `refreshLiveThumbnail`)

Thumbnails are **produced in the background**, exactly like the live confidence thumbnail
(`refreshLiveThumbnail`, background.js:680-691,1152), never in the renderer:

- The sidebar, on its existing refresh timer, sends `{ type: 'refreshPickerThumbnails' }`.
- The background handler enforces the **Enhanced-Control gate first** (if `enhancedControl`
  is false it issues **zero** `captureTab` calls and returns empty — AC-382), then, for each
  candidate the throttle admits (`shouldCaptureThumbnail`, AC-385), calls
  `tabs.captureTab(tabId, {format:'jpeg', quality:50})` and returns a `{tabId → dataUrl}` map
  from an in-memory, tabId-keyed cache.
- The renderer paints returned images onto the **already-rendered, stable** row nodes keyed
  by tabId — after `renderModel`, outside the equality compare (see §view-model). Progressive
  and non-blocking; a row simply shows favicon/label until (and unless) an image arrives.

### The upsell (degraded path)

Without Enhanced Control: `thumbnailsEnabled:false`; readable rows show favicon+title,
redacted rows show the honest generated label. If any row is redacted, `showUpsell:true` with
honest copy naming that Enhanced Control reveals **tab names and previews** (AC-383); the
upsell button reuses the existing `enhanced-unlock` action id so the same gesture-bound
`permissions.request({origins:['<all_urls>']})` path runs (AC-384) — no second permission
mechanism.

### Accessibility

The list is a roving-tabindex listbox of real focusable rows: ArrowUp/Down move focus,
Home/End jump, Enter/Space activates the focused row → `presentTab`. Each rendered row is a
stable element (mousedown/mouseup land on the same node — the image-free model keeps it from
being torn down mid-click). The view-model carries the semantics a screen reader needs —
every entry has a stable id + an accessible label, and exactly one entry is flagged
`isDefault` (AC-392); reduced-motion is honored via the v2 tokens. The mechanical half
(view-model semantics) is asserted in `hud.test.js`; the irreducibly-live half (actual key
handling, focus ring) is a dated README a11y smoke (AC-394), the same pattern the repo uses
for AC-351.

### State

**No new persisted state.** The candidate list is derived on each render from `tabs.query`;
the thumbnail cache is background-side, tabId-keyed, in-memory (like `refreshLiveThumbnail`'s
transient result). This keeps `storage.local`'s documented shape and the single-writer
discipline untouched. D3's "extend `state.js` if picker state is persisted" is therefore
satisfied by an explicit decision **not** to persist, recorded here rather than silently
skipped.

## Stories

Executor: **Vivi (coder Eidolon), standard tier.** Per-story output contract: implementation
+ named tests green (`npm test`), `npx web-ext lint --source-dir extension` 0 errors, and no
install-time permission/command drift (AC-366 mechanically tested). Each AC below has exactly
one owning story, and every AC's VERIFY file is one of that story's declared files.

**SP1 — Candidate-list pure module** *(2d, P0)* — ACs 371–377, 385, 391
(VERIFY: `test/picker.test.js`, `test/launcher.test.js`).
New `lib/picker.js` (`buildCandidateList`, `labelForCandidate`, `shouldCaptureThumbnail`);
extract the shared eligibility predicate + recency comparator out of `launcher.js` so
`pickSidebarPresentTarget` consumes them. Add a `launcher.test.js` own-extension-page fixture
pinning the deliberate new exclusion (AC-377); existing launcher fixtures stay green. No
browser calls — pure data.

**SP2 — Explicit-pick wiring + background thumbnails** *(2d, P0)* — ACs 361–366, 382, 396
(VERIFY: `test/background.integration.test.js`, `test/manifest.test.js`).
`background.js` `presentTab` case → `runSidebarPresentTab(tabId)`: try/catch `tabs.get`
rejection (AC-364), re-validate against fresh exclusions (AC-365), reuse `decideLaunchAction`,
route to `swapShare`/`presentToMeeting`/`promoteTab`, honest notices, no `sidebarAction.open`
(AC-396). Add the `refreshPickerThumbnails` handler with the Enhanced-Control gate proving
**no `captureTab` without the grant** (AC-382). Extend `test/manifest.test.js` (AC-366).
**Depends on SP1** for the shared eligibility used in re-validation and `shouldCaptureThumbnail`.

**SP3 — Cockpit picker view-model + renderer** *(2d, P0)* — ACs 381, 383, 384, 392, 393
(VERIFY: `test/hud.test.js`); provides the picker model SP2's AC-361/362/363 act on.
Extend `lib/hud.js` with the image-free `picker` section; build the roving-listbox renderer +
CSS in `sidebar/`; wire row activation → `presentTab`, upsell → existing `enhanced-unlock`,
and the timer-driven `refreshPickerThumbnails` request that paints returned images onto stable
row nodes after render. Extend `test/hud.test.js`. **Depends on SP1** (consumes
`buildCandidateList` output shape).

**SP4 — Live smoke + accessibility checklist** *(1d, P1)* — ACs 394, 395
(VERIFY: dated `README.md` checklists). PF-P1 (arbitrary background-tab `captureTab` +
metadata un-redaction under `<all_urls>`) and the keyboard-a11y smoke, both with dated
observed results. **These are manual dated-README checklists, explicitly NOT part of
"npm test green"** (same class as AC-351). **Runs last.**

**Order:** SP1 → SP2 → SP3 → SP4. Rationale: the pure contracts are the foundation both the
wiring (SP2) and the renderer (SP3) consume; SP2 and SP3 are independent after SP1 but share
the two message names; the live smoke closes out.

## Risks

- **R1 (P0) — redaction mutes the feature without Enhanced Control (RISK-2 carried).**
  Without `<all_urls>`, most background rows are the honest generated label, not a name.
  Mitigation: the active tab, the Meet host tab, and any activeTab-granted tabs still render
  richly; the one-tap upsell (AC-383/384) reuses the shipped, honest, revocable
  `enhanced-unlock`. This is an accepted product tradeoff of the frozen surface (D1), not a
  defect — flagged for product sign-off.
- **R2 (P0) — swap-while-live inherits PF-2/PF-3 (RISK-1 carried).** Picking a candidate
  during a live share routes through the existing `swapShare` (AC-363), so it inherits the
  identical, already-implemented PF-2 failure path (AC-213/214) and PF-3 degradation notice
  (AC-315). The picker adds **no** new platform exposure; if either fact is false the
  existing fallbacks fire unchanged. No new smoke required beyond v3's pending PF-2/PF-3.
- **R3 (P1) — captureTab thumbnails are heavyweight (research approach-3 note).** data-URL
  screenshots are costly. Mitigation: background-executed + gated (AC-382), throttled via
  `shouldCaptureThumbnail` (min-interval + per-refresh cap + TTL cache, AC-385), progressive
  and non-blocking, bounded dimensions/quality as `refreshLiveThumbnail` already does
  (`format:'jpeg', quality:50`). Snapshot reuse was considered but **withdrawn** (AC-386
  deferred — no `snapshot.tab` field; the snapshot's tab is excluded by AC-373).
- **R4 (P1) — TOCTOU on a stale list.** A tab picked from a rendered list may have closed or
  become a meeting/promoted tab. Mitigation: `runSidebarPresentTab` catches the `tabs.get`
  rejection and re-validates at click time (AC-364/365), never acting on stale UI — the
  existing discipline in `deckCycle`.
- **R5 (P2) — long tab lists.** Many tabs make the list unwieldy. Mitigation: recency
  ordering puts useful tabs on top; the list scrolls; (a future layer may add a count cap /
  filter — deferred, not needed for MVP).
- **GAP-1 (from scout, now partially closed):** `lib/hud.js` was read in full this session
  (buildHudModel, the sidebar sections, `hudModelsEqual`), so the fields this plan extends
  are verified — including that `captureSnapshot` stores `{dataUrl,title,favIconUrl,ts}` with
  no source-tab id (the fact that withdrew AC-386). `lib/deck.js`/`remote.js`/`promotions.js`
  internals remain header-verified only, but this feature does not touch them.
- **Hard limits (no workaround attempted):** the native getDisplayMedia picker is
  untouchable (A1); no tab MediaStream exists in Firefox (A3–A5); Chrome picker-steering
  options are ignored (A6). The picker is strictly pre-share staging.

## Rejected Alternatives

- **H-B "confirm-only, no browsable list" (explore 73, solid):** keep auto-pick, show only
  "Presents: X — change" that expands the list on demand. Lowest footprint, best perf, but
  it does not deliver the browsable candidate list the mission requires (alignment 5).
  Rejected as under-delivery; its "default is the top row" idea is folded into H-A.
- **H-C "separate moz-extension picker page/tab" (67.5, weak):** a dedicated picker page
  (research B1) with rich thumbnails. More real estate, but a new entrypoint that breaks the
  "one gesture opens the cockpit" flow and overlaps the out-of-scope approaches 3/4. Rejected.
- **H-D "replace pickSidebarPresentTarget entirely, drop auto-pick" (66, weak):** every
  present becomes an explicit pick. Simpler mental model but removes the shipped zero-click
  keyboard `fast-share` fast path and regresses tested auto-pick behavior. Rejected;
  auto-pick is kept as the keyboard/no-selection default (list[0]).
- **H-E "always-on live thumbnail grid" (60, weak):** a continuously-refreshing thumbnail
  grid of all tabs. Best delight, worst cost/privacy — needs Enhanced Control always-on and
  hammers `captureTab` (research approach-3 warns ~1–5 fps, heavyweight). Rejected for the
  same reason v3 rejected its "broad opt-in up front" (hyp-C); thumbnails stay
  opt-in + throttled + background-gated.

## Acceptance Criteria

Canonical frozen criteria in `.spectra/plans/tabrelay-preshare-picker.acceptance.md`
(**24 EARS blocks**, ears-lint clean; AC-386 withdrawn at critique, ids not renumbered).
Index: **AC-361..366** explicit-pick routing + background thumbnail gate · **AC-371..377**
candidate-list pure contracts · **AC-381..385** degraded rendering + thumbnails + upsell ·
**AC-391..396** ordering/refresh + accessibility + live-share interaction. Continues the repo
series (prior highest AC-351).

## Verification

- **Structural:** `ramza-lint` (this file) + `ramza-ears-lint` (acceptance) — green.
- **Dependency / call-site:** every file verdict names its consumer; each AC has a single
  owning story whose declared files contain that AC's VERIFY file (SP1→picker/launcher tests,
  SP2→integration/manifest, SP3→hud test, SP4→README). `presentTab` and
  `refreshPickerThumbnails` reuse the existing integration `browser.*` mock (which already has
  `tabs.get`, `tabs.captureTab`, `windows.create`, `tabs.move`) — no new mock surface.
- **Constraint:** timeboxes 1–2d/story, ~7d total; no-new-permission/command freeze
  mechanically tested (AC-366); thumbnails background-executed, Enhanced-Control-gated +
  throttled (AC-382/385); no new persisted state (§State). AC-394/395 are manual dated-README
  checklists, excluded from "npm test green".
- **Self-consistency (full tier):** three lenses over the SAME four-story set {SP1..SP4}.
  (a) *by layer*: SP1 pure core → SP2 background wiring (routing + thumbnail capture) → SP3
  view/renderer → SP4 smoke. (b) *by permission tier*: frozen-default {SP1 labels, SP2
  routing + no-grant thumbnail gate, SP3 degraded list + upsell} vs Enhanced-Control {SP2
  captureTab under grant, SP4 PF-P1}. (c) *by user journey*: build list (SP1) → pick a tab
  (SP2) → see it / upsell (SP3) → confirm live (SP4). All three preserve the same ordering
  anchor — the pure core (SP1) precedes every consumer, and the explicit pick always reuses
  `decideLaunchAction` rather than forking a decision table.
- **Adversarial (full tier):** sharpest self-attack — "without Enhanced Control the list is
  mostly opaque labels, so the feature barely helps." Answered head-on (R1): the rich rows
  that DO exist (active/Meet/granted tabs) + a one-tap honest upsell, not hidden. Second
  attack — "picking during a live share double-promotes." Answered by AC-363 routing through
  `swapShare`. Third — "streamed thumbnails re-trigger the dead-click rebuild." Answered by
  keeping image data OUT of the compared model (§view-model, AC-393).
- **Critic (full tier):** maker≠checker recorded (`ramza-gate critic`: author
  `ramza:planner:picker-author`, checker `ramza:critic:independent-review`). Cycle-1 critique
  returned REJECT (refine 2.8); this revision remediates all findings (see the refine note at
  the top). The critic re-reviews before Assemble; `ramza-gate advance --to A` is not
  self-taken.
- **Post-handoff:** `ramza-drift --range <base>..<head>` against the declared scope; criteria
  hash re-frozen via `ramza-freeze --amend`.

## Confidence

Computed via `ramza-score --rubric confidence` (state `gates[]`). One structural gap keeps
this from AUTO_PROCEED and is intentional under the full-tier maker≠checker rule:

1. **Awaiting critic re-review** — the independent critic REJECTed cycle 1; this refine pass
   remediates all findings and re-scores refine cycle 2. The critic must re-review the
   revised plan, acceptance, and handoff before Assemble. `advance --to A` is not self-taken.
2. **PF-P1 is documented-true but live-unverified** (arbitrary background-tab `captureTab`
   under `<all_urls>`); SP4 smoke closes it, with an honest no-thumbnail fallback if false.

Validation asks: (1) product sign-off on the degraded-list tradeoff (R1) and the upsell copy;
(2) the critic re-review before Vivi starts; (3) SP4 PF-P1 smoke before shipping
Enhanced-Control thumbnails.
