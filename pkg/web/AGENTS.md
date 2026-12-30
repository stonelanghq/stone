# blood-web

Web framework for Blood (`v4`, Blood `0.0.26`). The active workspace (`workspace.blood`) contains `pkg/web`, `pkg/web/slots`, `pkg/web/http`, `pkg/web/dev`, `pkg/web_build`, the four small examples (`examples/counter`, `examples/todo` as package `todo_mini`, `examples/crud`, `examples/landing`), and the full-stack To-Do showcase (`examples/fullstack-todo`: `todo`, `todo.ui`, `todo.wasm`, `todo.server`, `todo.dev`). The legacy `examples/blood-lang` snapshot remains on disk outside `workspace.blood` (the live site lives in `anomalyco/blood/site/`). `docs/research.md` is the original historical design note, not a description of the code.

## Invariants

- **Pure core:** `pkg/web` and `pkg/web/slots` are `caps: []`, zero `unsafe`, zero FFI, and compile to both native and freestanding `wasm32-unknown-unknown`. Keep `InstanceTable`, `Store`, `Tree`, `Reconciler`, `MemoStore`, and `SlotHost` free of bare `fn` pointers so they stay `std.Storable` for `std.hot`. Do not put `Storable` bounds on `M` in `View.*`, `Cmds.*`, or `Part.*` (only on `Bundle.add` / `serve_lite`).
- **Small core:** `Part<S, M, P>`, `View<M>`, `Cmds<M>`, `@derive(web.Wire)`, `Store`, `View.memo`, and `web.abi.serve` / `web.abi.serve_lite` (`bw_call`). Opt-in VDOM-free `web.slots` (`TplBuilder`, `SlotTpl`, `SlotList`, `web.slots.serve`) has zero dependency on `View`/`Reconciler`. Opt-in `Canvas2d`, `GpuBuf`, `AudioBuf`, and `WorkerReq`/`WorkerAction` live in `pkg/web/` and add zero bytes when unused. Option structs use `*Options` (not `*Opts`).
- **Honest claims:** islands hydrate, they do not resume: the client downloads the WASM, runs `init`, builds the view, and adopts server DOM nodes in place by position/tag with zero `<!--b:N-->` comment markers. "0 user JS" means no user-written JS/TS; the framework ships its own dependency-free JS in `js/`.
- **JS runtime:** `js/blood-tap.min.js` is Tier 1 (declarative tabs/copy/toggle/doc-attr, 0 WASM). Tier 2 ships a single-request bundle `js/blood-boot.min.js` (folding `blood-boot.js` + `blood-core.js`, with `WebAssembly.compileStreaming`, dense handle array, and root-delegated events) that lazy-loads `js/blood-motion.min.js` and `js/blood-net.min.js` (preloaded in parallel when `data-bw-feat` is present). Rebuild minified bundles with `bun scripts/build-js.mjs` (pass `--all` to also rebuild `worker`/`canvas2d`/`gpu`/`audio`/`worklet`). `js/blood-dev.js` is dev-only HMR. `bw:trace` events are gated behind `window.__bwTrace = true`.
- **One wire format:** `BWOP` v4 binary opcode stream (24-byte header, `FLAG_UTF16_OFFSETS` single-decode UTF-8 string arena, trailing `bins` arena, opcodes `1..38`) in `pkg/web/op.blood`, consumed by `js/blood-core.js` (zero-import WASM, zero Node/npm/Vite required for apps). Keep `pkg/web/op.blood` and `js/blood-core.js` in sync.
- **Pre-alpha:** no backwards-compatibility shims; keep every `.blood` file concise and `<= 800` lines (enforced by CI).
- **Branches:** `dev` is the default branch (no `main`).

## Commands

```sh
blood check --all-errors
blood lint
blood test --engine native

mkdir -p target
blood build counter.bw_call -o target/counter.wasm --emit cdylib --target wasm32-unknown-unknown --opt z --lto full
blood build todo_mini.bw_call -o target/todo-mini.wasm --emit cdylib --target wasm32-unknown-unknown --opt z --lto full
blood build crud.bw_call -o target/crud.wasm --emit cdylib --target wasm32-unknown-unknown --opt z --lto full
blood build todo.wasm.bw_call -o target/todo.release.wasm --emit cdylib --target wasm32-unknown-unknown --opt z --lto full
blood build landing.main -o target/landing-build && ./target/landing-build

bun scripts/build-js.mjs
bun js/test-v4.mjs && bun js/test-worker.mjs && bun js/test.mjs
bun scripts/sizes.mjs --wasm-opt

# Full-stack To-Do dev supervisor (with HMR)
blood build todo.wasm.bw_call -o target/todo.wasm --emit cdylib --target wasm32-unknown-unknown --dev
blood build todo.dev.main -o target/todo-dev --dev
```
