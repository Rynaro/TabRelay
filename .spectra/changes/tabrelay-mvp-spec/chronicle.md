# TabRelay MVP Spec — Lifecycle Chronicle

## Proposed (2026-07-03, tier **full**)
Maker `vivi` proposed the MVP product + technical specification as a SPECTRA spec via ESL. Envelope message_id `aa27bf69-30f8-4e86-8c87-2919eea5e338` captured at sha256 `35abe826…` (ecl-trace.jsonl:1, initial verify_pass 2026-07-03). Spec defined the A/B/C feature set (Fast Share Launcher, Picker QoL, Presenter Continuity) with zero host_permissions, zero network, and **four load-bearing platform assumptions** (A1–A4) requiring validation before build.

## Platform-Fact Verification Round (2026-07-03)
Comprehensive MDN + gecko-dev + BCD research confirmed three assumptions and refuted one:

- **Q1 (A1) CONFIRMED:** `windows.create({tabId, type:"popup"})` accepts existing tabs and strips chrome (core promotion mechanism viable).
- **Q2 (A2) REFUTED:** `activeTab` grant **does not survive** tab adoption into a promoted window, forcing the one-shot title-prefix inject to run via `scripting.executeScript` *before* `windows.create` — **`scripting` permission required** (originally excluded from MVP; accepted deviation CF-1). Ordering constraint: scripting + activeTab both precede windows.create({tabId,type:'popup'}).
- **Q3 (A3) CONFIRMED:** `tabs.query`/`tabs.onUpdated` **expose `sharingState` without the `tabs` permission** — `tabs` was dropped from the manifest entirely (final permission set: `activeTab`, `storage`, `scripting`; tradeoff: HUD cannot show the capturing tab's title).
- **Q4 (A4) CONFIRMED — fidelity upgrade:** `sharingState.screen` **does distinguish source type** (`"Screen" | "Window" | "Application"`), and `tabs.onUpdated` accepts a `sharingState` properties filter. This upgraded Feature B beyond the spec's pre-research §0 R-b downgrade: per-origin memory records the *observed* surface kind (via `deriveShape`), not merely the staged shape. Caveat: `sharingState` is Firefox-only and absent from current MDN — code is absence-tolerant.

## In-Progress (2026-07-03, extension implementation by vivi)
Maker vivi implemented the extension across background event page, popup HUD, and optional title-prefix inject. Extension shipped **56 passing tests** (test output in checker_note, change.json:17–18). Manifest verified exactly `[activeTab, storage, scripting]` — zero host_permissions (verified via grep + web-ext lint). All AC-A/B/C checks designed for **manual verification** (dependent on live Firefox environment; automated tests confirm internal state only). Per-origin memory (`storage.local`) and promotion map reconciliation on event-page wake proven via integration tests.

## Verified Round 1 (2026-07-03, independent checker, 4 findings)
Orchestrator-delegated independent checker agent (roster checker `vigil` designated but lacks npm in Bash allowlist; tonberry MCP writes unavailable in sandboxed environment) ran:
- `npm test` → 56 pass (all green)
- `npx web-ext lint --source-dir extension` → 0 errors, 2 warnings (feature-detected API calls), 1 notice (missing data-collection preamble)
- Manifest permission audit (grep + inspection): exactly [activeTab, storage, scripting]; zero host_permissions (verified)
- Hard constraint checks: MV3 event page (background.scripts, no service_worker), zero content_scripts, scripting used only for two one-shot title prefix/restore calls (background.js:69, 134)
- Network audit: zero fetch/XMLHttpRequest/WebSocket/EventSource/sendBeacon/remote-import; zero UUID/analytics/telemetry
- Ordering and storage verification: Q2 constraint proven (tab.url read and scripting.executeScript both precede windows.create); AC-C3 reconcile path tested (integration test seeded storage directly)

**Findings recorded in change.json checker_findings (lines 19–24):**
- **CF-1** (minor): Spec artifacts not amended for scripting permission (spec.md §4 and spec.yaml still excluded 'scripting')
- **CF-2** (minor-moderate): AC-A2 reason (lastNotice) surfaced only in idle HUD, invisible during actual promotion
- **CF-3** (minor): Re-invoking Fast Share on an already-promoted tab creates a new popup, losing original position restoration
- **CF-4** (minor): Integration test assertion over-claimed surfacing while asserting only storage write

Residual gate: **Manual Firefox smoke test** (README checklist) deferred — platform facts Q1/Q3/Q4 and all manual AC checks require live Firefox environment.

## Reopened In-Progress → Fix Round (2026-07-03, maker vivi)
Maker reopened by user/coordinator order to address CF-1 (spec amendment), CF-2 (reason surfacing), and CF-4 (test assertion). CF-3 (re-promotion loss-of-position edge case) explicitly deferred to future change (out of scope).

**Fixes applied (verified 2026-07-03 by same independent checker):**
- **CF-1 resolved:** spec.md §4 amended with new `scripting` permission table row (Q2 rationale + active-survival explanation) + dated amendment blockquote; spec.yaml updated (permissions.required += scripting with required_rationale + amendments entry); envelope re-hashed to `b4bf3e4c…` (ecl-trace.jsonl:2, verify_pass by vivi-maker 2026-07-03). No other spec sections altered.
- **CF-2 resolved:** background.js#flashNotice (line 262) surfaces AC-A2 reason on action button (badge '!' + tooltip, revert after 8s via refreshBadgeAndPopup auto-recompute — proven to revert to LIVE, not blank, when another tab shares). Timer cleared before re-set (no pile-up); zero new permissions. Two new integration tests (test/background.integration.test.js:281–337) cover idle and sharing-elsewhere paths. README not extended to eyeball flash (behavior automated-test covered).
- **CF-4 resolved:** Integration test assertion messages now match what they assert — storage persistence, surfacing, timer, revert state each separately asserted (test/background.integration.test.js:287–306).

**Test count:** 58 pass (was 56; +2 are genuine CF-2 coverage). npm test, web-ext lint, grep audits repeated (same 0 errors, 2 warnings, 1 notice; manifest unchanged). Manifest still exactly [activeTab, storage, scripting].

## Re-Verified (2026-07-03, same orchestrator-delegated independent checker)
Checker re-ran conformance suite (C1–C6 MUST checks, C7–C8 SHOULD advisories per ESL §5.1). Envelope integrity re-confirmed: sha256(spec.md) = `b4bf3e4c…` matches envelope integrity.value. All fixes verified as above. Residual: CF-3 open-deferred; manual Firefox smoke test (README checklist §2 not extended to eyeball '!' flash, but behavior automated-test covered) still the final gate for platform facts Q1/Q3/Q4 and all AC-* manual checks.

## Environment Fallbacks (Non-blocking)
Two documented limitations in this session:
1. **tonberry MCP writes sandboxed** (confirmed via dry_run transition that could not resolve the project filesystem). All lifecycle transitions (proposed → in_progress, in_progress → verified, verified → in_progress, in_progress → verified, now verified → archived) recorded **manually** in change.json (via Edit/Write) with notes in transition_note, reopen_note, checker_note fields. Tonberry reads (assess, list, status) work; writes (propose, transition, archive, drift_check persist) fail gracefully.
2. **Checker substitution** (roster checker `vigil` lacks npm in Bash allowlist). Orchestrator delegated general independent-checker agent to run verification suite. Maker ≠ checker constraint preserved (vivi ≠ orchestrator-delegate; vivi ≠ same delegate on re-verify). Both transition_note and checker_note record this fallback.

## Archived (This Hop, 2026-07-03 by IDG)
ESL archive hop approved by user. Mirror reconciled (.spectra/specs/tabrelay-mvp-spec.md updated with CF-1 scripting row + amendment blockquote + 2026-07-03 header). Chronicle written (this file). change.json status transitioned from verified → archived (manual via Edit, tonberry unavailable; archived_at: "2026-07-03", archived_by: "idg"). Change folder retained in place (not moved to archive/ subdirectory per manual-fallback decision note in change.json).

## Residual Risk & Deferred Work
- **Manual Firefox smoke test pending** (README checklist): All AC-A/B/C checks require live Firefox environment with meet.google.com / zoom.us / teams.microsoft.com — automated tests confirm internal state machinery only. Platform facts Q1/Q3/Q4 (window strip/tabs permission/sharingState source) and SPA window-move survival only provable live.
- **CF-3 deferred (future change):** Re-promotion of already-promoted tab loses original position restoration. Graceful degradation (demoteTab catches failed tabs.move), but violates "no lost position" definition-of-done. Out of scope per user; flagged for Phase 2 / future change.

---

*Traceability:*
- Proposed hash: change.json created_at, ecl-trace.jsonl line 1 (initial sha)
- Platform-fact verdicts: change.json checker_note (Q1–Q4 confirmations/refutation)
- Findings & fixes: change.json checker_findings array (CF-1–CF-4, severities, resolutions)
- Implementation detail audits: change.json checker_note (test count, grep results, manifest audit, ordering verification)
- Envelope re-hash: ecl-trace.jsonl line 2 (b4bf3e4c… post-CF-1)
- Fallback notes: change.json transition_note, reopen_note, checker_note
- Archive: change.json status, archived_at, archived_by fields (this hop)
