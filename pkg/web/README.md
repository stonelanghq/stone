# blood-web

> [!WARNING]
> This is experimental and very early — do not rely on it. It may change entirely or be removed without notice.

A web framework for [Blood](https://github.com/anomalyco/blood) (`v4`, Blood `0.0.26`). Write pages, servers, and islands in one language; each page ships only the runtime it uses, from **0 B of JS and WASM** up to a full-stack app with state-preserving hot reload.

- **No user-written JS or TS.** Apps are Blood only. The framework ships its own dependency-free JS in `js/`: a tiny Tier 1 tap runtime, a single-request Tier 2 boot+core bundle with lazy motion/net chunks, and optional Canvas 2D, WebGL2, Web Audio, and Worker adapters.
- **Zero-import WASM.** Islands are freestanding `wasm32-unknown-unknown` modules exporting `bw_call` with no host imports, no `wasm-bindgen`, and no Node, npm, or Vite in the build.
- **Server HTML stays put.** Islands hydrate in place: the browser streams and compiles the WASM (`WebAssembly.compileStreaming`), runs `init`, builds the view, and adopts the server's DOM nodes by position and tag with **zero `<!--b:N-->` comment markers**. (Hydration is not resumability.)

## What works today

| Feature | How |
| --- | --- |
| Static sites | `web_build.Site`: hashed assets, Tier 0/1/2 script tags, sitemap, `robots.txt`, `_headers`, `build-manifest.json` |
| Direct-to-bytes SSR + HTTP | `web.page_bytes` / `web.page` (`SsrSink`), `web.http` (gzip SSR, precompressed `.br`/`.gz` static serving, SSE, CSRF) |
| Zero-marker hydration | `View.island` renders with the island's own `draw`; the client adopts server DOM nodes in place |
| Automatic tiers | Tier 0: **0 B JS, 0 B WASM**. Tier 1 (tabs, copy, toggle, theme): `blood-tap.min.js`, **0 B WASM**. Tier 2: `blood-boot.min.js` + lazy `motion`/`net` chunks + WASM |
| Fast reconciler | 56 B flat-arena `Tree`, boxed live state (`std.hot`), `BWOP` v4 single-decode UTF-16 string arena, prefix/suffix scan, `O(M log M)` LIS, automatic template cloning, and opt-in `View.memo` |
| VDOM-free escape hatch | `pkg/web/slots` (`web.slots`): `TplBuilder`, `SlotTpl`, `SlotList`, `SlotBranch`, and `web.slots.serve` (zero dependency on `View`/`Reconciler`) |
| Events | Delegated at the island root: `View.on` with `CLICK`, pointer, key, input, focus, `CONTEXT_MENU`, `WHEEL`, `SCROLL`, `PASTE`, drag and drop, and touch; `View.on_dom` for any other event by name, such as a custom element's `CustomEvent` |
| Page JS and npm widgets | Named ports: `Cmds.port` hands bytes and an element to `window.__bw_ports[name]`, and `View.on_port` turns what it sends back into messages; `examples/chart` draws with uPlot |
| Motion, net, and SSE | Dirty-spring motion (`View.spring`, `View.follow`, `View.show`, `View.presence`, `Num`), `v.load` / `v.on_fetch` / `c.fetch`, `v.on_route`, `web.net.events` |
| Dev server + HMR | `pkg/web/dev` + `js/blood-dev.js`: state-preserving WASM, CSS, and server hot reload |
| Graphics, audio, and edge | `Canvas2d`, `GpuBuf`, `AudioBuf` (`Cmds.{canvas2d,gpu,audio}`), and Cloudflare Worker adapter (`WorkerReq` / `WorkerAction`) |

## Measured sizes

Measured Dec 29, 2026 (`bun scripts/sizes.mjs`, Blood `0.0.26`, `--opt z --lto full`):

### JS runtime

| File | Loaded when | Raw | Gzip (-9) | Brotli (-11) |
| --- | --- | ---: | ---: | ---: |
| `blood-tap.min.js` | Tier 1 (declarative actions, 0 WASM) | 1,420 B | 624 B | **493 B** |
| `blood-boot.min.js` | Tier 2 (single-request boot + core) | 20,595 B | 7,920 B | **7,083 B** |
| `blood-motion.min.js` | Lazy, when an island uses motion | 2,279 B | 1,018 B | **910 B** |
| `blood-net.min.js` | Lazy, when an island uses fetch/SSE/routes | 4,491 B | 1,961 B | **1,737 B** |
| `blood-canvas2d.min.js` | Optional Canvas 2D | 5,564 B | 1,989 B | **1,786 B** |
| `blood-gpu.min.js` | Optional WebGL2 | 8,831 B | 2,890 B | **2,589 B** |
| `blood-audio.min.js` | Optional Web Audio | 11,966 B | 4,342 B | **3,966 B** |
| `blood-worklet.min.js` | Optional `AudioWorklet` | 4,685 B | 1,492 B | **1,327 B** |
| `blood-worker.min.js` | Cloudflare Worker (never sent to browsers) | 15,957 B | 5,717 B | **5,172 B** |

### WASM islands

| Module | Raw | Gzip (-9) | Brotli (-11) | `wasm-opt -Oz` Brotli (-11) |
| --- | ---: | ---: | ---: | ---: |
| `counter.wasm` (`web.abi.serve_lite`) | 87,069 B | 36,659 B | **31,593 B** | **30,551 B** |
| `todo-mini.wasm` (`web.abi.serve_lite`, keyed list + forms) | 116,882 B | 48,634 B | **41,390 B** | **37,880 B** |
| `crud.wasm` (`web.abi.serve`, routes, auth, forms, 1k rows) | 211,237 B | 84,414 B | **70,555 B** | **68,533 B** |
| `todo.release.wasm` (full-stack To-Do showcase) | 274,069 B | 110,137 B | **90,916 B** | **86,655 B** |

`web.abi.serve_lite` is for single-`Part` production islands that do not need HMR snapshot/restore, springs, or `net`/SSE/timer/route/shortcut effects. In its reducers only `Cmds.focus` and `Cmds.skip_draw` take effect; other `Cmds.*` calls and `Part.on_mount` are ignored, so use `web.abi.serve` for those. For tiny standalone islands (~16 KiB Brotli) or large flat keyed lists, use `pkg/web/slots` (`web.slots.serve`).

`examples/landing` shows all three tiers on one site:

| Route | Tier | JS | WASM |
| --- | --- | --- | --- |
| `/privacy`, `/404.html` | 0 | **0 B** (no `<script>` tag) | **0 B** |
| `/` | 1 | `blood-tap` (493 B br) | **0 B** |
| `/demo` | 2 | `blood-tap` + `blood-boot` | 2 lazy islands (`counter`, `todo-mini`) |

## Layout

- `pkg/web/` (`caps: []`, no `unsafe`, native and `wasm32`) — `Part`, `View`, `Cmds`, `Wire`, `Store`, `Tree`, `Reconciler`, `View.memo`, `SsrSink`, `OpBuf` (`BWOP` v4), `U64Map`, `abi` (`serve` / `serve_lite`), `safe`, `canvas2d`, `gpu`, `audio`, `worker`
- `pkg/web/slots/` (`caps: []`, no `unsafe`) — standalone VDOM-free `TplBuilder`, `SlotTpl`, `SlotList`, `SlotBranch`, `web.slots.serve`
- `pkg/web/http/` — HTTP server helpers (SSR bytes/gzip, precompressed `.br`/`.gz` static files, SSE, CSRF)
- `pkg/web/dev/` — dev supervisor with WASM, CSS, and server hot reload
- `pkg/web_build/` — static site builder (`Site`) and `rewrite_css_urls`
- `js/` — dependency-free runtime, minified bundles, `test-v4.mjs`, `test-worker.mjs`, `test.mjs`, and `serve.mjs` (legacy v1 `blood-dom.js` remains on disk alongside `examples/blood-lang`)
- `examples/`
  - `counter/`, `todo/` (package `todo_mini`), `crud/` — standalone islands and SPA examples
  - `landing/` — multi-page static site using Tiers 0, 1, and 2
  - `fullstack-todo/` — full-stack To-Do showcase (`todo`, `todo.ui`, `todo.wasm`, `todo.server`, `todo.dev`) with SQLite, SSE, springs, and HMR
  - `blood-lang/` — legacy v1 site snapshot (35K LOC), intentionally excluded from `workspace.blood` pending archival or removal; the live site lives in `anomalyco/blood/site/`

More: [landing-page migration guide](docs/migrating-a-landing-page.md) and the historical [original design note](docs/research.md).

## Use it from another repository

Add `pkg/web` as a Git dependency. You don't need to vendor this repository or add a `workspace.blood` (a `.Path` dependency only reaches members of your own workspace). In your package's folder, run this with a full commit SHA from `dev`:

```sh
blood pkg add github:anomalyco/blood-web@<sha> --path pkg/web
```

This writes `package.lock` and adds the dependency to `package.blood`. An island that exports `bw_call` also declares it in `ffi`:

```blood
Package {
    name: "app"
    caps: []
    ffi: Ffi { symbols: ["bw_call"] }
    deps: [
        Dep { name: "web", source: .Git { url: "https://github.com/anomalyco/blood-web.git", rev: "<sha>", path: "pkg/web" } }
    ]
}
```

- **Build:** use the Blood version this commit pins in `workspace.blood`, and the same `blood build ... --target wasm32-unknown-unknown` flags as [below](#build--test). `examples/counter` is a small package to start from.
- **Update:** to move to another commit, change `rev` and run `blood pkg lock`. To follow `dev` instead, run `blood pkg add https://github.com/anomalyco/blood-web.git --branch dev --path pkg/web`; `package.lock` still pins one commit until you run `blood pkg update web`.
- **Slots:** for `web.slots`, use `--path pkg/web/slots --name web.slots`.
- **JS runtime:** the dependency doesn't include `js/`. Copy the `js/*.min.js` files you need from the same commit, and keep `blood-motion.min.js` and `blood-net.min.js` next to `blood-boot.min.js`, which loads them by relative URL.

## Build & test

```sh
blood check --all-errors
blood lint
blood test --engine native

# WASM islands
mkdir -p target
blood build counter.bw_call -o target/counter.wasm --emit cdylib --target wasm32-unknown-unknown --opt z --lto full
blood build todo_mini.bw_call -o target/todo-mini.wasm --emit cdylib --target wasm32-unknown-unknown --opt z --lto full
blood build crud.bw_call -o target/crud.wasm --emit cdylib --target wasm32-unknown-unknown --opt z --lto full
blood build todo.wasm.bw_call -o target/todo.release.wasm --emit cdylib --target wasm32-unknown-unknown --opt z --lto full

# Example landing site -> target/landing-dist/
blood build landing.main -o target/landing-build
./target/landing-build

# Rebuild minified JS, run headless JS + WASM checks, size report, and preview
bun scripts/build-js.mjs
bun js/test-v4.mjs && bun js/test-worker.mjs && bun js/test.mjs
bun scripts/sizes.mjs --wasm-opt
bun js/serve.mjs target/landing-dist 4173
```

### Windows x64

Requires LLVM 16+ (`clang.exe`, `lld-link.exe`, and `wasm-ld.exe`), MSVC C++ Build Tools with the Windows SDK, and [Bun](https://bun.sh) for the JS test suites and `js/serve.mjs` (pass `-SkipJs` to skip the JS step). `scripts/build-windows.ps1` works in Windows PowerShell 5.1 and PowerShell 7, downloads and SHA-256-verifies the official Blood `0.0.26` Windows x64 archive (unless `-BloodBin` or `BLOOD_BIN` is set), and keeps `BLOOD_CACHE_DIR` and `--db` outside the checkout:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-windows.ps1
```

Pass `-LlvmBin <dir>` if LLVM is not in `C:\Program Files\LLVM\bin` or on `PATH`, or `-BloodZip <path>` to reuse a pre-downloaded `blood-0.0.26-windows-x86_64.zip` (still SHA-256-verified).
