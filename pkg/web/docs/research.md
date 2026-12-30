# Blood Web Framework Research — Original Design Note

> [!NOTE]
> **Historical.** This is the design synthesis from December 25, 2026, written at the start of the project. The body below is unchanged, and several of its predictions did not happen. The [README](../README.md) describes the framework as it is.
>
> | This note says | What shipped |
> | --- | --- |
> | Resumable islands with no hydration pass | SSR with in-place hydration: the browser downloads the WASM, runs `init`, builds the view, and adopts the server's nodes by `data-b` and `<!--b:N-->` markers |
> | `web.build`, `web.serve`, and `web.mount` hosts for one `App` | `web_build.Site` for static output and `bw_*` exports for islands and SPAs. No `web.serve`, no `App` type |
> | One kernel covers every mode | Static, build-time SSR, islands, and SPA are proven. Streaming (`stream_chunk`, `Cell` holes) and Live (`LiveSession`) are helpers without a server |
> | `Cell` scopes, live refresh, single-flight mutations | A three-state `Cell<T, E>` (`.Pending`, `.Ready`, `.Failed`) |
> | Derives for routes, forms, RPC, and components | Hand-written `Router`, `form_parse`, `check_csrf`, and `View.scope` |
> | Hot reload that keeps state | No dev server and no hot reload |
> | A 3–5 KB gzip client runtime | `blood-dom.min.js` is about 9.5 KB gzip; optional canvas, WebGL2, audio, and Worker files add more |
> | A BIR→JS backend if WASM exceeds 20–25 KB gzip | The counter is about 29 KB gzip. No JS backend was built |

- **Date:** December 25, 2026
- **Result:** 20/20 tracks completed (694s wall time), all read-only. The raw reports are not in this repository.

## Executive Verdict

Don't build a Rust/Leptos clone, a Next.js/RSC clone, or a 6-mode framework. Blood's two most unusual constraints — **second-class closures** and **compile-time `needs`/`service`/`layer`/`caps`** — turn the hardest problems in modern web frameworks into non-problems:

1. **Second-class closures = free resumability, LiveView, HMR, and model checking.** Because neither `State` nor `Msg` can hide a closure, every event handler is already defunctionalized, serializable data. You get Qwik/Marko-style resumability (no hydration re-render, no `$()`, no closure-graph serializer), Lustre/LiveView-style server components, time-travel debugging, HMR state survival, and `pkg/verify` model checking from **one** mechanism.
2. **`needs` + `provide` + `caps` = the server/client boundary (no `"use client"` / `"use server"`).** Code declares `needs { Todos }`. The server `provide`s `TodosLive` (in-process, zero HTTP); the browser `provide`s `Todos.Client` (derived from `@derive(http.Api)`); tests `provide` `TodosLive` + `sql.sqlite.Memory` + `http.Call.Loopback` + `Tasks.Deterministic`. `caps: []` makes leaking server authority into a client build a compile error. And because `draw` is pure (`needs {}`), `Clock`/`Random` hydration mismatches are rejected by `blood check`.
3. **One tiny (~3–5 KB gzip) JS DOM-patch microkernel, one binary opcode stream (`web.Op`), four producers.** Borrow Dioxus/Sledgehammer's batched byte-opcode encoding and `pkg/ui/web`'s zero-import WASM ABI (`blood_alloc`/`blood_free`, `Wakeup`, `__blood_last_trap_ptr`, `moveBefore` with IME/focus fallback). The exact same `blood-dom.js` executes patches from local WASM linear memory (SPA/islands), a Web Worker, the server over SSE/WS (Live mode), or a future compiled-JS island — and doubles as a deterministic native test oracle (zero browser, zero sockets).

The result is **`pkg/web`** (a semantic-DOM sibling of `pkg/ui`, not built on `pkg/ui/web`'s canvas): **one 4-noun kernel, three library-call hosts, and a 3-tier zero-waste client ladder.**

---

## The Minimal Orthogonal Kernel (No Mode Matrix)

Instead of 8 rendering-mode flags (`output: hybrid`, `experimental.ppr`, `"use client"`, `Auto`, etc.), `pkg/web` has **four nouns**:

1. **`View<Msg>`** — Pure (`needs {}`), ordinary-function scoped trailing-closure HTML builder matching `docs/blood-style.md` and `pkg/ui` (no JSX/RSX second grammar). Uses `View.scope` / `Cmds.scope` for `ChildMsg -> ParentMsg` composition (plus `@derive(web.Component)` to erase wrapper boilerplate), explicit `rev` stamps for memoization (like `col_rev`), and sealed `SafeHtml` / `SafeUrl` leaves. Event slots hold `Msg` values, never closures.
2. **`State` + `Msg` + `on`** — TEA-style data-only state and reducer:
   - `fn draw(s: State, mut v: web.View<Msg>)` (pure, deterministic)
   - `fn on(mut s: State, move m: Msg, mut cmds: web.Cmds<Msg>)` (async via `Cmds`, matching single-threaded `wasm32`)
   - Whether `on` runs in the browser or on the server is a host/owner choice, not a different component API.
3. **`Cell<T>`** — The single unit of async data, explicit caching, streaming holes, and live updates, with three scopes:
   - `.Build` — resolved at build time (static content / PPR shell).
   - `.Load` — resolved on route load (per request on server, per navigation in SPA; explicit key, no hidden cache).
   - `.Live` — server-owned and kept fresh over SSE (later WS), first frame always current state; `.Pending | .Ready(T) | .Failed(E)`.
   - Unresolved cells automatically become streaming holes patched in later (portable `<template>` + inline swap, or native Chrome 150+ `<template for>` when supported).
4. **`Route` / `App`** — Enum-based `@derive(web.Route)` (matcher + exhaustive reverse `SafeUrl` builders, shared by SSR and SPA) + `service` contracts via `@derive(http.Api)` (reusing `pkg/http`'s trie router, forms, cookies, and `Outcome`).

And **three library-call hosts** (plus headless test host):
- `web.build(app, layers)` → **SSG** (static HTML + assets; rejects `.Live`/browser-only services at compile time).
- `web.serve(app, layers)` → **SSR + streaming + resumable islands + Live** (over `pkg/http`).
- `web.mount(app, layers)` → **Pure SPA** (same `App` compiled for the browser, mounted on `index.html`, wired with `*.Client` layers).

### How every mode emerges without separate engines

| Outcome | What produces it | Client bytes |
| --- | --- | --- |
| Static / SSG | `web.build`, `.Build` cells, no event slots | **0 KB** |
| Zero-JS SSR + forms | `web.serve`, `.Load` cells, native HTML/CSS + `<form method="post">` | **0 KB** |
| Streaming SSR / PPR | `web.serve`, `.Build` shell + pending `.Load` cells flushed out-of-order | **0 KB** (or <1 KB swap) |
| Live / server-driven | `web.serve`, server owns `State`, runs `on`, pushes `web.Op` (or HTML) over SSE + POST | **~3–5 KB** `blood-dom.js` |
| Resumable islands | `web.serve`, subtree has client-owned `State` + `Msg` tags; inline <1 KB JSAction-style queue-and-replay; loads client module on interaction/viewport/idle | **~3–5 KB** + island module |
| Pure SPA | `web.mount`, all routes + `on` run in browser with `*.Client` RPC layers | **~3–5 KB** + app module |

**Rule:** *One state, one owner.* Server owns `.Live` state; browser owns local island/SPA state. No mirrored state and no Blazor-Auto mid-session runtime switching in v1.

---

## The Zero-Waste Client Ladder & The One Big Debate

### Three tiers
- **Tier 0 (0 KB):** Native 2026 HTML/CSS — `<dialog>`, Popover API, Invoker Commands (`command`/`commandfor`, Baseline Dec 2025), `<details name>`, `:has()`, `light-dark()`, native forms, and cross-document View Transitions (now in Chrome, Safari, and Firefox 162).
- **Tier 1 (~3–5 KB gzip, `blood-dom.js`):** Fixed, dependency-free, checked-in JS microkernel: root event delegation + early-click queue/replay, streaming SSR swaps, typed zero-RTT `ClientOp`s (LiveView `JS`-style toggle/show/hide/focus/transition), and the `web.Op` binary DOM-patch interpreter (u32 node slab, `<template>.content.cloneNode(true)`, single `TextDecoder` call per batch, `moveBefore` with focus/IME fallback).
- **Tier 2 (Full Blood client code):** Runs `draw`/`on` locally and emits `web.Op` batches into the same Tier 1 microkernel.

### The one genuine disagreement across the 20 tracks: WASM-only vs BIR→JS for Tier 2
- **2026 size anchors (Track 04, 09, 17):**
  - Qwik 1.20 counter: **1.96 KiB initial / 22.32 KiB first interaction**
  - Datastar 1.0.5: **12.52 KiB br** | HTMX 4.0.2: **~11.76 KiB br** | Lustre server-component client: **~10 KB min**
  - SolidStart 1.2 counter: **16.75 KiB** | SvelteKit 2.57: **27.71 KiB** | React 19 Vite SPA: **57.99 KiB**
  - Leptos 0.7 counter: **79.02 KiB gzip** (islands app ~84.1 KiB gzip + 31 KiB JS glue)
  - Next.js 16 counter: **142.43 KiB** | Blazor WASM: **~2.25–2.5 MB br**
  - Blood freestanding `wasm32` (6 full workloads: CSV, regex, JSON, BLAKE3, SHA-256, zero imports): **52,093 B gzip** (`--opt z` + `wasm-opt -Oz`, 25–27% smaller than Rust). **A minimal Blood UI counter has never been measured.**
- **Case for BIR→JS default + WASM opt-in (Track 17, partially 01/09):** Hits <5 KB for tiny local-state islands and works under CSPs that forbid `wasm-unsafe-eval`, while keeping WASM for `bsqlite`, SIMD, 64-bit/byte-heavy code, and `ui_surface`.
- **Case for WASM-only in v1 (Tracks 01, 07, 19, 20):** BIR has **125 ops** (including 23 `Gap` ops). A JS backend is a 4th compiler backend with real semantic-drift risk (`u64`/`i64` → `BigInt`, UTF-8 `str` byte semantics, overflow traps, deterministic `defer`/drops). Meanwhile, Tier 0 + Tier 1 already give 0–5 KB for content, marketing, and server-driven pages.
- **Unanimously rejected:** A general BIR-in-JS VM (QuickJS/Lua/BIR-interp class: bigger, 5–25× slower, and still a separate semantics implementation), WasmGC (no benefit for a no-GC language; WasmGC+JS-string scans were ~7× slower than linear memory), and Memory64 by default (10% to >2× slowdown in SpiderMonkey).
- **Resolution:** Ship v1 on **Tier 0 + Tier 1 + freestanding linear-memory `wasm32`**, and run **Spike #1** immediately to measure a minimal Blood WASM counter and Todo island. Because both targets sit behind the exact same `web.Op` ABI, a strict client-safe **BIR→JS** subset backend (auto-escalating unsupported ops to WASM) can be added later with **zero changes to user code** if WASM's floor is too high (e.g. >20–25 KB gzip for a tiny island).

---

## Supporting Surface Decisions

- **Wire codecs (critical catch from Track 02):** `bind.Pack` is strictly positional with no schema envelope or digest. Use it **only** for same-build frames tagged with a build/ABI hash (hydration/resume blobs, `web.Op`, Live frames, HMR state — mismatch returns 409/clean reload, Inertia-style). Use `@derive(std.Json)` (rename/alias/default, zero-copy `Doc`) or `pkg/cbor` for cross-deploy public HTTP/RPC and persisted payloads.
- **Security (critical catch from Tracks 12 & 16):**
  - Never build an RSC Flight-style dynamic-reference deserializer (source of CVE-2025-55182 "React2Shell", CVSS 10.0). Decode only closed, typed, size-bounded `Msg`/DTO schemas.
  - `needs {}` proves no ambient authority, **not** confidentiality. Add a non-serializable `Secret<T>` and require explicit wire DTOs.
  - Today `@derive(http.Api)`'s `public: true` is OpenAPI metadata only. Make derived web RPC/actions **default-deny** (require `needs { Auth<...> }` unless explicitly `@public`) and enforce `Origin` / `Sec-Fetch-Site` CSRF checks on all remote mutations.
  - Never expose raw unescaped JSON inside `<script>` (escape `<` → `\u003C`, U+2028/2029; no `eval`/`new Function`).
- **Single-flight mutations & forms:** `@derive(web.Form)` parses, validates (shared refined `where` types), and renders a standard `<form method="post">` that works with JS disabled and upgrades to a single-flight POST returning `{ result, refreshed_cells, redirect? }` in 1 RTT. Server is the authority on invalidations (never trust an unbounded client-supplied refresh list).
- **Styling:** CSS-first, zero Node. Native `@layer` + CSS nesting, `pkg/ui/tokens` compiled to CSS custom properties, optional standalone Tailwind v4 CLI. No runtime CSS-in-JS and no leaking `pkg/ui`'s frame-scoped `StyleId`.
- **JS / npm interop:** **Web Components / Custom Elements** (`extern web.element` typed attrs/props/events/methods) + emitted import maps. One clean escape hatch for Stripe, CodeMirror, Mapbox, Chart.js — avoiding Elm's walled garden and Rust's `wasm-bindgen` bloat.
- **GPU UI bridge:** Keep `pkg/web` separate from `pkg/ui`, with an explicit `v.ui_surface(...)` portal to embed `pkg/ui/web` canvases when needed.
- **HMR & dev loop (zero Node/Vite):** Combine `pkg/watch` (pure Blood), ~0.2s incremental `blood check`, `ServerHandle.reload()` + `--export-rt`/`--emit dylib` on the server, and Blood's existing `--state-type` sidecar (`blood.hot_state_abi.v3`) for both server and WASM reloads (matching hash → preserve `State` via `bind.Pack`; mismatch → clean reset).
- **Local-first (opt-in `pkg/web/sync`, not v1 core):** Zero-style dual-run mutators fit Blood naturally (`needs { sql.Db }` wired to `pkg/pg` on server and Worker-hosted `pkg/bsqlite` on client), paired with a hydration cursor so SSR snapshots upgrade to live sync without flicker.

---

## Verified Blood Repo Gaps (From Tracks 01, 02, 03, 05, 14, 19)

| Area | Current reality in `anomalyco/blood` | Impact |
| --- | --- | --- |
| `wasm32` concurrency | Single-threaded (`Tasks.width() == 1`, inline pools), no exceptions, no stackless continuations (`cont_fn_eligible` is 64-bit only) | Browser async must be event-driven `Cmds<Msg>` (fits TEA). JSPI is Baseline 2026 for later if needed. |
| `wasm32` modules | Each module is self-contained (own memory, allocator, 1 MiB stack); `--import-memory` is allowlisted but untested | Start with one app/route WASM module with multiple island exports; spike shared `core.wasm` + side modules later. |
| `fn` pointers & `@cfg` | `fn` pointers cannot carry `needs`/`fails`/generics; no `dyn Trait`; `@target` is FFI/export-only (no item-level `@cfg`) | Use generated enum dispatch + separate server/client entry packages sharing a pure package. Top small language unlock: `fn(A) -> B needs { S } fails { E }`. |
| `@deriver` / comptime | Reads type/service/fn declarations only (not arbitrary fn bodies); emits Blood AST only (no sidecar JS/CSS files) | v1 uses runtime-interned templates + `rev` memoization; Marko-style static template hoisting is a later compiler pass. |
| `pkg/http` | Strong H1/H2, `SafeHtml`/`HtmlBuf` (285 LOC), `SseWriter.patch_elements` (Datastar), `Outcome.{Reply,Pull,Sse,Pipe,Upgrade,Abort}`, `ServerHandle.reload()` | Gaps: `HtmlBuf.attr` rejects `:` in `data-*`; no server `WsSession` (raw `DetachedConn` only); H1 `Pull` uses `Connection: close`; `TestServer` stops on `Pull` `Wait`; `SseHub` drops on overflow (needs seq/resync). |
| `pkg/brotli` | **Decoder-only** | Need encoder (or gzip fallback) for precompressed static assets and streaming SSE compression. |
| `pkg/ui` `View.scope` | Currently disables inner `col_rev` caches inside `View.scope` | Fix/unify scope + memo semantics in `pkg/web`. |
| `pkg/bsqlite` on WASM | 62.8k LOC pure Blood; freestanding `wasm32` is snapshot-only (`open_image`/`export_image`, no file/WAL) and a SQL subset | Fine for optional Worker-hosted `pkg/web/sync` later; keep out of v1 core. |
| Current dogfooding | `site/` (blood-lang.org) is React 19.2.7 + Bun `renderToStaticMarkup` + `createRoot`; `blood-bucket-web` is 64 KB gzip Blood WASM + hand-written JS/HTML | Zero production pages rendered by Blood yet. `site/` is the ideal first migration target. |

---

## Explicit v1 Cuts (Non-Goals)

- No `"use client"` / `"use server"` / `$()` / JSX / RSX / template-file language / filesystem routing.
- No rendering-mode config matrix or runtime Blazor-style `Auto` switching.
- No RSC Flight-style dynamic deserialization or implicit fetch/route caching.
- No user-facing signals, stored closures, or Compose-style hidden positional slot tables.
- No `wasm-bindgen`, WasmGC, Memory64 default, DOM Parts (removed from Chromium), or Node/npm/Vite dependency.
- No BIR-in-JS VM; defer BIR→JS backend and multi-module WASM splitting until Spike #1 settles the size floor.
- No local-first sync/CRDT engine in core (keep `pkg/web/sync` separate).
- No server WebSocket requirement in v1 (start Live mode on SSE + POST; add `WsSession` over `Outcome.Upgrade` when needed).

---

## Recommended Spikes (In Order, With Proof-of-Done)

1. **Minimal WASM island size & `blood-dom.js` spike:** Build a counter + Todo list using `web.View<Msg>` → `web.Op` → zero-import `wasm32` (`--opt z` + `wasm-opt -Oz`) + `blood-dom.js`. *Proves:* exact gzip/brotli floor of a Blood WASM island and the JS shim (decides whether BIR→JS is needed).
2. **One-app, four-boot parity test (no browser):** Same Todo `App` (with `needs { Todos }`) executed as `web.build` (SSG HTML), `web.serve` (SSR + no-JS form POST + SSE `web.Op` Live), and `web.mount` (WASM SPA with `Todos.Client` over `http.Call.Loopback`), plus a native `web.Op` DOM oracle asserting exact HTML, exact patch counts, and `@budget(max_heap_allocs: 0)` on warm updates. *Proves:* zero `if client`/`if server` branches and zero mode divergence.
3. **Streaming `Outcome.Pull` + `Cell` + ABI-gated resume:** Out-of-order `.Load` cell streaming over H1/H2 (plus `TestServer` support), `bind.Pack` resume payload stamped with `blood.hot_state_abi.v3`, and early-click replay. *Proves:* streaming, resumability, and HMR state transfer share one contract.
4. **Dogfood on `site/` (blood-lang.org):** Replace React 19 + Bun prerender with `pkg/web` (0 KB on static docs pages, interactive islands only where needed, `ui_surface`/WASM demos preserved). *Kill criterion (Track 20):* if bundle size, latency, or authoring ergonomics lose to SvelteKit/TanStack or `pkg/http` + Datastar on the same app, stop and keep Blood as a backend + typed TS client generator instead.

---

## All 20 Track Reports

1. 01 — Blood Compiler, BIR, WASM, Comptime & Hot-Reload
2. 02 — Blood Language Semantics & Constraints
3. 03 — Existing HTTP, HTML, UI & Web Dogfooding
4. 04 — Rust WASM + SSR (Leptos, Dioxus, etc.)
5. 05 — Hypermedia (Datastar, HTMX, Hotwire, templ, Zig)
6. 06 — FP / TEA (Lustre, Bonsai, Eliom, Laminar, Lamdera, Roc)
7. 07 — Stateful Server UI (LiveView, Blazor Auto, Livewire, Inertia, Hologram)
8. 08 — Tierless & Effect-Typed Languages
9. 09 — WASM vs WasmGC vs Compile-to-JS (Late 2026)
10. 10 — Resumability (Marko 6, Qwik v1/v2, JSAction)
11. 11 — Solid 2.0, Svelte 5/Kit 3, Vue Vapor, TanStack Start, Ripple
12. 12 — RSC/PPR, Remix 3, Astro, Fresh, Waku, Vike
13. 13 — Streaming SSR, Serialization & Single-Flight Mechanics
14. 14 — Local-First, Sync Engines & `pkg/bsqlite`
15. 15 — UI/Reactivity Model Without First-Class Closures
16. 16 — Effects & Capabilities as the Universal Boundary
17. 17 — Zero-Waste Client Execution Spectrum (JS/WASM/VM/Tiered)
18. 18 — Authoring DSL, Routing, CSS, Forms & JS Interop
19. 19 — DOM Bridge, 2026 Browser Platform, HMR & Deployment
20. 20 — Devil's Advocate, Graveyard Audit & Minimal Kernel
