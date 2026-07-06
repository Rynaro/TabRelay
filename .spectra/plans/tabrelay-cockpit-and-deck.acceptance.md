# Acceptance Criteria — tabrelay-cockpit-and-deck

## Track 1 — Presenter Sidebar Cockpit

### AC-301 (ubiquitous)
GIVEN any build of the extension
WHEN the manifest is inspected
THEN a sidebar_action key declares the cockpit panel with a default title and icon
VERIFY: test/manifest.test.js "sidebar_action declared"

### AC-302 (state-driven)
GIVEN a TabRelay-staged share is live
WHEN the sidebar view-model is built for surface sidebar
THEN the model exposes the live cockpit affordances stop, swap, deck-next, deck-prev, remote controls
VERIFY: test/hud.test.js "sidebar live cockpit model"

### AC-303 (event-driven)
GIVEN the popup primary present-or-stage button is clicked
WHEN the click handler runs
THEN sidebarAction.open is called within that user-gesture handler
VERIFY: test/background.integration.test.js "present opens the sidebar within the gesture"

### AC-304 (unwanted-behavior)
GIVEN a sharingState change fires with no user gesture available
WHEN the background reacts to it
THEN sidebarAction.open is not called
VERIFY: test/background.integration.test.js "no gestureless sidebar open"

### AC-305 (state-driven)
GIVEN the popup and the sidebar are both open on the same state
WHEN each surface builds its view-model
THEN both derive from the same buildHudModel output differing only by the surface argument
VERIFY: test/hud.test.js "popup and sidebar share one model source"

### AC-306 (unwanted-behavior)
GIVEN the shared content lives in a chrome-stripped promoted popup-type window which cannot host a sidebar
WHEN the cockpit is opened
THEN the cockpit is opened in the normal meeting window rather than the promoted window
VERIFY: test/background.integration.test.js "cockpit opens in the meeting window"

### AC-307 (unwanted-behavior)
GIVEN platform fact PF-6 is false so the sidebar will not open from the popup gesture or will not persist
WHEN a share goes live
THEN the cockpit falls back to a popup-only surface that shows a badge nudge to reopen it
VERIFY: test/background.integration.test.js "PF-6 false degrades cockpit to popup-only with badge nudge"

## Track 2 — Share Queue / Deck

### AC-311 (event-driven)
GIVEN a share is live with a hosted tab
WHEN a promotable tab is added to the deck from the cockpit
THEN the deck record in storage.local gains an ordered entry for that tab
VERIFY: test/deck.test.js "add appends an ordered deck entry"

### AC-312 (event-driven)
GIVEN a live share with a deck of two or more entries
WHEN deck-next is invoked
THEN the currently hosted tab is moved back to its origin and the next deck entry is moved into the shared window as active
VERIFY: test/background.integration.test.js "deck-next cycles the hosted tab forward"

### AC-313 (event-driven)
GIVEN a live share with a deck of two or more entries
WHEN deck-prev is invoked
THEN the hosted tab moves back and the previous deck entry becomes the hosted active tab
VERIFY: test/background.integration.test.js "deck-prev cycles the hosted tab backward"

### AC-314 (state-driven)
GIVEN a deck exists in storage.local
WHEN the background event page wakes and reconciles
THEN deck entries whose tabs no longer exist are dropped
VERIFY: test/deck.test.js "wake reconcile drops dead deck entries"

### AC-315 (unwanted-behavior)
GIVEN platform fact PF-3 is false so window capture does not follow the active tab
WHEN a deck cycle runs
THEN the cockpit surfaces the PF-3 degradation notice instead of silently showing the wrong tab
VERIFY: test/hud.test.js "deck cycle honors PF-3 fallback notice"

### AC-316 (unwanted-behavior)
GIVEN the deck-cycling move into the promoted window is rejected by Firefox
WHEN a deck cycle runs
THEN the deck state is left unchanged and an honest failure notice is surfaced
VERIFY: test/background.integration.test.js "deck cycle failure leaves deck intact"

## Track 3 — Picker Coaching + Confidence Preview

### AC-321 (ubiquitous)
GIVEN any build of the extension
WHEN the manifest is inspected
THEN a content_scripts entry is scoped to https://meet.google.com/* and introduces no new host permission
VERIFY: test/manifest.test.js "meet coach content script scoped to existing host"

### AC-322 (event-driven)
GIVEN the Meet present-intent flow is detected in the page
WHEN the coach content script reacts
THEN an in-page coach hint naming the SHARING-marked window is shown without touching the OS picker
VERIFY: test/coach.test.js "coach renders in-page hint on present intent"

### AC-323 (event-driven)
GIVEN the present-or-stage gesture is active on a promotable content tab
WHEN promotion runs and activeTab is still granted on that tab
THEN a one-shot tabs.captureTab snapshot plus the tab title and favicon are recorded before the tab is moved
VERIFY: test/background.integration.test.js "promote-time snapshot captured under activeTab"

### AC-324 (state-driven)
GIVEN a promote-time snapshot exists for the live share
WHEN the cockpit confidence card is built
THEN the card shows the snapshot thumbnail labelled as staged at share start, not as a live feed
VERIFY: test/hud.test.js "confidence card shows staged snapshot"

### AC-325 (unwanted-behavior)
GIVEN tabs.captureTab is unavailable or returns no image under the frozen surface
WHEN the confidence card is built
THEN the card falls back to title and favicon confirmation and never renders a fake thumbnail
VERIFY: test/hud.test.js "confidence card falls back to title and favicon"

### AC-326 (optional-feature)
GIVEN the Enhanced Control optional permission is granted
WHEN the confidence card is built
THEN the confidence card refreshes its thumbnail via a captureTab call on a fixed interval
VERIFY: test/hud.test.js "live thumbnail refreshes on interval under Enhanced Control"

### AC-327 (ubiquitous)
GIVEN any default build without a runtime grant
WHEN the confidence-preview code path runs
THEN no all_urls host access is used for capture
VERIFY: test/coach.test.js "no all_urls capture without grant"

## Track 4 — Remote Tab Control

### AC-331 (event-driven)
GIVEN a live share with a hosted tab and no optional permission granted
WHEN a base remote control reload, back, forward, or zoom action is invoked from the cockpit
THEN the corresponding tabs API acts on the hosted tab with no host permission required
VERIFY: test/remote.test.js "base controls need no host permission"

### AC-332 (state-driven)
GIVEN the Enhanced Control optional permission is not granted
WHEN the cockpit renders remote controls
THEN scroll, media, and laser controls are shown as a locked opt-in tier
VERIFY: test/hud.test.js "opt-in controls locked without grant"

### AC-333 (event-driven)
GIVEN the user activates the Enhanced Control unlock from a cockpit button
WHEN the handler runs
THEN permissions.request for the origin <all_urls> is called within that user gesture with honest explanatory copy shown first
VERIFY: test/hud.test.js "enhanced unlock requests within gesture with copy"

### AC-334 (optional-feature)
GIVEN the Enhanced Control optional permission is granted
WHEN a scroll, media-toggle, or laser action is invoked
THEN it runs via scripting only against the hosted tab
VERIFY: test/remote.test.js "opt-in actions scoped to the hosted tab"

### AC-335 (unwanted-behavior)
GIVEN the user revokes the Enhanced Control permission
WHEN the cockpit re-renders
THEN the opt-in controls return to the locked state and no capture or scripting is attempted
VERIFY: test/hud.test.js "revoke re-locks opt-in tier"

## Track 5 — Manifest surface and freeze

### AC-341 (ubiquitous)
GIVEN any build of the extension
WHEN the install-time permissions and host_permissions are inspected
THEN they are exactly activeTab, storage, scripting and host https://meet.google.com/* unchanged from v2
VERIFY: test/manifest.test.js "install-time permission surface still frozen"

### AC-342 (ubiquitous)
GIVEN any build of the extension
WHEN the optional_permissions key is inspected
THEN it declares exactly the <all_urls> origin and nothing is pre-granted at install
VERIFY: test/manifest.test.js "optional_permissions declared and default off"

### AC-343 (ubiquitous)
GIVEN any build of the extension
WHEN the commands key is inspected
THEN at most four commands carry a suggested_key and none collides with the existing fast-share binding
VERIFY: test/manifest.test.js "suggested-key commands within ceiling and no collision"

## Track 6 — Live smoke gate

### AC-351 (optional-feature)
GIVEN a live meet.google.com call in Firefox with the extension loaded via about:debugging
WHEN the operator runs the README smoke checklist
THEN platform facts PF-2, PF-3, PF-5, PF-6, PF-7 are each checked off with observed results
VERIFY: README.md smoke checklist section updated with dated results
