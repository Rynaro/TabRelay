# TabRelay — MVP Product + Technical Specification

*Mirror of `.spectra/changes/tabrelay-mvp-spec/spec.md` as of 2026-07-03 (authoritative; reconciled post-CF-1 amendment)*

> SPECTRA spec · ESL change `tabrelay-mvp-spec` · tier **full** · status **proposed**
> maker `vivi` · checker `vigil` · Firefox-first WebExtension (MV3, event page)
> Confidence **82% (VALIDATE)** — 4 load-bearing platform assumptions need MDN/Bugzilla confirmation before build.

## 0. Framing verdict (against the orchestrator's prior)

The proposed A/B/C decomposition is the correct minimal MVP and is **endorsed**, with two honest refinements:

- **R-a:** Promote into a `windows.create({tabId, type:"popup"})` window, not a normal one. A lone popup strips the tab strip / address bar → *more distinct* in the picker and *more private* (no other-tab or URL leakage on-screen). Pending A1.
- **R-b:** Downgrade feature B's promise from "remember last **successful source**" to "remember last **staged shape**." `sharingState` tells us capture is *active*, not *which* picker entry was clicked (A4). We can confirm "a share started after we staged shape S," not that S was chosen. The brief over-promises here.

Everything else survives scrutiny and beats the alternatives: sidebar HUD is window-scoped and heavier; injection-based stop costs host-permissions + fragility (→ Phase 2); title-only is too weak to solve "share just this tab."

## 1. Product framing

TabRelay reduces Firefox screen-sharing friction to the minimum viable set, scoped strictly to the **share lifecycle**. Firefox has **no per-tab capture** — `getDisplayMedia()` offers only *windows* and *screens*, the native picker is browser chrome an extension cannot restyle/reorder/pre-select/bypass, and there is no `tabCapture`/`preferCurrentTab`/`CaptureController` [ASSUMPTION A0, cutoff Jan 2026]. This is the root cause of pain #1 and is **not** fixable at the extension layer. So TabRelay does not fight the picker; it **stages the environment** so the right choice is one obvious click: tab→window promotion is the honest "share this tab" path (promote → pick that window → demote on stop); presenter status comes free and injection-free from `sharingState` + `tabs.onUpdated`; per-origin memory pre-stages the *next* share.

Target user: meeting-heavy Firefox users on meet.google.com, *.zoom.us, teams.microsoft.com. Value: repeat-share drops to *trigger → one picker click*, with the meeting reachable throughout.

## 2. Non-goals

- **No Chrome-parity clone.** No emulated per-tab capture; no picker restyle/reorder/filter/pre-select/bypass — impossible at the extension layer.
- **No page-script injection in MVP** (no `getDisplayMedia` wrapping, no meeting-origin host permissions). → Phase 2, per-origin opt-in.
- **No always-on-top, no programmatic Picture-in-Picture, no altering Firefox's sharing indicator, no stopping another page's tracks** — named platform hard-limits.
- **No Google Slides / presenter control** (explicitly Phase 2).
- **No cloud, account, sync, native-messaging bridge, telemetry, hidden identifiers, or network.** Data-residency = 100% on-device.
- **Not a meeting tool** — no recording, annotation, chat, layout manager, or multi-monitor orchestration. **Firefox-first only.**

## 3. MVP feature set

### A. Fast Share Launcher
One toolbar click **or** one keyboard command (`commands`, user-remappable). Prioritizes the current tab; falls back to a direct window/screen path when tab-sharing is not viable.

- **AC-A1** — GIVEN the active tab is a normal page (viable target) AND the user triggers Fast Share, WHEN the launcher runs, THEN the tab is promoted into its own focused, clearly-identified window so the user's *next* native-picker click lands on it — no manual window juggling.
- **AC-A2** — GIVEN the active tab cannot be promoted (it *is* the meeting tab, an `about:`/privileged page, or a pinned/app tab), WHEN the launcher runs, THEN promotion is skipped and a direct window/screen path is surfaced (focus the meeting tab for the native picker) with a one-line reason.
- **AC-A3** — GIVEN a configured shortcut, WHEN pressed, THEN the identical launcher path runs (toolbar/keyboard parity).

### B. Share Picker QoL (staging, not replacement)
Cannot touch the native picker, so QoL = pre-staging + memory keyed by origin (eTLD+1), local-only.

- **AC-B1** — GIVEN a prior completed share on origin X with staged shape S (`tab-promoted-window` | `window` | `screen`), WHEN Fast Share runs again on X, THEN S is pre-staged as the default action (auto-promote if `tab`, else jump straight to the picker), reducing repeat-share to *trigger → one picker click*.
- **AC-B2** — GIVEN no memory for the origin, WHEN Fast Share runs, THEN it defaults to tab-promotion if viable else the direct path, and records the shape once `sharingState` confirms an active share.
- **AC-B3** — GIVEN a promoted window exists, WHEN the user reads the picker's window list, THEN it is visually unambiguous (lone popup, and/or `document.title` prefixed e.g. `🎯 SHARING — <title>`). Title-prefix **degrades gracefully** — the lone popup alone is distinct if injection is unavailable.

### C. Presenter Continuity (zero-injection HUD)
Driven purely by `sharingState`; keeps the meeting reachable.

- **AC-C1** — GIVEN any tab has active `sharingState` (screen/camera/mic), WHEN capture starts or stops, THEN the toolbar badge reflects it within one `tabs.onUpdated` event, no page-script injection.
- **AC-C2** — GIVEN sharing is active, WHEN the user opens the HUD popup, THEN it shows the capturing tab (title if `tabs` granted, else "a tab"), the source kind, and **Return to capturing tab** + **Restore promoted tab** actions.
- **AC-C3** — GIVEN a promoted tab, WHEN the user clicks **Restore** or sharing ends, THEN the tab is `tabs.move`d back to its original window and index and the popup window closes — no orphan, no lost position.
- **AC-C4 (honest stop)** — GIVEN the zero-injection MVP, WHEN the user clicks **Stop sharing**, THEN TabRelay *focuses the capturing tab* so the user stops via Firefox's native indicator / the meeting control. UI copy states plainly MVP cannot kill the track itself (Phase 2).

### "Good enough" definition of done
1. Repeat-share on a known origin = trigger → one picker click → live share, no window juggling.
2. HUD reflects real sharing state with **no false positives/negatives** across start/stop.
3. Promotion is **always reversible** — no orphaned windows, tab restored to original index, no lost tab/session state.
4. Manifest is verifiably **zero host_permissions, zero network, zero telemetry**.
5. Works on meet/zoom-web/teams-web with **no per-site code**.

## 4. Permission model

Minimal by construction. `commands` and `action` are manifest keys, **not** permissions (no prompt).

| Capability | API / key | Status | Why | Privacy cost |
|---|---|---|---|---|
| Keyboard entry | `commands` | manifest key | Fast Share shortcut | none |
| Toolbar + badge + popup | `action` | manifest key | HUD + entry point | none |
| Act on current tab / one-shot title prefix | `activeTab` | **required** | Promote + optional `document.title` prefix on the actioned tab | Low — one title write; no persistent host access |
| Cross-tab `sharingState` + tab titles in HUD | `tabs` | **recommended, droppable** | Monitor which tab captures + show its title | Med — reads all tab URLs/titles (local only). Droppable → HUD shows "a tab"; jump-to-capturing-tab still works |
| Per-origin share-shape memory | `storage` | **required** | `storage.local` map origin→shape + MV3 reconciliation | Low — stores eTLD+1 + enum only; never URLs/content |
| Tab→window promotion + restore | `windows` / `tabs.move` | built-in (no extra grant for the op) | Core "share this tab" mechanism | Low — rearranges windows locally |
| One-shot title-prefix inject, pre-promotion | `scripting` | **required** (amended 2026-07-03, see below) | `activeTab` does not survive tab adoption into the promoted window (Q2), so the title-prefix write must run via `scripting.executeScript` *before* `windows.create`, scoped by the same `activeTab` grant — no `host_permissions` | Low — one scoped, one-shot script run against the actioned tab only; no persistent content script |

**Excluded from MVP:** `host_permissions` (any meeting origin), `nativeMessaging`, `webRequest`, all network/host access. `activeTab` — not broad host grants — carries the title-prefix, and `scripting` (see row above) is the mechanism that survives the Q2 ordering constraint; neither is a broad host grant. The whole story is *local metadata + local storage*; nothing leaves the device. Memory stores only `{ "meet.google.com": { shape, lastUsed } }` — no full URLs, no content, no identifiers; user-clearable.

> **Amendment (2026-07-03, by maker vivi, post-verification):** this section originally excluded `scripting` from the MVP permission set. Implementation-time platform verification confirmed Q2 (the `activeTab` grant does not survive tab adoption into the promoted window), which forces the one-shot title-prefix inject to run via `browser.scripting.executeScript` *before* `windows.create`, synchronously in the same handler — `scripting` is therefore a required permission, not an excluded one. Reconciles this spec artifact (and `spec.yaml`) with the accepted deviation recorded against checker finding CF-1; no other change to this section's intent (still zero `host_permissions`, zero network).

## 5. Technical approach

**Manifest V3, Firefox event-page background** (not a strict service worker); `browser.*` promise APIs.

- **Pure-WebExtensions can do:** toolbar/command entry; `windows.create({tabId, type:"popup"})` promotion + `tabs.move` restore with `storage.local` bookkeeping; per-origin memory; `sharingState`-driven badge + popup HUD; one-shot `activeTab` title prefix; focus/jump (`tabs.update` + `windows.update`). **Cannot:** everything in §2's hard-limits.
- **Companion page / sidebar / native bridge?** — **None needed for MVP.** Badge + popup is smaller than a sidebar (which is window-scoped and heavier). A native-messaging bridge is unnecessary and would violate the invasiveness/permission constraints. Phase 2 injection needs a *content script*, not a native bridge.

**Modules:** `background` (event page) — `commands`/`action` handlers; `tabs.onUpdated`(sharingState)→badge; promotion/demotion orchestration; storage; `windows.onRemoved`/startup reconciliation. `popup` (HUD) — renders state, buttons for return/restore/stop. Optional one-shot `activeTab` inject — sets/reverts `document.title` on the promoted tab only.

**State** (`storage.local`, persisted so event-page unload is safe): `{ origins:{<etld+1>:{shape,lastUsed}}, promotions:{<windowId>:{tabId,originWindowId,originIndex,originalTitle}} }`. Reconcile `promotions` on wake and `windows.onRemoved` → no orphans (defensive demote).

**Smallest UI:** one toolbar action (badge + ~3-button popup), one keyboard command, one tiny options surface (remap shortcut, clear memory, toggle the `tabs` permission). Deliberately not a meeting tool.

## 6. Risk register

| ID | Risk | Impact | Mitigation |
|---|---|---|---|
| R1 [A1] | `windows.create({tabId, type:"popup"})` may not accept an existing tab / strip chrome | Med | Feature-detect; fall back to `type:"normal"` (works, more chrome) |
| R2 [A2] | `activeTab` may not survive the tab move+focus change, breaking title-prefix inject | Low | Inject synchronously at promotion; else rely on lone-popup distinctiveness. **Do not** escalate to host permissions — title-prefix is a nice-to-have |
| R3 [A4] | `sharingState` may not distinguish window vs monitor vs promoted-window; "last source" degrades to "last staged shape" | Med | Record staged shape + confirm active; set UI expectations (§0 R-b) |
| R4 | Meeting apps run their own share UI; staging can't force the user to click our window | Med | Distinct window + title; never claim to bypass the picker |
| R5 | Orphaned promotion if user closes the popup window / browser mid-share | Med | `windows.onRemoved` cleanup + startup reconciliation from `storage.local` |
| R6 [A3] | `sharingState` may require `tabs` to read via `tabs.query` | Low-Med | If so, `tabs` becomes strictly required (not just for titles) — verify on MDN |
| R7 | Some SPAs re-init on window move, disrupting the shared page | Med | Test top-3; shared content is usually a static doc/app tolerant of moves; document |
| R8 | `tabs` grants broad local tab-metadata read (privacy perception) | Med | Data-minimization; no network; prominent rationale; ship a no-`tabs` build |
| R9 | MV3 event-page unload loses in-memory promotion map | Med | Persist map in `storage.local`; reconcile on wake |
| R10 | Shortcut collision with meeting app / OS | Low | User-remappable via `commands` + options |

## 7. Phase 2 augment candidates

- **P2-1 `getDisplayMedia` wrapping** (per-origin opt-in): content script wraps `navigator.mediaDevices.getDisplayMedia` via `wrappedJSObject`/`exportFunction` to retain track handles → *true in-extension Stop* + re-share-last-source. Cost: `scripting` + `host_permissions` on opted-in origins; fragile to app updates.
- **P2-2 Google Slides presenter control** (deferred augment): drive slides from the HUD; needs host permission + injection on the Slides origin.
- **P2-3 Window-position presets** for "meeting always visible" layouts (OS still owns always-on-top).
- **P2-4 Named per-meeting profiles** beyond coarse origin keys. **P2-5 Optional sidebar HUD.** **P2-6 Richer source fidelity** if Firefox exposes window-vs-screen in `sharingState`.

## 8. Open questions and unknowns

- **Q1 (A1):** Does `windows.create({tabId, type:"popup"})` accept an existing tab and strip chrome? Determines the promotion window type.
- **Q2 (A2):** Does `activeTab` survive promotion for the one-shot title inject, or is `scripting`+host required? Determines whether title-prefix stays permission-free.
- **Q3 (A3):** Does `tabs.query` expose `sharingState` without `tabs`? Determines the truly-minimal permission set.
- **Q4 (A4):** Does `sharingState` distinguish window vs full-screen vs promoted-window? Determines feature-B fidelity.
- **Q5:** Do meet/zoom-web/teams-web survive a window move without losing call/share state? (empirical, top-3)
- **Q6:** Is a `storage`-persisted promotion map + wake reconciliation sufficient for Firefox MV3 event-page lifetime?
- **Q7:** Any post-cutoff Firefox API to influence the native picker default/order? (assume **no**)
- **Q8 (UX):** Promotion one-step (promote→picker, easy undo) or two-step (promote→confirm→picker)? Prior: **one-step with easy undo.**

---

### Top 3 load-bearing assumptions
1. **A1** — `windows.create({tabId, type:"popup"})` promotes an existing tab into a chrome-stripped window (core "share this tab" mechanism).
2. **A4** — `sharingState` does *not* reveal which picker entry was chosen → feature B is "last staged shape," not "last confirmed source."
3. **A2/A3** — `activeTab` covers the title-prefix inject and `sharingState` is readable without `tabs` → keeps MVP at `activeTab`+`storage`, `tabs` optional. If false, permissions widen slightly (still no host/network).
