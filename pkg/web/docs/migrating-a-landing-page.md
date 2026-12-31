# Migrating a Landing Page to `blood-web`

This guide covers moving an existing Anomaly static site (`hex/site`, `darkline/site`, `deadbolt/site`, `baku/site`) onto `pkg/web` + `pkg/web_build` with zero Node/npm/Vite in the build.

## 1. Which tier does each page need?

`pkg/web` infers the tier automatically from the helpers a page calls:

| Tier | Triggered by | Shipped to browser | Typical pages |
| --- | --- | --- | --- |
| **0 (static)** | Plain HTML/SVG, `<details>`, `<dialog>`, `popover`, `command`/`commandfor`, View Transitions | **0 B JS, 0 B WASM** (no `<script>` tag) | `/privacy`, `/404.html`, docs, changelogs |
| **1 (ops)** | `client_tab`, `client_platform_tabs`, `client_copy`, `client_theme_toggle`, `client_toggle_class`, `client_toggle_hidden`, `client_dialog_open`/`close`, `client_share`, `client_scroll_to` | `blood-dom.<hash>.js` (**12.8 KiB brotli**), **0 B WASM** | Product landing pages with OS download tabs, copy buttons, theme toggle |
| **2 (wasm)** | `v.island(IslandSpec { ... })` | `blood-dom.<hash>.js` + lazy `.wasm` (`load`, `idle`, `visible`, or `interact`) | Interactive demos, calculators, playgrounds, full SPAs |

If every page in a `Site` is Tier 0, `web_build` does not even copy `blood-dom.js` into `dist/`.

## 2. Minimal site setup (including `anoma.ly/<name>/` slash paths)

```blood
namespace my_site

priv fn build() -> () needs { std.sys.Fs, std.sys.Stdio } fails { std.sys.IoError } {
    let site = web_build.Site.new("dist")
    site.origin = "https://anoma.ly"
    site.base_path = "/hex"               // omit or "" for a root domain like deadbolt.pw
    site.public_dir = "public"            // copied recursively (fonts, icons, og.png, images)
    site.runtime_file = "js/blood-dom.min.js"

    // BLAKE3 content-hashed -> /hex/assets/styles.<12hex>.css
    let css = site.add_asset("styles.css", "styles.css")?

    let h = web.Head.new("Hex — local voice dictation")
    h.description = "Hold a shortcut, speak, and Hex pastes it where you are."
    h.canonical = site.canonical("/")
    h.favicon_svg(site.url("/favicon.svg"))
    h.preload_font(site.url("/fonts/ibm-plex-mono-400.woff2"))
    h.stylesheet(css)
    h.og = web.OgMeta { site_name: "Hex", image: site.canonical("/og.png"), image_width: "1200", image_height: "630" }
    h.twitter = web.TwitterMeta { site: "@anomalyco" }

    let v = web.View.new<web.NoMsg>()
    // ... build page with v.main_el, v.header, v.svg, v.client_platform_tabs, v.client_copy ...
    site.add_page("/", web.Document.from_view(move h, v))
    site.add_raw("llms.txt", "# Hex\n...")

    let rep = site.build()?
    std.sys.Stdio.write_out(rep.format_table())?
    ()
}
```

`site.build()` automatically emits:
- `index.html`, `<route>/index.html`, and `404.html` (set `doc.in_sitemap = false` on `404.html`)
- `assets/<name>.<blake3-12>.<ext>` (immutable cache-busted assets)
- `sitemap.xml` (when `origin` is set) and `robots.txt`
- `_headers` (Cloudflare immutable caching on `/assets/*`, `application/wasm`, `nosniff`, `X-Frame-Options: DENY`)
- `build-manifest.json` (per-route tier, HTML bytes, JS bytes, island count, and asset URL map)

### Building into a subfolder of an existing site

Use `Site.new` + `site.base_path` only when `out_dir` **is** the Worker/site root (otherwise `BuildReport` prints a warning about root-only files). When outputting into a subfolder of an existing site (for example `../site/dist/hex` served at `/hex`), use `Site.for_subpath(out_dir, base_path)` instead — it disables `emit_robots`, `emit_cf_headers`, and `emit_manifest` so you do not emit root-only files or expose a manifest inside the subfolder:

```blood
let site = web_build.Site.for_subpath("../site/dist/hex", "/hex")
site.origin = "https://anoma.ly"
// Optional: write build-manifest.json outside out_dir so it isn't served publicly.
site.emit_manifest = true
site.manifest_path = "target/build-manifest.json"
```

### Reading CLI arguments or environment variables (`.Env` cap)

If your build binary calls `std.os.args()` or reads `std.sys.Env` under `provide { std.sys.Host }` (for example, to accept an output directory argument), add `.Env` to `caps` in `package.blood` and `std.sys.Env` to the function's `needs` set:

```blood
caps: [.Fs, .Stdio, .Env]
```

In Blood, `std.os.args()` returns only the arguments after the program name (`args[0]` is the first user argument, not `argv[0]`). See `examples/landing/package.blood` and `examples/landing/main.blood` for a complete example.

## 3. Mapping common React/Vite pieces

- **Hex-style OS download tabs (`Download.tsx`):** `v.client_platform_tabs("os")` on the wrapper, `v.client_tab("os", "mac" | "linux" | "windows", selected)` on each button (includes `role="tab"`, `aria-selected`, `tabindex`, and Left/Right arrow-key navigation), and `v.client_tab_panel("os", id, selected)` on each panel.
- **Copy command button (`useCopy`):** `v.client_copy(cmd, "Copied")` — sets `data-copied="true"` and swaps the label for 1.6s.
- **Share button (`SendLink`):** `v.client_share("Hex")` — calls `navigator.share` with clipboard fallback.
- **Theme toggle (no FOUC):** set `h.theme_init = true` and add `v.client_theme_toggle()` on a button.
- **FAQs / accordions:** `v.details { v => v.attr("name", "faq"); v.summary { ... }; v.p { ... } }` (0 KB JS).
- **Custom WebGL / canvas / third-party JS** (e.g. Hex's `Shout`, Baku's GL, Stripe): keep it as a standalone ES module + Custom Element:
  ```blood
  h.import_map("three", site.url("/vendor/three.module.js"))
  h.module_script(site.add_asset("shout.js", "src/shout.js")?)
  v.custom("hex-shout") { v => v.attr("data-idle", site.url("/shout-idle.webp")) }
  ```
- **JSON-LD:** `h.add_json_ld(json)` — automatically escapes `<`, `>`, `&`, `U+2028`, and `U+2029` so `</script>` cannot break out.
- **Inline SVG:** `v.svg("0 0 64 64") { v => v.svg_path("...") }` (works in both SSR HTML and WASM SPA via `createElementNS`).

## 4. Deploying to Cloudflare

`blood-web` only emits static build artifacts (`dist/`), not deploy config. Point whatever deploy tool your repo uses — Thermite, `cloudflare.config.ts`, Pulumi, or Wrangler — at `dist/`.

For example, with `wrangler.jsonc` (one option, not a requirement):

```jsonc
{
  "name": "my-site",
  "compatibility_date": "2026-12-01",
  "workers_dev": false,
  "assets": { "directory": "./dist", "not_found_handling": "404-page" }
}
```

Preview locally with `bun js/serve.mjs dist 4173`.

## 5. Known gaps before migrating complex/dynamic sites

- **No `pkg/http` live server adapter yet:** `pkg/web` is pure `caps: []` and already provides `Router`, `form_parse`, `check_csrf`, `stream_chunk`, `LiveSession`, `sse_bwop`, `mime_type`, and `etag`, ready to plug into `anomalyco/blood`'s `pkg/http` once `blood-pkg` / toolchain package pinning is wired.
- **No CSS/JS bundler or Markdown parser built in:** plain CSS with native `@layer` and nesting works directly; for Markdown content, plug in Blood's `pkg/md` and pass the result through `web.SafeHtml.raw_trusted`.
- **No `wasm-opt` / Brotli encoder in-tree:** `blood build --opt z` already produces small binaries; run `wasm-opt -Oz` in CI if installed, and let Cloudflare/CDN handle Brotli/gzip on the wire.
- **Shared island `draw` without duplicate `@export`s:** if a native SSG binary wants to call `draw` from two different WASM islands for `resume: true`, put each island's pure `State`/`Msg`/`draw`/`on` in a `caps: []` package with no `ffi:` block and keep the 40-line `@export("bw_*")` wrapper in its own `cdylib` entry package.
