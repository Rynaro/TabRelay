# Acceptance Criteria — tabrelay-preshare-picker

Continues the repo AC series (highest prior AC-351). Numbering grouped in tens per
track, same convention as v2/v3. **24 active criteria.**

> **Withdrawn at critique (refine cycle 1):** AC-386 (promote-time snapshot reuse in the
> picker) was removed. `captureSnapshot` stores `{dataUrl,title,favIconUrl,ts}` with no
> `snapshot.tab` field, and the tab a snapshot depicts is the hosted tab, which AC-373
> excludes from candidates — so the criterion could essentially never fire. Snapshot reuse
> is Deferred to a future layer. Remaining AC ids are intentionally **not** renumbered.

## Track P1 — Explicit pick routes into the existing promote/present/swap flow

### AC-361 (event-driven)
GIVEN no TabRelay share is live and a meeting tab is open
WHEN a presentTab message carrying a candidate tabId is handled
THEN that specific chosen tab is promoted and presented to the meeting
VERIFY: test/background.integration.test.js "presentTab presents the chosen tab to the meeting"

### AC-362 (event-driven)
GIVEN no TabRelay share is live and no meeting tab is open
WHEN a presentTab message carrying a candidate tabId is handled
THEN that specific chosen tab is staged in its own promoted window
VERIFY: test/background.integration.test.js "presentTab stages the chosen tab"

### AC-363 (event-driven)
GIVEN a TabRelay-promoted share is live and the chosen tab is not the hosted tab
WHEN a presentTab message carrying that candidate tabId is handled
THEN the chosen tab is routed through swapShare rather than creating a second promotion
VERIFY: test/background.integration.test.js "presentTab while live swaps rather than double-promoting"

### AC-364 (unwanted-behavior)
GIVEN a presentTab tabId whose browser.tabs.get lookup rejects because the tab is gone
WHEN the rejection is caught
THEN an honest lastNotice is surfaced and no promotion is created
VERIFY: test/background.integration.test.js "presentTab on a rejected tab lookup surfaces a notice"

### AC-365 (unwanted-behavior)
GIVEN a presentTab tabId that has become a meeting-host tab or an already-promoted tab since the list was rendered
WHEN the message is handled
THEN the target is skipped with an honest notice rather than promoted
VERIFY: test/background.integration.test.js "presentTab re-validates the target against fresh exclusions"

### AC-366 (ubiquitous)
GIVEN any build of the extension
WHEN the install-time permissions, host_permissions, and commands are inspected
THEN they remain exactly activeTab, storage, scripting, host https://meet.google.com/*, and the existing commands with no tabs permission and no new command added
VERIFY: test/manifest.test.js "picker adds no install-time permission or command"

## Track P2 — Candidate-list pure-function contracts (lib/picker.js)

### AC-371 (state-driven)
GIVEN a list of tabs across several windows
WHEN buildCandidateList is called
THEN it returns every eligible tab ordered by lastAccessed descending
VERIFY: test/picker.test.js "candidate list returns all eligible tabs by recency"

### AC-372 (unwanted-behavior)
GIVEN a tab whose id is in the meeting-host id set
WHEN buildCandidateList is called
THEN that meeting-host tab is absent from the returned candidates
VERIFY: test/picker.test.js "meeting-host tabs are excluded from candidates"

### AC-373 (unwanted-behavior)
GIVEN a tab whose id is a promotion hostedTabId
WHEN buildCandidateList is called
THEN that already-promoted tab is absent from the returned candidates
VERIFY: test/picker.test.js "already-promoted tabs are excluded from candidates"

### AC-374 (unwanted-behavior)
GIVEN a pinned tab and a TabRelay-owned moz-extension page tab
WHEN buildCandidateList is called
THEN both are absent from the returned candidates
VERIFY: test/picker.test.js "pinned tabs and own extension pages are excluded"

### AC-375 (state-driven)
GIVEN a candidate tab whose title and favIconUrl are readable
WHEN buildCandidateList annotates it
THEN the entry is marked not-redacted with its real title and favicon carried through
VERIFY: test/picker.test.js "readable candidates carry real title and favicon"

### AC-376 (state-driven)
GIVEN a candidate tab whose title and favIconUrl are redacted by Firefox
WHEN buildCandidateList annotates it
THEN the entry is marked redacted with a generated label built only from id, windowId, and lastAccessed
VERIFY: test/picker.test.js "redacted candidates get an honest generated label"

### AC-377 (ubiquitous)
GIVEN the same tab list and exclusion sets including a TabRelay-owned moz-extension page
WHEN pickSidebarPresentTarget and buildCandidateList both run over the shared eligibility predicate
THEN pickSidebarPresentTarget never returns the own-extension-page tab that buildCandidateList also excludes
VERIFY: test/launcher.test.js "auto-pick and candidate list share one eligibility rule including own-extension-page exclusion"

## Track P3 — Degraded rendering, thumbnails, and the Enhanced Control upsell

### AC-381 (optional-feature)
GIVEN the Enhanced Control optional permission is granted
WHEN the sidebar picker view-model is built
THEN the picker section is marked thumbnails-enabled
VERIFY: test/hud.test.js "picker marks thumbnails enabled under Enhanced Control"

### AC-382 (ubiquitous)
GIVEN a default build without the Enhanced Control grant
WHEN a picker thumbnail refresh is requested of the background
THEN no captureTab call is issued for any candidate tab
VERIFY: test/background.integration.test.js "picker thumbnail refresh issues no captureTab without the grant"

### AC-383 (state-driven)
GIVEN at least one candidate is redacted and Enhanced Control is not granted
WHEN the sidebar picker view-model is built
THEN it flags an upsell carrying honest copy that names revealing tab names plus previews
VERIFY: test/hud.test.js "picker surfaces the Enhanced Control upsell when redacted"

### AC-384 (event-driven)
GIVEN the picker upsell is shown
WHEN its unlock action id is inspected
THEN it equals the existing enhanced-unlock action so the same gesture-bound permissions.request path is reused
VERIFY: test/hud.test.js "picker upsell reuses the enhanced-unlock action"

### AC-385 (optional-feature)
GIVEN Enhanced Control is granted and a thumbnail cache with timestamps
WHEN shouldCaptureThumbnail is evaluated for a candidate
THEN it returns true only within the min-interval, per-refresh-count, and cache-TTL limits
VERIFY: test/picker.test.js "thumbnail capture obeys the throttle contract"

## Track P4 — Ordering, refresh, accessibility, and live-share interaction

### AC-391 (event-driven)
GIVEN a candidate list built from one tab ordering
WHEN buildCandidateList runs again after lastAccessed values change
THEN the returned order reflects the new most-recently-used ordering
VERIFY: test/picker.test.js "candidate list re-sorts when recency changes"

### AC-392 (state-driven)
GIVEN a built sidebar picker view-model with candidates
WHEN its entries are inspected
THEN each entry has a stable id plus an accessible label, with exactly one entry flagged as the default target
VERIFY: test/hud.test.js "picker exposes stable ids, labels, and a single default"

### AC-393 (unwanted-behavior)
GIVEN two sidebar picker models whose entries carry identical stable keys and flags but no image data
WHEN hudModelsEqual compares them
THEN it reports equal so an unrelated tab-churn event does not rebuild the picker DOM
VERIFY: test/hud.test.js "value-identical picker models compare equal"

### AC-394 (optional-feature)
GIVEN the sidebar picker rendered in Firefox
WHEN the operator runs the keyboard-accessibility smoke checklist
THEN arrow-key row navigation, Enter/Space to pick, a visible focus ring, and reduced-motion behavior are each checked off
VERIFY: README.md picker accessibility smoke checklist updated with dated results

### AC-395 (optional-feature)
GIVEN a live Firefox session with Enhanced Control granted
WHEN the operator runs the picker thumbnail smoke checklist
THEN captureTab of an arbitrary background candidate tab and metadata un-redaction are confirmed, or the no-thumbnail degraded fallback is confirmed
VERIFY: README.md picker thumbnail smoke checklist updated with dated results

### AC-396 (unwanted-behavior)
GIVEN a presentTab message originating inside the already-open sidebar
WHEN it is handled
THEN sidebarAction.open is not called
VERIFY: test/background.integration.test.js "presentTab never opens the sidebar"
