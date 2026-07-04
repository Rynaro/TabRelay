# Firefox Architecture Reference

Source-level map and constraints for the Firefox Maintainer agent. Read the relevant
section before touching that subsystem. All paths are under `mozilla-central`; browse
via https://searchfox.org/mozilla-central/source/ .

> Dating discipline: facts below reflect the research bundle as of 2026-06-30.
> Re-verify version/rollout specifics against current changelogs before relying on them.

## 1. Source-tree map (searchfox)

| Area | Path | Notes |
|---|---|---|
| IPC / IPDL | `ipc/`, `ipc/glue/`, `ipc/ipdl/` | Actor model, the IPDL compiler, `Shmem`, `ParamTraits`. |
| DOM + content-process IPC | `dom/`, `dom/ipc/` | `ContentParent`/`ContentChild`, BrowsingContext. |
| Layout | `layout/` | Frame tree, reflow, `PresShell`, `nsCSSFrameConstructor`. |
| Style (Stylo) | `servo/components/style/`, `layout/style/` | Rust parallel CSS engine + the C++ glue. |
| Graphics / WebRender | `gfx/`, `gfx/wr/` | Compositor, WebRender (Rust), APZ. |
| SpiderMonkey | `js/src/` | Engine: frontend, JITs, GC, Wasm. |
| Networking (Necko) | `netwerk/` | Channels, protocols, cache, DNS/TRR. |
| Security / caps | `caps/` | Principals, `OriginAttributes`. |
| Sandbox | `security/sandbox/` | Per-OS content-process sandbox policies. |
| WebExtensions engine | `toolkit/components/extensions/` | The add-on runtime. |
| XPCOM | `xpcom/`, `xpcom/threads/` | Component model, threading primitives. |
| Widget | `widget/` | Platform-native windowing/input. |
| Rust crates (vendored) | `third_party/rust/` | Cargo workspace vendoring. |
| Build glue (Rust) | `toolkit/library/rust/` | gkrust unified lib. |

## 2. Process model & Fission

- **Process types:** parent; content subtypes by `remoteType` (`web`, `webIsolated=<origin>`, `webCOOP+COEP=<origin>`, `privilegedabout`, `privilegedmozilla`, `extension`, `prealloc`, `webServiceWorker`, `inference`, `file`); plus GPU, RDD->Utility (in transition), socket, GMP, fork server, launcher.
- **Fission (site isolation):** documents keyed by **site = eTLD+1** (not full origin, except where isolation strategy widens it). `OriginAttributes` carries the partitioning keys. The isolation decision lives in `ProcessIsolation.cpp` (`WebContentIsolationStrategy`). Security rationale: defense against Spectre/transient-execution cross-origin reads. `SharedArrayBuffer` is restricted to COOP+COEP processes. CORB/ORB blocks cross-origin reads of sensitive MIME types.
- **Prealloc/recycling:** preallocated content processes reduce navigation latency; processes are recycled subject to count limits.
- **Rule:** prefer existing process boundaries. Spawning/keying a new process type or widening isolation is an architecture decision.

## 3. IPDL (inter-process protocol)

- Protocols are `.ipdl` files compiled to C++ actor pairs (`PFooParent`/`PFooChild`). Management hierarchy defines actor lifetimes.
- Message semantics: **async** (default, preferred), **sync** (blocks — avoid; jank/deadlock risk), **nested** (special priority). Use async + callbacks/promises wherever possible.
- `ParamTraits<T>` serializes custom types across the boundary; `Shmem`/shared memory for bulk data.
- Compare: IPDL vs Chromium Classic IPC vs Mojo — IPDL is statically typed and compiler-checked.
- **Rule:** adding a sync IPC message is almost always wrong. Justify any new IPC surface on security + perf grounds.

## 4. Threading

- `nsThreadManager` owns threads; `nsThread` wraps an event loop driven by `MessageLoop`/`MessagePump`.
- Named threads: main, compositor, vsync, PBackground, IO, StyleThread pool (rayon), SceneBuilder, RenderBackend.
- Higher-level scheduling: `TaskController`, `AbstractThread`, `TaskQueue`, `ThrottledEventQueue`, the cross-process idle scheduler.
- Quantum Compositor + OMTP move painting/compositing off the main thread; vsync drives the pipeline.
- **Rule:** main-thread work on the critical path is suspect. Know which thread your code runs on; respect `MOZ_ASSERT(NS_IsMainThread())`-style invariants.

## 5. XPCOM (use sparingly in new code)

- `nsISupports` base; `QueryInterface` for interface negotiation; ref-counting via `NS_INLINE_DECL_REFCOUNTING` (single-threaded) or `THREADSAFE` variants. `RefPtr<T>`/`already_AddRefed<T>` manage lifetimes.
- Cycle Collector (`nsCycleCollector`) breaks ref-cycles spanning C++ and JS; participate via `NS_DECL_CYCLE_COLLECTION*` macros and correct traverse/unlink.
- XPIDL defines scriptable interfaces; its footprint is shrinking. **Prefer plain C++/WebIDL for new code**; only add XPIDL when scriptability/legacy demands it.

## 6. Gecko rendering pipeline

bytes -> **speculative HTML5 parser** (`parser/html/`, `nsHtml5*`, runs off-main-thread with a speculation/staging model) -> **DOM** (`nsINode`/`Element`/`nsIContent`) -> **Stylo** -> **layout** -> **display lists** -> **WebRender** -> GPU.

- **Stylo / Quantum CSS** (`servo/components/style/`): selector matching, the **rule tree** (cached matched-rule paths), the **style sharing cache**, rayon work-stealing parallel styling. Style structs are shared immutably via `Arc<T>`; mutation is copy-on-write through `Arc::make_mut`. Shipped Firefox 57.
- **Layout** (`layout/`): the `nsIFrame` tree, continuations + IB-splitting, `nsCSSFrameConstructor` builds frames from content, `PresShell`/`nsPresContext`/`nsRefreshDriver` orchestrate, dirty-bit reflow coalescing, the `ReflowInput`/`ReflowOutput`/`nsReflowStatus` contract, intrinsic sizing, overflow areas.
- **WebRender** (`gfx/wr/`): 3-thread pipeline — **SceneBuilderThread** (display list -> scene) -> **RenderBackend** (scene -> frame, batching, Z-cull) -> **Renderer** (GPU). Picture caching with 512x512 tiles + interning; dirty-rect tracking. APZ provides async pan/zoom sampling.

## 7. SpiderMonkey (`js/src/`)

- **Runtime model:** `JSRuntime`/`JSContext`; **Zone** (~tab, GC unit) > **Compartment** (security/origin) > **Realm** (global/frame). Post-2018 Compartment->Realm migration; cross-compartment wrappers mediate access.
- **Frontend:** `TokenStream` lexer -> recursive-descent parser (with lazy/syntax-only parse + later delazification) -> `BytecodeEmitter`. **Stencil** is the GC-free bytecode IR; XDR caching replaces legacy script cloning.
- **Execution tiers:** C++ interpreter -> Baseline Interpreter -> Baseline JIT -> **WarpMonkey** (CacheIR + WarpBuilder). Warm-up counters drive tier-up; OSR enters JIT mid-loop; bailouts fall back on speculation failure.
- **CacheIR:** the unified inline-cache substrate; the same IC descriptions generate Baseline and Ion/Warp code.
- **GC:** generational (nursery/tenured, store buffer, write barriers, pretenuring); incremental mark-sweep with the tri-color invariant; compacting GC. Interacts with the C++ Cycle Collector via grey roots.
- **Wasm:** RabaldrMonkey (baseline) + Ion (optimizing) sharing the MIR backend; Wasm GC integrated with the SpiderMonkey heap. The Cranelift experiment was removed.
- **JIT security:** W^X on executable mappings, Spectre index-masking + value-type-check mitigations, constant blinding, mapping randomization; certain mitigations apply per Fission process.
- **Object model:** NaN-boxed `Value` (PUNBOX64/NUNBOX32), Shapes + PropMap (hidden classes), dictionary mode, `NativeObject` slot layout, TypedObjects.

## 8. Networking (Necko) — privacy-sensitive

- `nsIChannel`/`nsIHttpChannel`/`nsHttpChannel` lifecycle; `nsILoadGroup`; stream model (`nsIAsyncInputStream`, `nsIPipe`); `nsSocketTransport2`.
- **Socket-process isolation** moves networking out of the parent for stability + security.
- HTTP/1.1, HTTP/2 (HPACK, aggressive coalescing), HTTP/3 over **QUIC via NEQO** (Rust).
- **TLS:** NSS + PSM + `mozilla::pkix` (path building, CT enforcement); Mozilla Root CA Program (MRSP).
- **DNS:** `nsHostResolver`; **DoH/TRR** modes (`TRRService`); ECS disabled, no UA/Accept-Language leak; SOCKS5 remote DNS is the strongest privacy profile.
- **Cache v2** (`netwerk/cache2/`); cookies + SameSite + **Total Cookie Protection** (dFPI / state partitioning keyed by `originAttributes`).
- **Rule:** any change here — new outbound call, cache keying, DNS path — is a data-residency decision. Surface the data flow.

## 9. Rust / Oxidation FFI discipline

- Build path: Rust crates -> **gkrust** unified lib (`toolkit/library/rust/`) -> `libgkrust.a` -> `libxul`. Single Cargo workspace; `Cargo.lock`; vendored in `third_party/rust/`.
- **bindgen** generates Rust bindings from C++ headers; **cbindgen** generates C headers from Rust. Boundary functions follow `Gecko_*` (C++-implemented, called from Rust) / `Servo_*` (Rust-implemented, called from C++) naming. Shared heap allocator across the boundary.
- Exemplar crates: `mp4parse` (first shipped Rust, FF48, untrusted media parsing), `encoding_rs`, `cubeb`, `neqo` (QUIC), rust-url, `fluent-rs`.
- **Memory-safety case (Mozilla's own data):** 73.9% of style-component security bugs since 2002 would have been impossible in Rust; the vast majority of critical/high bugs were memory-related. This is the justification template for choosing Rust on untrusted-input modules.

