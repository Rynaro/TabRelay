# Engine-Grade WebExtensions Reference

How to design and build add-ons that exploit the Firefox engine rather than the
lowest-common-denominator Chrome API. Engine internals live in
`toolkit/components/extensions/` (searchfox). Facts dated 2026-06-30 — re-verify
Chrome-parity and MV3 specifics against current changelogs.

## Design rule

If the add-on doesn't use a capability Firefox exposes that Chrome doesn't, question
whether it should be a Firefox-specific project. Lead with the engine's differentiators.

## WebExtensions engine internals

- **Process split:** `ExtensionParent` (privileged, parent process) <-> `ExtensionChild` (extension process / content). `WebExtensionPolicy` carries the extension's permissions and identity.
- **Schema-driven APIs:** API namespaces are defined by JSON schemas in `schemas/*.json`, wired through `ext-toolkit.json` / `ext-browser.json` scopes; APIs load lazily by scope/permission. Implementations are `ext-*.js` modules.
- **IPC:** the conduits layer (`ConduitsParent`/`ConduitsChild`, BroadcastConduit message types) carries messaging between extension contexts and the parent.
- **Principals & sandboxing:** each extension runs in a `Cu.Sandbox(principal, ...)` with an expanded principal for content scripts. The extension's `moz-extension://` origin uses a **per-install random UUID** for anti-fingerprinting.
- **MV3 background:** Firefox uses WebIDL bindings (`ExtensionGlobalsMixin`) to expose the `browser` API to a service-worker-style global, but Firefox's MV3 background defaults to **event pages**, not mandatory service workers.

## MV3 — the Firefox way (key Chrome divergences)

| Aspect | Firefox | Chrome (as of 2026-06-30) |
|---|---|---|
| Blocking `webRequest` | **Retained in MV3** (content-blocker-class features work). | Removed (`webRequestBlocking` gone in Chrome 138; MV2 fully removed by Chrome 151). |
| Background | Event pages (also supports service workers). | Mandatory service worker. |
| `declarativeNetRequest` | Supported, but **not** the only blocking path. | The primary/forced blocking path. |
| `proxy` API | Dynamic `proxy.onRequest` (JS callback per request). | `proxy` via static config; design is incompatible. |

**Implication:** content-blocker-class and advanced-proxy extensions are *better on
Firefox*. Don't port Chrome's `declarativeNetRequest`-only constraints over.

## Firefox-specific capabilities to reach for

- `webRequest` **blocking** (intercept/modify/cancel requests).
- `proxy.onRequest` (dynamic per-request proxy decisions in JS).
- `contextualIdentities` (container tabs).
- `dns` (DNS resolution API).
- `pkcs11` (security device/module integration).
- `browserSettings` (deeper browser configuration surface).
- `geckoProfiler` (drive the Gecko profiler).
- `sidebarAction` (true sidebar UI).
- Tab `hide()`/`show()`, print APIs, `captivePortal`.
- **Native messaging:** length-prefixed (32-bit) JSON over stdin/stdout to a native host declared via an app manifest with `allowed_extensions` (Firefox) vs Chrome's `allowed_origins`.

## What extensions can't do / constraints

- No access outside the declared permission + host-permission set; host permissions are granted per Firefox's timeline (runtime-granted model).
- Cannot obtain a stable cross-site identifier (random `moz-extension://` UUID by design).
- AMO policy: **no obfuscated code**; submissions must be buildable from provided source with open tooling.

## Signing & distribution (design in from day one)

- All add-ons require **signing**. Pipeline: PKCS#7 `SignedData`, signed by Mozilla's **Autograph** service against a private Mozilla CA; Firefox verifies the chain at install.
- Certificate OU tiers: normal / `Mozilla Extensions` / `Mozilla Components` (privileged/system).
- AMO tracks: **listed** (public, reviewed on AMO) vs **unlisted** (self-distributed, still signed). Decide early.
- **Recommended Extensions** program for curated, higher-trust placement.

## Build & test loop

- Develop with **`web-ext`** (`web-ext run`, `web-ext lint`) and load temporarily via `about:debugging` -> This Firefox -> Load Temporary Add-on.
- Validate `manifest.json` against the API surface the engine actually registers (the schemas), not Chrome's docs.
- Test the privileged paths (webRequest blocking, proxy, native messaging) against the real extension process model.

## Add-on red lines (inherited from the skill guardrails)

- No design that leaks a stable identifier.
- No obfuscation / non-buildable submissions.
- Native-messaging hosts must be scoped to `allowed_extensions`; never broaden carelessly.
- Treat any add-on that observes traffic, DNS, or proxies requests as **privacy-sensitive** — document the data flow.

