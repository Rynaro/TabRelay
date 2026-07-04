# Firefox Contribution Workflow Reference

The production-accurate mozilla-central contribution flow. Verified against the
Firefox Contributors' Quick Reference (firefox-source-docs, 2026-06-30):
https://firefox-source-docs.mozilla.org/contributing/contribution_quickref.html

`mozilla-central` is **git-first** (the hg->git migration completed 2024-2025).
Commands below are git. Always honor the **human gate** (see end) before any
irreversible step.

## Required tools

| Tool | Role |
|---|---|
| `mach` | Build, run, lint, test, try, install moz-phab. |
| `moz-phab` | Submit/update patches to Phabricator. Install: `./mach install-moz-phab`. |
| `git` | VCS for mozilla-central. |
| Phabricator | Code review + patch submission. https://phabricator.services.mozilla.com/ |
| Bugzilla | Bug tracking. 2FA **required** to register Phabricator. https://bugzilla.mozilla.org/ |
| `sccache` | Optional build cache: `ac_add_options --with-ccache=sccache` in `.mozconfig`. |

## Build & run

```bash
cd firefox
./mach build
./mach run
```

## Lint

```bash
./mach lint path/you/changed         # report
./mach lint path/you/changed --fix   # autofix
```

Per-language formatters are wired through `./mach lint`: **clang-format** (C++),
**rustfmt** (Rust), **eslint** + **prettier** (JS/JSX). Run lint before submitting.

## Test

```bash
./mach test dom/serviceworkers       # run tests for a path
./mach gtest 'QuotaManager.*'        # C++ gtests by filter
```

**Suite taxonomy** (choose the right one; always add/update tests for your change):

| Suite | Use for |
|---|---|
| **mochitest** (plain / browser-chrome) | DOM + browser-integration tests running in a real browser. |
| **xpcshell** | JS unit tests with no UI/DOM. |
| **gtest** | C++ unit tests. |
| **web-platform-tests (wpt)** | Cross-browser standards conformance; upstreamed to/from the WPT project. |
| **reftest / crashtest** | Rendering correctness (compare reference renderings) / crash regression. |

An untested patch is incomplete. Add a regression test that fails before and passes after.

## Commit message format (mandatory)

```
Bug xxxx - Short description of your change. r?reviewer
```

- Must include the **bug number** and at least one **reviewer** (or reviewer group), e.g. `r?layout-reviewers`.
- Inspect before committing: `git status`, `git diff`, `git show`.

## Submit for review

```bash
./mach install-moz-phab     # once
moz-phab                    # submit currently applied patches
moz-phab submit <first>::<last>   # submit a revision range
```

`moz-phab` publishes to Phabricator and notifies the reviewer.

## Update an existing patch

```bash
git commit --amend          # amend after edits  (NEVER add -m, see warning)
git rebase -i               # squash/reorder
moz-phab                     # resubmit
moz-phab patch D<id>         # re-apply a Phabricator revision locally
```

**WARNING:** never use `git commit --amend -m` — it strips the
`Differential Revision: <url>` line and can spawn a new revision on resubmit.

## Try server

```bash
./mach try auto      # auto-select affected tasks
./mach try fuzzy     # manual fuzzy task selection
./mach try again     # rerun the same tasks
```

Confirm a green try run before requesting final sign-off.

## Review, landing, ownership

- **Module ownership is binding.** Identify the module owner/peers; route the review to them. Do not self-approve or self-land.
- Address reviewer + **code-review-bot** feedback; update and resubmit via `moz-phab`.
- Once accepted, the reviewer (or an authorized human) lands the patch; **autoland** closes the review and the bug automatically.
- If a patch stalls on autoland for days, ping the reviewer or the tree sheriffs.

## Coding style (summary)

- **C++:** clang-format-enforced; `RefPtr`/`already_AddRefed` for ref-counted objects; cycle-collection macros where C++<->JS cycles are possible; prefer WebIDL over new XPIDL; respect thread-affinity assertions.
- **Rust:** rustfmt-enforced; keep `unsafe` minimal and justified; honor the `Gecko_*`/`Servo_*` FFI naming at boundaries; vendor crates into `third_party/rust/` and update `Cargo.lock`.
- **JavaScript:** eslint + prettier; modern module style (`.sys.mjs` for system modules); avoid blocking the main thread.

## The human gate (hard rule)

The agent **prepares and presents** but does **not autonomously execute** any
irreversible step. Require explicit operator approval before:

- `moz-phab` / `moz-phab submit` (publishing for review),
- `./mach try ...` (consuming CI capacity),
- landing / autoland.

Drafts (diff, commit message, test plan, try selection) are shown to the operator first.

