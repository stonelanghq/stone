// End-to-end headless verification for blood-web v4:
// 1. Compiled WASM islands (0 imports, bw_call export, BWOP v4 OPEN/COMMIT/CLOSE)
// 2. Built landing site (target/landing-dist): Tier 0/1/2 script invariants, hashed asset links, lazy-chunk siblings, sitemap/robots/manifest
// 3. serve.mjs path safety + 127.0.0.1 HTTP smoke
// 4. blood-canvas2d.js ops 51-54
// 5. blood-worker.js bounded bodies (413), alloc failure (503), and cached FETCH
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { createConnection } from "node:net";
import { join, resolve } from "node:path";
import { createRuntime } from "./blood-core.js";
import { createWorker } from "./blood-worker.js";
import { applyCanvas2d } from "./blood-canvas2d.js";
import { resolveSafePath, startServer } from "./serve.mjs";

function assert(cond, msg) {
  if (!cond) throw new Error(`FAIL: ${msg}`);
}

function encodeVarint(n) {
  const out = [];
  n >>>= 0;
  do {
    let b = n & 127;
    n >>>= 7;
    if (n) b |= 128;
    out.push(b);
  } while (n);
  return out;
}

function encodeOpen(name, reduced = 0, props = new Uint8Array(0)) {
  const nb = new TextEncoder().encode(name);
  const out = new Uint8Array(4 + nb.length + 1 + 4 + props.length);
  const dv = new DataView(out.buffer);
  let o = 0;
  dv.setUint32(o, nb.length, true); o += 4;
  out.set(nb, o); o += nb.length;
  out[o++] = reduced;
  dv.setUint32(o, props.length, true); o += 4;
  out.set(props, o);
  return out;
}

// 1. Compiled v4 WASM islands (freestanding, 0 imports, BWOP v4 frame)
{
  const MAGIC = 0x504f5742; // "BWOP"
  const ABI_OPEN = 1, ABI_COMMIT = 3, ABI_CLOSE = 9;
  const targets = [
    ["target/counter.wasm", "counter"],
    ["target/todo-mini.wasm", "todo-mini"],
    ["target/crud.wasm", "crud"],
    ["target/todo.release.wasm", "todo-app"],
  ];
  let checked = 0;
  for (const [file, partName] of targets) {
    if (!existsSync(file)) continue;
    const bytes = readFileSync(file);
    const mod = await WebAssembly.compile(bytes);
    const imports = WebAssembly.Module.imports(mod);
    assert(imports.length === 0, `${file} must have 0 imports, got ${imports.length}`);
    const inst = await WebAssembly.instantiate(mod, {});
    const ex = inst.exports;
    assert(typeof ex.bw_call === "function", `${file} must export bw_call`);
    assert(typeof ex.blood_alloc === "function" && typeof ex.blood_free === "function", `${file} must export blood_alloc/blood_free`);
    const rt = createRuntime(ex, bytes.byteLength);
    const openRes = rt.call(ABI_OPEN, 1, encodeOpen(partName), "OPEN", true);
    assert(openRes.byteLength === 1 && openRes[0] === 1, `${file} OPEN(${partName}) expected [1], got [${Array.from(openRes)}]`);
    const frame = rt.call(ABI_COMMIT, 1, new Uint8Array([1]), "COMMIT", true);
    assert(frame.byteLength >= 24, `${file} COMMIT frame too short: ${frame.byteLength}`);
    const dv = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
    assert(dv.getUint32(0, true) === MAGIC, `${file} bad BWOP magic`);
    assert(dv.getUint16(4, true) === 4, `${file} expected BWOP v4, got ${dv.getUint16(4, true)}`);
    const count = dv.getUint32(12, true);
    const opsLen = dv.getUint32(16, true);
    const strLen = dv.getUint32(20, true);
    assert(count > 0, `${file} COMMIT must emit >0 ops`);
    assert(24 + opsLen + strLen <= frame.byteLength, `${file} BWOP lengths overflow frame`);
    rt.call(ABI_CLOSE, 1, new Uint8Array(0), "CLOSE");
    checked++;
  }
  console.log(`PASS v4 WASM islands (${checked} compiled modules verified, 0 imports, BWOP v4)`);
}

// 5. Built landing site invariants
const dist = "target/landing-dist";
if (existsSync(dist)) {
  const manifest = JSON.parse(readFileSync(join(dist, "build-manifest.json"), "utf8"));
  const home = readFileSync(join(dist, "index.html"), "utf8");
  const demo = readFileSync(join(dist, "demo/index.html"), "utf8");
  const priv = readFileSync(join(dist, "privacy/index.html"), "utf8");
  const nf = readFileSync(join(dist, "404.html"), "utf8");
  const sm = readFileSync(join(dist, "sitemap.xml"), "utf8");

  assert(!priv.includes("<script"), "/privacy must be Tier 0 (0 <script> tags)");
  assert(!nf.includes("<script"), "/404.html must be Tier 0 (0 <script> tags)");
  assert(manifest.tap_runtime && home.includes(manifest.tap_runtime), "/ must load hashed blood-tap runtime");
  assert(!manifest.boot_runtime || !home.includes(manifest.boot_runtime), "/ must not load Tier 2 blood-boot runtime");
  assert(manifest.boot_runtime && demo.includes(manifest.boot_runtime), "/demo must load hashed blood-boot runtime");
  assert(existsSync(join(dist, "assets/blood-motion.min.js")), "assets/blood-motion.min.js sibling copied");
  assert(existsSync(join(dist, "assets/blood-net.min.js")), "assets/blood-net.min.js sibling copied");
  assert(!home.includes(".wasm"), "/ must ship 0 KB WASM");
  assert(home.includes("application/ld+json"), "/ must include JSON-LD");
  assert(demo.includes("data-bw-island=\"counter\"") && demo.includes("data-bw-island=\"todo-mini\""), "/demo must have both islands");
  assert(!sm.includes("404"), "sitemap must exclude 404.html");
  assert(existsSync(join(dist, "favicon.svg")), "public/favicon.svg copied");
  assert(existsSync(join(dist, "llms.txt")), "llms.txt written");
  assert(existsSync(join(dist, "_headers")), "_headers written");
  assert(existsSync(join(dist, "robots.txt")), "robots.txt written");

  // Verify every hashed asset in manifest exists on disk.
  for (const [k, url] of Object.entries(manifest.assets)) {
    const rel = url.replace(/^\/+/, "");
    assert(existsSync(join(dist, rel)), `missing asset ${k} -> ${rel}`);
  }

  // Regression check (anomalyco/blood-web#3): emitted files must respect umask read bits (not 0600).
  if (process.platform !== "win32") {
    const u = process.umask(0o022);
    process.umask(u);
    const wantRead = 0o044 & ~u;
    if (wantRead !== 0) {
      const checkModes = (dir) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, entry.name);
          if (entry.isDirectory()) {
            checkModes(full);
          } else if (entry.isFile()) {
            const st = statSync(full);
            const mode = st.mode & 0o777;
            assert(
              (st.mode & wantRead) === wantRead,
              `${full} has mode 0${mode.toString(8).padStart(3, "0")} (expected read bits 0${wantRead.toString(8).padStart(3, "0")} under umask 0${u.toString(8).padStart(3, "0")})`,
            );
          }
        }
      };
      checkModes(dist);
    }
  }
  console.log("PASS landing-dist invariants (Tier 0/1/2, hashed assets, sitemap, headers)");
}

// 6. Static preview server path-safety + 127.0.0.1 HTTP smoke test
{
  const fakeRoot = resolve("target", "landing-dist");
  const okTargets = ["/", "/index.html", "/demo/", "/demo/index.html", "/favicon.svg?v=1", "/.well-known/info.txt", "/console.html", "/com10.txt"];
  for (const t of okTargets) {
    const r = resolveSafePath(fakeRoot, t);
    assert(r.status === 200 && r.path, `expected 200 for ${t}, got ${r.status}`);
  }
  const badTargets = [
    "",
    "index.html",
    "/..",
    "/../landing-dist-secret/x",
    "/a/../../landing-dist-secret/x",
    "/%2e%2e/landing-dist-secret/x",
    "/a/./b",
    "/%2e/index.html",
    "/a\\b",
    "/..%5csecret",
    "/..%5Csecret",
    "/%5c%5cevil%5cshare",
    "/a%2fb",
    "/index.html%00.png",
    "//evil/share",
    "\\\\evil\\share",
    "/\\evil/share",
    "\\/evil/share",
    "\\??\\UNC\\evil\\share",
    "/??/UNC/evil/share",
    "/??\\UNC\\evil\\share",
    "/%3f%3f/UNC/evil/share",
    "/%5c%3f%3f%5cC:%5cWindows",
    "/a//b",
    "/demo//",
    "/index.html::$DATA",
    "/index.html:stream",
    "/C:foo",
    "/index.html.",
    "/index.html ",
    "/index.html%20",
    "/demo./index.html",
    "/demo%20/index.html",
    "/CON",
    "/con.txt",
    "/CON .txt",
    "/CON%20.txt",
    "/CON%20%20.tar.gz",
    "/PRN",
    "/AUX.html",
    "/NUL",
    "/COM1",
    "/com9.js",
    "/LPT1",
    "/lpt9%20.css",
    "/COM%C2%B9.txt",
    "/LPT%C2%B2",
    "/COM%C2%B3",
    "http://127.0.0.1:4173//evil/share",
    "http://127.0.0.1:4173/../landing-dist-secret/x",
    "http://127.0.0.1:4173/..%5csecret",
    "http://127.0.0.1:4173/??/UNC/evil/share",
  ];
  for (const t of badTargets) {
    const r = resolveSafePath(fakeRoot, t);
    assert(r.status === 403, `expected 403 for ${JSON.stringify(t)}, got ${r.status}`);
  }
  assert(resolveSafePath(fakeRoot, "/%E0%A4%A").status === 400, "malformed UTF-8 percent escape must return 400");
  assert(resolveSafePath(fakeRoot, "/%ZZ").status === 400, "invalid percent escape must return 400");

  if (existsSync(dist)) {
    const rawHttpStatus = (port, target) => new Promise((res, rej) => {
      const sock = createConnection({ host: "127.0.0.1", port }, () => {
        sock.write(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`);
      });
      let buf = "";
      sock.setTimeout(5000, () => { sock.destroy(); rej(new Error(`timeout for ${target}`)); });
      sock.on("data", (d) => { buf += d.toString("latin1"); });
      sock.on("end", () => {
        const m = buf.match(/^HTTP\/1\.[01] (\d{3})/);
        res(m ? Number(m[1]) : 0);
      });
      sock.on("error", rej);
    });

    const manifest = JSON.parse(readFileSync(join(dist, "build-manifest.json"), "utf8"));
    const server = startServer(dist, 0);
    try {
      const base = `http://127.0.0.1:${server.port}`;
      const rHome = await fetch(`${base}/`);
      assert(rHome.status === 200 && (await rHome.text()).includes("blood-web"), "GET / failed");
      const rDemo = await fetch(`${base}/demo/`);
      assert(rDemo.status === 200, "GET /demo/ failed");
      const rPriv = await fetch(`${base}/privacy/`);
      assert(rPriv.status === 200 && !(await rPriv.text()).includes("<script"), "GET /privacy/ failed");
      const rWasm = await fetch(`${base}${manifest.assets["counter.wasm"]}`);
      assert(rWasm.status === 200 && rWasm.headers.get("content-type") === "application/wasm", "GET counter.wasm MIME failed");
      const rNf = await fetch(`${base}/does-not-exist`);
      assert(rNf.status === 404 && (await rNf.text()).includes("404"), "GET /does-not-exist should serve 404.html");

      for (const target of [
        "/..%5c..%5csecret",
        "/%2e%2e/landing-dist-secret/x",
        "/index.html::$DATA",
        "/index.html.",
        "/index.html%20",
        "/CON%20.txt",
        "/NUL",
        "/%3f%3f/UNC/evil/share",
        "/%5c%5cevil%5cshare",
        "//evil/share",
        "/a%2fb",
      ]) {
        const code = await rawHttpStatus(server.port, target);
        assert(code === 400 || code === 403 || code === 404, `expected rejection for ${target}, got ${code}`);
        assert(code !== 200, `must never return 200 for ${target}`);
      }
      for (const target of ["/index.html::$DATA", "/index.html.", "/index.html%20", "/CON%20.txt", "/..%5csecret", "/%3f%3f/UNC/evil/share"]) {
        const code = await rawHttpStatus(server.port, target);
        assert(code === 403 || code === 400, `expected 400/403 for ${target}, got ${code}`);
      }
      const badPct = await rawHttpStatus(server.port, "/%E0%A4%A");
      assert(badPct === 400, `expected 400 for malformed percent encoding, got ${badPct}`);
    } finally {
      server.stop(true);
    }
  }
  console.log("PASS serve.mjs path safety + 127.0.0.1 HTTP smoke");
}

// 8. blood-canvas2d.js ops 51-54
{
  const te = new TextEncoder();
  const ops = [];
  const data = [];
  const pushF = (v) => { const b = new ArrayBuffer(4); new DataView(b).setFloat32(0, v, true); ops.push(...new Uint8Array(b)); };
  const pushS = (s) => { const r = te.encode(s); ops.push(...encodeVarint(data.length), ...encodeVarint(r.length)); data.push(...r); };
  ops.push(51, 0); // smoothing(false)
  ops.push(52); pushS("blur(2px)"); // filter
  ops.push(44, 1, 8, 8); // offscreen_begin(1, 8, 8)
  ops.push(45); // offscreen_end
  ops.push(53, 1); for (const v of [1, 2, 3, 4, 10, 20, 30, 40]) pushF(v); // draw_offscreen_sub
  ops.push(54); for (const v of [0, 0, 10, 0]) pushF(v); ops.push(2);
  for (const v of [0, 255, 0, 0, 1, 1, 0, 0, 255, 0.5]) pushF(v); // linear_grad_stroke
  const buf = new Uint8Array(16 + ops.length + data.length);
  const dv = new DataView(buf.buffer);
  dv.setUint32(0, 0x32435742, true);
  dv.setUint16(4, 1, true);
  dv.setUint32(8, ops.length, true);
  dv.setUint32(12, data.length, true);
  buf.set(ops, 16);
  buf.set(data, 16 + ops.length);

  const draws = [];
  const stops = [];
  const offCtx = {};
  const ctx = {
    imageSmoothingEnabled: true,
    filter: "none",
    fillStyle: null,
    strokeStyle: null,
    drawImage(...args) { draws.push(args); },
    createLinearGradient(x0, y0, x1, y1) {
      return { coords: [x0, y0, x1, y1], addColorStop(t, c) { stops.push([t, c]); } };
    },
  };
  const canvas = {
    getContext: () => ctx,
    ownerDocument: { createElement: () => ({ width: 0, height: 0, getContext: () => offCtx }) },
  };
  assert(applyCanvas2d(canvas, buf) === 6, "canvas2d op count");
  assert(ctx.imageSmoothingEnabled === false && ctx.filter === "blur(2px)", "canvas2d smoothing/filter");
  assert(draws.length === 1 && draws[0].slice(1).join(",") === "1,2,3,4,10,20,30,40", "canvas2d draw_offscreen_sub");
  assert(ctx.strokeStyle && ctx.fillStyle === null && stops.length === 2, "canvas2d linear_grad_stroke");
  console.log("PASS blood-canvas2d.js ops 51-54");
}

// 9. blood-worker.js bounded bodies (413), alloc failure (503), and cached FETCH
{
  const emptyMod = await WebAssembly.compile(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
  const origInst = WebAssembly.instantiate;
  const origFetch = globalThis.fetch;
  const origCaches = globalThis.caches;
  const origNow = Date.now;
  const te = new TextEncoder();
  const td = new TextDecoder();

  const makeMockWorker = (makeExports, options = {}) => {
    const state = {
      mem: new WebAssembly.Memory({ initial: 4 }),
      bump: 64,
      live: new Map(),
      doubleFrees: 0,
      zeroFrees: 0,
      allocCount: 0,
      failAt: 0,
      inBufFreedBeforeResume: false,
      firstPtr: 0,
    };
    new Uint8Array(state.mem.buffer)[0] = 0xA5;
    const baseEx = {
      memory: state.mem,
      blood_alloc(cap) {
        state.allocCount++;
        if (state.failAt === state.allocCount) return 0;
        const p = state.bump;
        state.bump += (cap + 15) & ~15;
        state.live.set(p, cap);
        if (!state.firstPtr) state.firstPtr = p;
        return p;
      },
      blood_free(ptr, cap) {
        if (ptr === 0) { state.zeroFrees++; return; }
        if (!state.live.has(ptr) || state.live.get(ptr) !== cap) { state.doubleFrees++; return; }
        state.live.delete(ptr);
        if (state.live.size === 0 && state.bump > 131072) state.bump = 64;
      },
    };
    const exports = { ...baseEx, ...makeExports(state) };
    const worker = createWorker(emptyMod, options);
    const run = async (req, env, ctx) => {
      WebAssembly.instantiate = async () => ({ exports });
      try { return await worker.fetch(req, env, ctx); }
      finally { WebAssembly.instantiate = origInst; }
    };
    return { state, run };
  };

  const writeStr = (mem, ptr, cap, s) => {
    const b = te.encode(s);
    if (b.byteLength <= cap) new Uint8Array(mem.buffer, ptr, b.byteLength).set(b);
    return b.byteLength;
  };

  // 9a. 413 with Content-Length and without Content-Length (stream)
  {
    const { run } = makeMockWorker((st) => ({
      bw_http_handle: (_ip, _il, op, oc) => writeStr(st.mem, op, oc, "REPLY 200\n\nok"),
    }), { maxRequestBytes: 16 });
    const r1 = await run(new Request("https://example.test/p", {
      method: "POST",
      headers: { "content-length": "100" },
      body: "small",
    }));
    assert(r1.status === 413, `expected 413 with content-length, got ${r1.status}`);

    const stream = new ReadableStream({
      start(ctl) {
        ctl.enqueue(te.encode("0123456789"));
        ctl.enqueue(te.encode("abcdefghij"));
        ctl.close();
      },
    });
    const r2 = await run({ method: "POST", url: "https://example.test/p", headers: new Headers(), body: stream });
    assert(r2.status === 413, `expected 413 without content-length, got ${r2.status}`);

    let cancelCalled = false;
    const realStreamReq = new Request("https://example.test/p", {
      method: "POST",
      body: new ReadableStream({
        start(ctl) {
          ctl.enqueue(te.encode("0123456789"));
          ctl.enqueue(te.encode("abcdefghij"));
        },
        cancel() {
          cancelCalled = true;
          return new Promise(() => {});
        },
      }),
      duplex: "half",
    });
    assert(realStreamReq.headers.get("content-length") === null, "stream Request should omit content-length");
    const r2b = await run(realStreamReq);
    assert(r2b.status === 413, `expected 413 for streaming Request without content-length, got ${r2b.status}`);
    assert(cancelCalled || r2b.status === 413, "streaming Request should return 413 without hanging");

    const r3 = await run(new Request("https://example.test/p", { method: "POST", body: "hello" }));
    assert(r3.status === 200 && (await r3.text()) === "ok", "small POST should pass");

    // ASSET forwards POST bodyText without cloning and passes GET request directly
    const { run: runAsset } = makeMockWorker((st) => ({
      bw_http_handle: (_ip, _il, op, oc) => writeStr(st.mem, op, oc, "ASSET 0 0\n\n"),
    }));
    let seenAssetReq = null;
    let seenAssetBody = null;
    const assets = {
      async fetch(req) {
        seenAssetReq = req;
        seenAssetBody = req.method === "GET" ? "" : await req.text();
        return new Response("asset-ok", { status: 200, headers: { "content-type": "text/plain" } });
      },
    };
    const getReq = new Request("https://example.test/a.txt");
    const ra1 = await runAsset(getReq, { ASSETS: assets });
    assert(ra1.status === 200 && seenAssetReq === getReq, "ASSET GET should pass original request");
    const ra2 = await runAsset(new Request("https://example.test/a.txt", { method: "POST", body: "payload" }), { ASSETS: assets });
    assert(ra2.status === 200 && seenAssetBody === "payload", `ASSET POST body mismatch: ${seenAssetBody}`);
  }

  // 9b. blood_alloc returning 0: initial inBuf (1), callOut initial (2), callOut resize (3)
  for (const failAt of [1, 2, 3]) {
    const { state, run } = makeMockWorker((st) => ({
      bw_http_handle: (_ip, _il, op, oc) => (oc < 16384 ? 16384 : writeStr(st.mem, op, oc, "REPLY 200\n\nok")),
    }));
    state.failAt = failAt;
    const r = await run(new Request("https://example.test/"));
    assert(r.status === 503, `callOut failAt=${failAt} expected 503, got ${r.status}`);
    assert(new Uint8Array(state.mem.buffer)[0] === 0xA5, `callOut failAt=${failAt} byte 0 touched`);
    assert(state.doubleFrees === 0 && state.zeroFrees === 0, `callOut failAt=${failAt} bad free`);
    assert(state.live.size === 0, `callOut failAt=${failAt} leaked ${state.live.size} allocs`);
  }

  // 9c. blood_alloc returning 0 in callResume: body (2), out ptr (3), out resize (4)
  for (const failAt of [2, 3, 4]) {
    let closed = 0;
    const { state, run } = makeMockWorker((st) => ({
      bw_http_start: () => 7,
      bw_http_resume: (_h, _rid, _status, _bp, _bl, op, oc) => {
        st.inBufFreedBeforeResume = !st.live.has(st.firstPtr);
        return oc < 16384 ? 16384 : writeStr(st.mem, op, oc, "REPLY 200\n\nok");
      },
      bw_http_close: () => { closed++; },
    }));
    state.failAt = failAt;
    const r = await run(new Request("https://example.test/"));
    assert(r.status === 503, `callResume failAt=${failAt} expected 503, got ${r.status}`);
    assert(new Uint8Array(state.mem.buffer)[0] === 0xA5, `callResume failAt=${failAt} byte 0 touched`);
    assert(state.doubleFrees === 0 && state.zeroFrees === 0, `callResume failAt=${failAt} bad free`);
    assert(state.live.size === 0, `callResume failAt=${failAt} leaked ${state.live.size} allocs`);
    assert(closed === 1, `callResume failAt=${failAt} handle not closed`);
    if (failAt === 4) assert(state.inBufFreedBeforeResume, "inBuf must be freed before settle/resume");
  }

  // 9d. Cached FETCH: 200 fresh, bearer, include-meta, inflight dedup, 304 ETag, 203 stale-on-error + backoff, SWR, 502 too large
  try {
    let now = 1700000000000;
    Date.now = () => now;
    const cacheMap = new Map();
    globalThis.caches = {
      default: {
        async match(req) { const r = cacheMap.get(req.url); return r ? r.clone() : undefined; },
        async put(req, res) { cacheMap.set(req.url, res.clone()); },
      },
    };
    let fetchCalls = 0;
    let mode = "ok1";
    const seenHeaders = [];
    let releaseSlow = null;
    globalThis.fetch = async (url, init = {}) => {
      fetchCalls++;
      const h = new Headers(init.headers);
      seenHeaders.push({
        url,
        method: init.method,
        auth: h.get("authorization"),
        accept: h.get("accept"),
        bearerEnv: h.get("x-bw-bearer-env"),
        swr: h.get("x-bw-swr"),
        cachePublic: h.get("x-bw-cache-public"),
        inm: h.get("if-none-match"),
        redirect: init.redirect,
      });
      if (mode === "slow") {
        await new Promise((res) => { releaseSlow = res; });
        return new Response('{"stars":42}', { status: 200, headers: { etag: '"v1"', "content-type": "application/json" } });
      }
      if (mode === "304") return new Response(null, { status: 304, headers: { etag: '"v1"', "content-length": "999999" } });
      if (mode === "204") return new Response(null, { status: 204, headers: { "content-length": "999999" } });
      if (mode === "201") return new Response("created", { status: 201 });
      if (mode === "206") return new Response("part", { status: 206 });
      if (mode === "head") return new Response(null, { status: 200, headers: { "content-length": "999999" } });
      if (mode === "echo") return new Response(`${h.get("authorization") || "anon"}|${h.get("accept") || "*"}|${fetchCalls}`, { status: 200 });
      if (mode === "err") return new Response("boom", { status: 500 });
      if (mode === "big") return new Response("x".repeat(200), { status: 200 });
      return new Response('{"stars":99}', { status: 200, headers: { etag: '"v2"' } });
    };

    const { run } = makeMockWorker((st) => ({
      bw_http_start: () => 1,
      bw_http_resume: (_h, reqId, status, bp, bl, op, oc) => {
        if (reqId === 0) {
          return writeStr(st.mem, op, oc, [
            "FETCH 1 10 GET https://api.example.test/repo",
            "H:x-bw-bearer-env:GH_TOKEN",
            "H:x-bw-auth-ttl:30",
            "H:x-bw-timeout-ms:2000",
            "H:x-bw-include-meta:1",
            "H:x-bw-swr:1",
            "H:x-bw-cache-public:1",
            "",
            "",
          ].join("\n"));
        }
        const body = td.decode(new Uint8Array(st.mem.buffer, bp, bl));
        return writeStr(st.mem, op, oc, `REPLY 200\n\n${status}|${body}`);
      },
      bw_http_close: () => {},
    }), { maxFetchBytes: 64 });

    // In-flight dedup on cold miss + bearer header + include-meta + public opt-in
    mode = "slow";
    const p1 = run(new Request("https://example.test/"), { GH_TOKEN: "tok123" });
    const p2 = run(new Request("https://example.test/"), { GH_TOKEN: "tok123" });
    for (let i = 0; i < 100 && !releaseSlow; i++) await new Promise((r) => setTimeout(r, 1));
    await new Promise((r) => setTimeout(r, 5));
    assert(releaseSlow, "slow fetch should have started");
    releaseSlow();
    const [t1, t2] = await Promise.all([p1.then((r) => r.text()), p2.then((r) => r.text())]);
    assert(fetchCalls === 1, `expected 1 deduped fetch, got ${fetchCalls}`);
    assert(
      seenHeaders[0].auth === "Bearer tok123"
        && seenHeaders[0].bearerEnv === null
        && seenHeaders[0].swr === null
        && seenHeaders[0].cachePublic === null
        && seenHeaders[0].redirect === "manual",
      "bearer/strip/redirect",
    );
    const iso0 = new Date(now).toISOString();
    assert(t1 === `200|${iso0}\n{"stars":42}` && t2 === t1, `unexpected fresh reply: ${t1}`);
    const cacheKeys = [...cacheMap.keys()];
    assert(cacheKeys.length === 1 && !cacheKeys[0].includes("tok123") && cacheKeys[0].includes("__bw_h="), `unexpected cache key: ${cacheKeys}`);
    const cached = cacheMap.get(cacheKeys[0]);
    assert(cached && cached.headers.get("cache-control") === "public, max-age=86400" && cached.headers.get("x-bw-etag") === '"v1"', "caches.default headers");

    // Still fresh at +20s because x-bw-auth-ttl=30 (overriding cacheTtl=10)
    now += 20000;
    const tFresh = await (await run(new Request("https://example.test/"), { GH_TOKEN: "tok123" })).text();
    assert(fetchCalls === 1 && tFresh.startsWith("200|"), "should stay fresh under auth TTL");

    // Expire at +31s -> 304 ETag refreshes savedAt
    now += 11000;
    mode = "304";
    const t304 = await (await run(new Request("https://example.test/"), { GH_TOKEN: "tok123" })).text();
    assert(fetchCalls === 2 && seenHeaders[1].inm === '"v1"' && t304 === `200|${new Date(now).toISOString()}\n{"stars":42}`, `304 mismatch: ${t304}`);

    // Expire again -> upstream 500 -> 203 stale + 60s retryAt backoff
    const savedBeforeErr = new Date(now).toISOString();
    now += 31000;
    mode = "err";
    const tErr = await (await run(new Request("https://example.test/"), { GH_TOKEN: "tok123" })).text();
    assert(fetchCalls === 3 && tErr === `203|${savedBeforeErr}\n{"stars":42}`, `stale-on-error mismatch: ${tErr}`);
    now += 10000;
    const tBackoff = await (await run(new Request("https://example.test/"), { GH_TOKEN: "tok123" })).text();
    assert(fetchCalls === 3 && tBackoff.startsWith("203|"), "retryAt backoff should skip fetch");

    // After 60s backoff, SWR with ctx.waitUntil returns 203 immediately and refreshes in background
    now += 55000;
    mode = "ok2";
    const waited = [];
    const tSwr = await (await run(new Request("https://example.test/"), { GH_TOKEN: "tok123" }, { waitUntil: (p) => waited.push(p) })).text();
    assert(tSwr.startsWith("203|") && waited.length >= 1, `SWR mismatch: ${tSwr}`);
    await Promise.all(waited);
    const tAfter = await (await run(new Request("https://example.test/"), { GH_TOKEN: "tok123" })).text();
    assert(tAfter === `200|${new Date(now).toISOString()}\n{"stars":99}`, `post-SWR mismatch: ${tAfter}`);

    // Oversized upstream on uncached FETCH -> 502
    const { run: runBig } = makeMockWorker((st) => ({
      bw_http_start: () => 1,
      bw_http_resume: (_h, reqId, status, bp, bl, op, oc) => {
        if (reqId === 0) return writeStr(st.mem, op, oc, "FETCH 1 0 GET http://api.example.test/big\nH:x-bw-bearer-env:GH_TOKEN\n\n");
        return writeStr(st.mem, op, oc, `REPLY 200\n\n${status}|${td.decode(new Uint8Array(st.mem.buffer, bp, bl))}`);
      },
      bw_http_close: () => {},
    }), { maxFetchBytes: 64 });
    mode = "big";
    const tBig = await (await runBig(new Request("https://example.test/"), { GH_TOKEN: "tok123" })).text();
    assert(tBig === "502|upstream response too large", `big upstream mismatch: ${tBig}`);
    assert(seenHeaders[seenHeaders.length - 1].auth === null, "bearer must not be sent over http://");

    // Dynamic FETCH helper for partitioning, default (non-SWR), non-200 2xx, eviction, and HEAD/204/304
    let nextAction = "";
    const { run: runDyn } = makeMockWorker((st) => ({
      bw_http_start: () => 1,
      bw_http_resume: (_h, reqId, status, bp, bl, op, oc) => {
        if (reqId === 0) return writeStr(st.mem, op, oc, nextAction);
        return writeStr(st.mem, op, oc, `REPLY 200\n\n${status}|${td.decode(new Uint8Array(st.mem.buffer, bp, bl))}`);
      },
      bw_http_close: () => {},
    }), { maxFetchBytes: 64 });
    const callDyn = async (lines, env = {}, ctx) => {
      nextAction = `${lines.join("\n")}\n\n`;
      return (await runDyn(new Request("https://example.test/"), env, ctx)).text();
    };

    // Credentialed without x-bw-cache-public stays out of caches.default, partitioned by auth and headers
    cacheMap.clear();
    mode = "echo";
    const beforePart = fetchCalls;
    const pa1 = await callDyn(["FETCH 1 60 GET https://api.example.test/me", "H:x-bw-bearer-env:T", "H:Accept:application/json"], { T: "alpha" });
    const pa2 = await callDyn(["FETCH 1 60 GET https://api.example.test/me", "H:x-bw-bearer-env:T", "H:Accept:application/json"], { T: "alpha" });
    const pb1 = await callDyn(["FETCH 1 60 GET https://api.example.test/me", "H:x-bw-bearer-env:T", "H:Accept:application/json"], { T: "beta" });
    const pc1 = await callDyn(["FETCH 1 60 GET https://api.example.test/me", "H:x-bw-bearer-env:T", "H:Accept:text/plain"], { T: "alpha" });
    assert(cacheMap.size === 0, `credentialed response without x-bw-cache-public must skip caches.default (got ${cacheMap.size})`);
    assert(fetchCalls === beforePart + 3, `expected 3 partitioned fetches, got ${fetchCalls - beforePart}`);
    assert(pa1 === pa2 && pa1.startsWith("200|Bearer alpha|application/json|"), `pa mismatch: ${pa1}`);
    assert(pb1.startsWith("200|Bearer beta|application/json|"), `pb mismatch: ${pb1}`);
    assert(pc1.startsWith("200|Bearer alpha|text/plain|"), `pc mismatch: ${pc1}`);

    // Default (no x-bw-swr): expiry awaits fresh refetch and returns upstream status, never 203
    mode = "ok2";
    const d1 = await callDyn(["FETCH 1 10 GET https://api.example.test/def"]);
    assert(d1 === '200|{"stars":99}', `default fresh mismatch: ${d1}`);
    now += 11000;
    mode = "err";
    const dWaited = [];
    const d2 = await callDyn(["FETCH 1 10 GET https://api.example.test/def"], {}, { waitUntil: (p) => dWaited.push(p) });
    assert(d2 === "500|boom", `default expired error should return 500, got ${d2}`);
    await Promise.all(dWaited);

    // Only status 200 is cached; 201/204/206 preserve their real status
    for (const [m, want] of [["201", "201|created"], ["204", "204|"], ["206", "206|part"]]) {
      mode = m;
      const c0 = fetchCalls;
      const rA = await callDyn([`FETCH 1 60 GET https://api.example.test/s${m}`, "H:x-bw-swr:1"]);
      const rB = await callDyn([`FETCH 1 60 GET https://api.example.test/s${m}`, "H:x-bw-swr:1"]);
      assert(rA === want && rB === want && fetchCalls === c0 + 2, `status ${m} mismatch: ${rA}, ${rB}, calls=${fetchCalls - c0}`);
    }

    // SWR cold miss respects retryAt backoff with 503
    mode = "err";
    const cMiss = fetchCalls;
    const m1 = await callDyn(["FETCH 1 60 GET https://api.example.test/cold-err", "H:x-bw-swr:1"]);
    const m2 = await callDyn(["FETCH 1 60 GET https://api.example.test/cold-err", "H:x-bw-swr:1"]);
    assert(m1 === "500|boom" && m2 === "503|retry backoff" && fetchCalls === cMiss + 1, `cold SWR backoff mismatch: ${m1}, ${m2}`);
    now += 61000;
    mode = "ok2";
    const m3 = await callDyn(["FETCH 1 60 GET https://api.example.test/cold-err", "H:x-bw-swr:1"]);
    assert(m3 === '200|{"stars":99}', `cold SWR post-backoff mismatch: ${m3}`);

    // HEAD, 204, 304 skip body read and Content-Length check
    mode = "head";
    const hRes = await callDyn(["FETCH 1 0 HEAD https://api.example.test/huge"]);
    assert(hRes === "200|", `HEAD should skip Content-Length check, got ${hRes}`);
    mode = "204";
    const r204 = await callDyn(["FETCH 1 0 GET https://api.example.test/empty"]);
    assert(r204 === "204|", `204 should skip Content-Length check, got ${r204}`);
    mode = "304";
    const r304 = await callDyn(["FETCH 1 0 GET https://api.example.test/notmod"]);
    assert(r304 === "304|", `304 should skip Content-Length check, got ${r304}`);

    // lastGood eviction (MAX_CACHE_ENTRIES = 32, oldest-first) and MAX_STALE_MS (24h)
    delete globalThis.caches;
    mode = "echo";
    for (let i = 0; i < 33; i++) {
      await callDyn([`FETCH 1 600 GET https://api.example.test/ev/${i}`, "H:x-bw-swr:1"]);
    }
    const cEv = fetchCalls;
    await callDyn(["FETCH 1 600 GET https://api.example.test/ev/32", "H:x-bw-swr:1"]);
    assert(fetchCalls === cEv, "newest entry should remain cached");
    await callDyn(["FETCH 1 600 GET https://api.example.test/ev/0", "H:x-bw-swr:1"]);
    assert(fetchCalls === cEv + 1, "oldest entry should be evicted past 32 entries");

    // Stale entry older than 24h is ignored even with x-bw-swr: 1
    now += 86_400_000 + 1000;
    mode = "err";
    const expired = await callDyn(["FETCH 1 600 GET https://api.example.test/ev/32", "H:x-bw-swr:1"]);
    assert(expired === "500|boom", `entry older than 24h should not serve stale 203, got ${expired}`);

    // retryAt cap (128 entries, oldest-first)
    mode = "err";
    for (let i = 0; i < 129; i++) {
      await callDyn([`FETCH 1 60 GET https://api.example.test/rt/${i}`, "H:x-bw-swr:1"]);
    }
    const cRt = fetchCalls;
    const rtNew = await callDyn(["FETCH 1 60 GET https://api.example.test/rt/128", "H:x-bw-swr:1"]);
    assert(rtNew === "503|retry backoff" && fetchCalls === cRt, "newest retryAt should remain active");
    const rtOld = await callDyn(["FETCH 1 60 GET https://api.example.test/rt/0", "H:x-bw-swr:1"]);
    assert(rtOld === "500|boom" && fetchCalls === cRt + 1, "oldest retryAt should be evicted past 128 entries");
  } finally {
    Date.now = origNow;
    globalThis.fetch = origFetch;
    if (origCaches === undefined) delete globalThis.caches;
    else globalThis.caches = origCaches;
  }
  console.log("PASS blood-worker.js 413, 503 alloc checks, and cached FETCH");
}
