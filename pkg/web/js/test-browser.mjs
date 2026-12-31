// Real-browser tests for js/blood-dom.js: a Bun server plus headless Chrome over CDP, no npm packages.
// Usage: bun js/test-browser.mjs   (CHROME_BIN overrides the Chrome path)
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const CHROME = process.env.CHROME_BIN || "/usr/bin/google-chrome-stable";
const COUNTER_WASM = [join(here, "../target/counter.wasm"), join(here, "counter.wasm")].find(existsSync);
if (!COUNTER_WASM) throw new Error("counter.wasm not found: build target/counter.wasm first");
const EMPTY_WASM = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ops: [opcode, ...operands]; numbers are varints, strings and byte arrays go to the arena.
function frame(ops) {
  const te = new TextEncoder();
  const out = [], arena = [];
  let bin = 0;
  const v = (n) => { do { let b = n & 127; n >>>= 7; out.push(n ? b | 128 : b); } while (n); };
  for (const [op, ...args] of ops) {
    out.push(op);
    for (const a of args) {
      if (typeof a === "number") v(a);
      else if (a.u8 !== undefined) out.push(a.u8);
      else {
        const raw = typeof a === "string" ? te.encode(a) : a;
        if (typeof a !== "string") bin = 1;
        v(arena.length); v(raw.length);
        arena.push(...raw);
      }
    }
  }
  const f = new Uint8Array(16 + out.length + arena.length), dv = new DataView(f.buffer);
  dv.setUint32(0, 0x504f5742, true); dv.setUint16(4, 1, true); dv.setUint16(6, bin, true);
  dv.setUint32(8, out.length, true); dv.setUint32(12, arena.length, true);
  f.set(out, 16); f.set(arena, 16 + out.length);
  return f;
}

// ── In-page harness: islands written in JS over a real WebAssembly.Memory ─────────────────

const HARNESS = String.raw`
const td = new TextDecoder();
export const u8 = (n) => ({ u8: n });
export const EL = 1, TEXT = 2, SET_TEXT = 3, ATTR = 4, APPEND = 6, REMOVE = 8, BIND = 9, UNBIND = 10, CLEAR = 12, ADOPT = 13, FOCUS = 20, BLUR = 21, CMD = 27;
export const bind = (id, kind, slot) => [BIND, id, u8(kind), slot];
export const cmd = (kind, req, payload = "") => [CMD, u8(kind), req, payload];

export ${frame};

// Every /fake.wasm instance dispatches to islands[entry]: { mount, resume, event, notify, close }, each returning ops.
// Each call also grows memory, which detaches any view of the previous buffer, as a real allocation can.
export const islands = {};
export const mod = new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
const real = WebAssembly.instantiate;
WebAssembly.instantiate = async (m, imports) => {
  if (!(m instanceof WebAssembly.Module) || WebAssembly.Module.exports(m).length > 0) return real.call(WebAssembly, m, imports);
  const memory = new WebAssembly.Memory({ initial: 1 });
  const open = new Map();
  let top = 1024, last = new Uint8Array(0);
  const str = (p, n) => td.decode(new Uint8Array(memory.buffer, p, n));
  const put = (p, cap) => { if (last.length <= cap) new Uint8Array(memory.buffer, p, last.length).set(last); return last.length; };
  const emit = (ops, p, cap) => { memory.grow(1); last = ops ? frame(ops) : new Uint8Array(0); return put(p, cap); };
  return { exports: {
    memory,
    blood_alloc(n) { const p = (top + 15) & ~15; top = p + n; while (top > memory.buffer.byteLength) memory.grow(1); return p; },
    blood_free() {},
    bw_open_entry(p, n) { open.set(open.size + 1, islands[str(p, n)]); return open.size; },
    bw_mount: (h, p, c) => emit(open.get(h).mount?.(), p, c),
    bw_resume: (h, p, c) => emit(open.get(h).resume?.(), p, c),
    bw_event: (h, slot, ip, il, p, c) => emit(open.get(h).event?.(slot, str(ip, il)), p, c),
    bw_notify: (h, kind, req, ip, il, p, c) => emit(open.get(h).notify?.(kind, str(ip, il), req), p, c),
    bw_flush: (_h, p, c) => put(p, c),
    bw_close(h) { open.get(h).close?.(); },
  } };
};

export const errors = [];
addEventListener("error", (e) => errors.push(e.message));
addEventListener("unhandledrejection", (e) => errors.push(String(e.reason?.message || e.reason)));
export const warnings = [];
const warn = console.warn;
console.warn = (...a) => { warnings.push(a.join(" ")); warn(...a); };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const frameTick = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
export const div = (html = "", attrs = {}) => {
  const d = document.createElement("div");
  for (const k in attrs) d.setAttribute(k, attrs[k]);
  d.innerHTML = html;
  return d;
};
`;

// ── Server ────────────────────────────────────────────────────────────────────────────────────────────────────

const counterSsr = (count) => `<div class="counter" data-b="1"><button type="button" data-b="2"><!--b:3-->-</button><span data-b="4"><!--b:5-->${count}</span><button type="button" id="inc" data-b="6"><!--b:7-->+</button></div>`;
const page = (body, head = "") => `<!doctype html><html><head><meta charset="utf-8">${head}</head><body style="margin:0">${body}</body></html>`;
const RUNTIME = `<script type="module" src="/blood-dom.js"></script>`;
const html = (body, headers = {}) => new Response(body, { headers: { "content-type": "text/html; charset=utf-8", ...headers } });
const b64 = (f) => Buffer.from(f).toString("base64");
const liveLog = [];

function streamed(chunks, headers) {
  const enc = new TextEncoder();
  return html(new ReadableStream({
    async start(c) {
      for (const [text, wait] of chunks) { c.enqueue(enc.encode(text)); await sleep(wait); }
      c.close();
    },
  }), headers);
}

const routes = {
  "/blank": () => html(page("")),
  "/interact": () => html(page(
    `<div data-bw-island="counter" data-bw-src="/counter.wasm?delay=600" data-bw-on="interact" data-bw-state="7">${counterSsr(7)}</div>${RUNTIME}`)),
  "/slow-load": () => html(page(
    `<div data-bw-island="counter" data-bw-src="/counter.wasm?delay=600" data-bw-on="load" data-bw-state="7">${counterSsr(7)}<a id="nav" href="#changelog">changelog</a></div>${RUNTIME}`)),
  // Mirrors Document.render: the inline early-click queue, then a runtime that arrives late.
  "/early": () => html(page(
    `<div data-bw-island="early" data-bw-src="/fake.wasm?delay=500" data-bw-on="interact"><input id="a" type="checkbox" data-b="1"><svg id="b" width="40" height="40" data-b="2"><rect width="40" height="40"/></svg></div><script type="module" src="/early.js"></script><script type="module" src="/blood-dom.js?delay=400"></script>`,
    `<script>window.__bw_q=[];document.addEventListener('click',function(e){if(window.__bw_ready)return;var el=e.target&&e.target.closest&&e.target.closest('[data-bw-island]');if(el)window.__bw_q.push([el,e.target])},true)</script>`)),
  "/early.js": () => new Response(
    `import { islands, ADOPT, bind } from "/harness.js"; window.log = []; islands.early = { resume: () => [[ADOPT, 1], [ADOPT, 2], bind(1, 1, 0), bind(2, 1, 1)], event: (slot, value) => { log.push(slot + ":" + value); } };`,
    { headers: { "content-type": "text/javascript" } }),
  // Holes filled out of order by script-free templates; one template is split across network chunks.
  "/stream": (url) => {
    const async = url.searchParams.has("async") ? " async" : "";
    return streamed([
      [`<!doctype html><html><head><meta charset="utf-8"><script type="module"${async} src="/blood-dom.js"></script></head><body><div data-bw-hole="one">wait 1</div><div data-bw-hole='t"wo'>wait 2</div>\n`, 300],
      [`<template data-bw-fill="t&quot;wo"><p id="two-a">two a</p>`, 300],
      [`<p id="two-b">two b</p></template>\n`, 700],
      [`<template data-bw-fill="one"><div data-bw-hole="inner">nested</div><div data-bw-island="counter" data-bw-src="/counter.wasm" data-bw-on="load" data-bw-state="4">${counterSsr(4)}</div></template>\n<template data-bw-fill="inner"><p id="inner">inner</p></template>`, 0],
      [`</body></html>`, 0],
    ], { "content-security-policy": "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'" });
  },
  // Drops the connection after id 3; on reconnect replays id 3 (inclusive resume) before sending id 4.
  "/live": (_url, req) => {
    const last = req.headers.get("last-event-id");
    const ev = (id, ops) => `id: ${id}\nevent: bw-op\ndata: ${b64(frame(ops))}\n\n`;
    const three = ev(3, [[2, 9, "x"], [6, 1, 9]]);
    const first = [ev(1, [[12], [1, 1, "p"], [6, 0, 1]]), ev(2, [[2, 2, "ab"], [6, 1, 2]]), three];
    const next = [three, ev(4, [[2, 10, "y"], [6, 1, 10]])];
    // Id 4 again as a full remount, then a restarted session counting from 1.
    const rest = [ev(4, [[12], [1, 1, "p"], [6, 0, 1], [2, 2, "new"], [6, 1, 2]]), ev(1, [[2, 3, "1"], [6, 1, 3]]), ev(2, [[2, 4, "2"], [6, 1, 4]])];
    liveLog.push(last);
    return new Response(`retry: 50\n\n${(last === null ? first : last === "3" ? next : last === "4" ? rest : []).join("")}`,
      { headers: { "content-type": "text/event-stream" }, status: last === "2" ? 204 : 200 });
  },
};

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 30,
  async fetch(req) {
    const url = new URL(req.url);
    await sleep(Number(url.searchParams.get("delay")) || 0);
    if (url.pathname === "/blood-dom.js") return new Response(Bun.file(join(here, "blood-dom.js")), { headers: { "content-type": "text/javascript" } });
    if (url.pathname === "/harness.js") return new Response(HARNESS, { headers: { "content-type": "text/javascript" } });
    if (url.pathname === "/counter.wasm") return new Response(Bun.file(COUNTER_WASM), { headers: { "content-type": "application/wasm" } });
    if (url.pathname === "/fake.wasm") return new Response(EMPTY_WASM, { headers: { "content-type": "application/wasm" } });
    return routes[url.pathname]?.(url, req) || new Response("not found", { status: 404 });
  },
});
const base = `http://127.0.0.1:${server.port}`;

// ── Chrome over CDP ───────────────────────────────────────────────────────────────────────────────────────────

const profile = mkdtempSync(join(tmpdir(), "cdp-blood-web-"));
const chrome = Bun.spawn([CHROME, "--headless=new", "--no-sandbox", "--no-first-run", "--remote-debugging-port=0",
  `--user-data-dir=${profile}`, "--window-size=800,600", "about:blank"], { stdout: "ignore", stderr: "ignore" });

async function connect() {
  const portFile = Bun.file(join(profile, "DevToolsActivePort"));
  let port, path;
  for (let i = 0; i < 150 && !path; i++) {
    await sleep(100);
    [port, path] = (await portFile.text().catch(() => "")).split("\n");
  }
  if (!path) throw new Error("Chrome did not start");
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("CDP connection failed")); });
  let nextId = 0;
  const waiting = new Map();
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    const w = waiting.get(msg.id);
    if (!w) return;
    waiting.delete(msg.id);
    if (msg.error) w.rej(new Error(msg.error.message)); else w.res(msg.result);
  };
  return (method, params = {}, sessionId) => new Promise((res, rej) => {
    const id = ++nextId;
    waiting.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
}

async function openPage(send, path) {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const cdp = (method, params) => send(method, params, sessionId);
  await cdp("Page.enable");
  await cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  await cdp("Page.navigate", { url: base + path });
  // `fn` runs in the page with the harness exports and blood-dom.js in scope as `h` and `dom`.
  const run = async (fn, ...args) => {
    const expression = `(async () => { const h = await import("/harness.js"); const dom = await import("/blood-dom.js"); return (${fn})({ h, dom }, ...${JSON.stringify(args)}); })()`;
    return evaluate(expression);
  };
  const evaluate = async (expression) => {
    const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const mouse = (type, x, y, extra = {}) => cdp("Input.dispatchMouseEvent", { type, x, y, ...extra });
  const click = async (sel, modifiers = 0) => {
    const { x, y } = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await mouse("mousePressed", x, y, { button: "left", clickCount: 1, modifiers });
    await mouse("mouseReleased", x, y, { button: "left", clickCount: 1, modifiers });
  };
  const until = async (expression, what) => {
    for (let i = 0; i < 100; i++) {
      if (await evaluate(expression).catch(() => false)) return;
      await sleep(50);
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  await until(`location.href !== "about:blank" && document.body !== null`, path);
  return { run, evaluate, mouse, click, until, close: () => send("Target.closeTarget", { targetId }) };
}

function eq(got, want, what) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) throw new Error(`${what}: expected ${w}, got ${g}`);
}

// ── Tests ─────────────────────────────────────────────────────────────────────────────────────────────────────

const tests = [
  ["pointerenter/pointerleave fire once per bound element, not per child", "/blank", async (p) => {
    await p.run(async ({ h, dom }) => {
      const { EL, ATTR, APPEND, bind } = h;
      const names = ["card enter", "card leave", "kid enter", "kid leave"];
      window.log = [];
      h.islands.x = {
        mount: () => [
          [EL, 1, "div"], [ATTR, 1, "style", "padding:50px;width:200px"],
          [EL, 2, "div"], [ATTR, 2, "style", "height:50px"], [EL, 3, "div"], [ATTR, 3, "style", "height:50px"],
          bind(1, 13, 0), bind(1, 14, 1), bind(3, 13, 2), bind(3, 14, 3), [APPEND, 1, 2], [APPEND, 1, 3], [APPEND, 0, 1],
        ],
        event: (slot) => { log.push(names[slot]); },
      };
      await dom.mountWasm(h.mod, document.body.appendChild(h.div()), { entry: "x" });
    });
    for (const [x, y] of [[700, 500], [100, 75], [100, 125], [100, 75], [100, 20], [700, 500]]) await p.mouse("mouseMoved", x, y);
    eq(await p.evaluate("log"), ["card enter", "kid enter", "kid leave", "card leave"], "hover order");
  }],

  ["focus/blur reach the nearest bound ancestor exactly once per focus change", "/blank", async (p) => {
    const log = await p.run(async ({ h, dom }) => {
      const { EL, APPEND, bind } = h;
      const log = [];
      h.islands.x = {
        mount: () => [[EL, 1, "div"], [EL, 2, "input"], [EL, 3, "input"], [APPEND, 1, 2], [APPEND, 1, 3], [APPEND, 0, 1], bind(1, 6, 0), bind(1, 7, 1), bind(3, 6, 2)],
        event: (slot) => { log.push(["wrap focus", "wrap blur", "input 2 focus"][slot]); },
      };
      const root = document.body.appendChild(h.div());
      await dom.mountWasm(h.mod, root, { entry: "x" });
      const [a, b] = root.querySelectorAll("input");
      a.focus(); b.focus(); b.blur();
      return log;
    });
    eq(log, ["wrap focus", "wrap blur", "input 2 focus", "wrap blur"], "focus order");
  }],

  ["removing a focused <input> mid-patch keeps the patch intact and never misroutes its blur", "/blank", async (p) => {
    const r = await p.run(async ({ h, dom }) => {
      const { EL, TEXT, SET_TEXT, APPEND, REMOVE, BIND, u8, bind } = h;
      const out = {};
      for (const wrapped of [false, true]) {
        const log = [];
        let gone = false;
        h.islands.x = {
          mount: () => [[EL, 1, "div"], [EL, 2, "input"], [EL, 3, "button"], [EL, 4, "p"], [TEXT, 5, "editing"],
            bind(wrapped ? 1 : 2, 7, 0), bind(3, 1, 1), [APPEND, 1, 2], [APPEND, 1, 3], [APPEND, 4, 5], [APPEND, 1, 4], [APPEND, 0, 1]],
          event(slot) {
            log.push((gone ? "after" : "before") + " removal, slot " + slot);
            if (gone) return [[SET_TEXT, 5, "blurred"]];
            gone = true;
            // The save binding moves to slot 0, the slot the removed input's blur was using.
            return [[REMOVE, 2], ...(wrapped ? [[BIND, 1, u8(7), 1]] : []), [BIND, 3, u8(1), 0], [SET_TEXT, 5, "saved"]];
          },
        };
        const root = document.body.appendChild(h.div());
        const app = await dom.mountWasm(h.mod, root, { entry: "x" });
        root.querySelector("input").focus();
        root.querySelector("button").click();
        out[wrapped ? "wrapped" : "bare"] = { text: root.querySelector("p").textContent, inputs: root.querySelectorAll("input").length, log };
        app.close();
        root.remove();
      }
      return { ...out, errors: h.errors };
    });
    eq(r.errors, [], "page errors");
    eq(r.bare, { text: "saved", inputs: 0, log: ["before removal, slot 1"] }, "blur bound to the removed input");
    eq(r.wrapped, { text: "blurred", inputs: 0, log: ["before removal, slot 1", "after removal, slot 1"] }, "blur bound to a surviving wrapper");
  }],

  ["islands sharing one WASM instance never overwrite or detach each other's frame", "/blank", async (p) => {
    const r = await p.run(async ({ h, dom }) => {
      const { EL, TEXT, SET_TEXT, APPEND, FOCUS, bind, cmd } = h;
      const order = [];
      const bytes = (n) => Uint8Array.from({ length: 600 }, () => n);
      window.__bw_caps = { canvas2d: (_el, data) => order.push("draw " + (data.length === 600 && data.every((b) => b === data[0]) ? data[0] : "corrupt")) };
      const field = (event, notify) => ({
        mount: () => [[EL, 1, "input"], [EL, 2, "p"], [TEXT, 3, "-"], [APPEND, 2, 3], [APPEND, 0, 1], [APPEND, 0, 2], bind(1, 7, 0), bind(2, 1, 1)],
        event, notify,
      });
      const draw = (n) => cmd(17, 0, new Uint8Array([0, 0, ...bytes(n)]));
      h.islands.a = field(
        (slot) => slot === 1 ? [[FOCUS, 1], [SET_TEXT, 3, "focused a"], draw(7), cmd(16, 0, "hi\n" + "z".repeat(900)), draw(9)] : null,
        (_kind, msg) => { order.push("a got " + msg.slice(0, 2)); return [[SET_TEXT, 3, "a notified"], draw(5)]; });
      h.islands.b = field(() => { order.push("b blur"); return [[SET_TEXT, 3, "blurred b"]]; }, () => { order.push("b got hi"); });
      const ra = document.body.appendChild(h.div()), rb = document.body.appendChild(h.div());
      await dom.mountWasm("/fake.wasm", ra, { entry: "a" });
      await dom.mountWasm("/fake.wasm", rb, { entry: "b" });
      rb.querySelector("input").focus();
      ra.querySelector("p").click();
      return { a: ra.textContent, b: rb.textContent, order, errors: h.errors };
    });
    eq(r, { a: "a notified", b: "blurred b", order: ["draw 7", "draw 9", "b blur", "a got hi", "draw 5", "b got hi"], errors: [] }, "shared instance");
  }],

  ["3 rapid clicks on a delayed interact island all count (7 -> 10)", "/interact", async (p) => {
    await p.until(`window.__bw_ready === true`, "runtime");
    for (let i = 0; i < 3; i++) await p.click("#inc");
    eq(await p.evaluate(`document.querySelector("[data-bw-hydrated]") === null && document.querySelector("span").textContent`), "7", "count while booting");
    await p.until(`document.querySelector("[data-bw-hydrated]") !== null`, "hydration");
    eq(await p.evaluate(`document.querySelector("span").textContent`), "10", "count after replay");
    await p.click("#inc");
    eq(await p.evaluate(`document.querySelector("span").textContent`), "11", "live click after replay");
  }],

  ["clicks before and after the runtime loads replay in order, with modifiers and SVG targets", "/early", async (p) => {
    await p.until(`window.log !== undefined`, "early.js");
    await p.click("#b");
    eq(await p.evaluate(`[window.__bw_ready === undefined, window.__bw_q.length]`), [true, 1], "queued by the inline script");
    await p.until(`window.__bw_ready === true`, "runtime");
    await p.click("#a", 8);
    await p.click("#b");
    eq(await p.evaluate(`[document.querySelector("#a").checked, log.length]`), [false, 0], "default action held while booting");
    await p.until(`document.querySelector("[data-bw-hydrated]") !== null`, "hydration");
    eq(await p.evaluate(`log`), ["1:0,0", "0:1,0", "1:0,0"], "replay order");
  }],

  ["islands added later boot, and removed ones stop their loops and free their handles", "/blank", async (p) => {
    const r = await p.run(async ({ h }) => {
      const { EL, TEXT, SET_TEXT, APPEND, CLEAR, cmd } = h;
      const out = {};
      let ticks = 0, closes = 0;
      h.islands.loop = {
        mount: () => [[CLEAR], [EL, 1, "p"], [TEXT, 2, "0"], [APPEND, 1, 2], [APPEND, 0, 1], cmd(1, 1)],
        resume: () => [cmd(1, 1)],
        notify: () => [...(ticks++ < 0 ? [] : [[SET_TEXT, 2, String(ticks)]]), cmd(1, 1)],
        close: () => { closes++; },
      };
      const make = (attrs = {}) => h.div("ssr", { "data-bw-island": "loop", "data-bw-src": "/fake.wasm", "data-bw-on": "load", ...attrs });
      const settle = async () => { await h.sleep(150); };
      const stopped = async () => { const n = ticks; await h.sleep(150); return ticks === n; };

      const el = make(), outer = h.div();
      outer.append(h.div(), el);
      document.body.append(outer);
      await settle();
      out.booted = el.getAttribute("data-bw-hydrated") === "true" && ticks > 1;

      const other = document.body.appendChild(h.div());
      other.append(el);
      await settle();
      out.moveKeepsIt = closes === 0 && !(await stopped());

      other.remove();
      await h.sleep(20);
      out.removed = { closes, stopped: await stopped(), hydrated: el.hasAttribute("data-bw-hydrated") };

      document.body.append(el);
      await settle();
      out.putBack = { fresh: el.querySelectorAll("p").length === 1 && el.textContent !== "ssr", running: !(await stopped()) };
      el.remove();
      await h.sleep(20);
      out.closedAgain = closes;

      const slow = make({ "data-bw-src": "/fake.wasm?delay=200" });
      document.body.append(slow);
      await h.sleep(50);
      slow.remove();
      await h.sleep(300);
      out.removedWhileBooting = { stopped: await stopped(), hydrated: slow.hasAttribute("data-bw-hydrated"), untouched: slow.textContent };

      const below = make({ "data-bw-on": "visible" });
      below.style.marginTop = "5000px";
      document.body.append(below);
      await settle();
      const waited = !below.hasAttribute("data-bw-hydrated");
      below.style.marginTop = "0";
      await settle();
      out.visibleTrigger = waited && below.hasAttribute("data-bw-hydrated");
      below.remove();
      await h.sleep(20);
      out.closes = closes;
      out.errors = h.errors;
      return out;
    });
    eq(r, {
      booted: true, moveKeepsIt: true,
      removed: { closes: 1, stopped: true, hydrated: false },
      putBack: { fresh: true, running: true }, closedAgain: 2,
      removedWhileBooting: { stopped: true, hydrated: false, untouched: "ssr" },
      visibleTrigger: true, closes: 3, errors: [],
    }, "lifecycle");
  }],

  ["initIslands returns a dispose function that closes every island", "/blank", async (p) => {
    const r = await p.run(async ({ h, dom }) => {
      let closes = 0;
      h.islands.x = { resume: () => [h.cmd(1, 1)], notify: () => [h.cmd(1, 1)], close: () => { closes++; } };
      const doc = document.implementation.createHTMLDocument("");
      const attrs = { "data-bw-island": "x", "data-bw-src": "/fake.wasm", "data-bw-on": "load" };
      doc.body.append(h.div("", attrs), h.div("", attrs));
      const dispose = dom.initIslands(doc, window);
      await h.sleep(100);
      const live = doc.querySelectorAll("[data-bw-hydrated]").length;
      dispose();
      doc.body.append(h.div("", attrs));
      await h.sleep(100);
      return { live, closes, after: doc.querySelectorAll("[data-bw-hydrated]").length };
    });
    eq(r, { live: 2, closes: 2, after: 0 }, "dispose");
  }],

  ["click payload carries modifiers and button, and the handler can cancel the click", "/blank", async (p) => {
    await p.run(async ({ h, dom }) => {
      const { EL, TEXT, ATTR, APPEND, bind } = h;
      window.log = [];
      h.islands.x = {
        mount: () => [[EL, 1, "a"], [ATTR, 1, "href", "#next"], [TEXT, 2, "link"], [APPEND, 1, 2], [APPEND, 0, 1], bind(1, 1, 0)],
        event: (_slot, value) => { log.push(value); return [[25]]; },
      };
      await dom.mountWasm(h.mod, document.body.appendChild(h.div()), { entry: "x" });
    });
    // CDP modifier bits: Alt 1, Ctrl 2, Meta 4, Shift 8. Payload bits: Shift 1, Ctrl 2, Alt 4, Meta 8.
    for (const m of [0, 8, 2, 1, 4, 2 | 8]) await p.click("a", m);
    eq(await p.evaluate("log"), ["0,0", "1,0", "2,0", "4,0", "8,0", "3,0"], "click payloads");
    eq(await p.evaluate("location.hash"), "", "prevented navigation");
  }],

  ["a hydration mismatch warns once and names the island; matching markup stays silent", "/blank", async (p) => {
    const r = await p.run(async ({ h, dom }) => {
      const { ADOPT, SET_TEXT } = h;
      h.islands.bad = { resume: () => [1, 2, 3, 4, 5, 6, 7, 8].map((id) => [ADOPT, id]) };
      await dom.mountWasm(h.mod, document.body.appendChild(h.div('<p data-b="1"></p>', { "data-bw-island": "cart" })), { entry: "bad", resume: true });
      const bad = h.warnings.splice(0);
      // Text in raw-text elements cannot carry a marker but is still adopted.
      h.islands.good = { resume: () => [[ADOPT, 1], [ADOPT, 2], [ADOPT, 3], [ADOPT, 4], [ADOPT, 5], [ADOPT, 6], [SET_TEXT, 3, "Uno"], [SET_TEXT, 6, "typed"]] };
      const root = document.body.appendChild(h.div('<select data-b="1"><option data-b="2">One</option></select><b data-b="4"></b><textarea data-b="5"></textarea>'));
      await dom.mountWasm(h.mod, root, { entry: "good", resume: true });
      return { bad, good: h.warnings, option: root.querySelector("option").text, area: root.querySelector("textarea").value };
    });
    eq(r.bad.length, 1, "number of warnings");
    for (const part of ['"cart"', "7 id(s)", "2, 3, 4, 5, 6, …"]) if (!r.bad[0].includes(part)) throw new Error(`warning lacks ${part}: ${r.bad[0]}`);
    eq([r.good, r.option, r.area], [[], "Uno", "typed"], "matching markup");
  }],

  ["a replaced GPU <canvas> reports context lost then restored, and the old canvas goes quiet", "/blank", async (p) => {
    const r = await p.run(async ({ h, dom }) => {
      const { EL, ATTR, APPEND, REMOVE, bind, cmd } = h;
      const log = [], hooks = [];
      window.__bw_caps = { gpu: (el, _data, onContext) => { hooks.push(onContext); log.push("draw " + el.dataset.n); } };
      const canvas = (id) => [[EL, id, "canvas"], [ATTR, id, "id", "cv"], [ATTR, id, "data-n", String(id)], [APPEND, 0, id]];
      const draw = cmd(18, 0, new Uint8Array([3, 0, 35, 99, 118, 1, 2, 3]));
      let step = 0;
      h.islands.x = {
        mount: () => [[EL, 1, "button"], bind(1, 1, 0), [APPEND, 0, 1], ...canvas(2), draw],
        event: () => ++step === 1 ? [draw] : [[REMOVE, 2], ...canvas(3), draw],
        notify: (kind, value) => { log.push(kind + "=" + value); return value === "0" ? [draw] : null; },
      };
      const root = document.body.appendChild(h.div());
      await dom.mountWasm(h.mod, root, { entry: "x" });
      root.querySelector("button").click();
      root.querySelector("button").click();
      hooks[0](true);
      hooks.at(-1)(true);
      return { log, errors: h.errors };
    });
    eq(r, { log: ["draw 2", "draw 2", "draw 3", "16=1", "16=0", "draw 3", "16=1"], errors: [] }, "canvas remount");
  }],

  ...["", "?async"].map((q) => [`strict-CSP streaming fills holes with no inline script${q ? " while the page is still loading" : ""}`, `/stream${q}`, async (p) => {
    if (q) {
      await p.until(`document.querySelector("#two-b") !== null`, "first fill");
      eq(await p.evaluate(`[document.readyState, document.querySelector("#two-a") !== null, document.querySelector("#inner")]`), ["loading", true, null], "progressive fill");
    }
    await p.until(`document.readyState === "complete" && document.querySelector("[data-bw-hydrated]") !== null`, "stream end");
    const r = await p.evaluate(`({
      inline: [...document.scripts].filter((s) => !s.src).length,
      left: document.querySelectorAll("[data-bw-hole],template").length,
      text: ["#two-a", "#two-b", "#inner", "[data-bw-island] span"].map((s) => document.querySelector(s)?.textContent),
      early: document.querySelector("#two-a").closest("template") === null,
    })`);
    eq(r, { inline: 0, left: 0, text: ["two a", "two b", "inner", "4"], early: true }, "streamed page");
  }]),

  ["comment-marker SSR text is adopted: SVG, adjacent and empty text", "/blank", async (p) => {
    const r = await p.run(async ({ h, dom }) => {
      const { ADOPT, SET_TEXT } = h;
      const root = document.body.appendChild(h.div(
        '<p data-b="1"><!--b:2-->ab<!--b:3-->cd<!--b:4--><b data-b="5"><!--b:6--></b></p>' +
        '<svg data-b="7" viewBox="0 0 9 9"><text data-b="8"><!--b:9-->svg<!--b:10--></text></svg>'));
      const t = root.querySelector("text"), kept = [root.querySelector("p").childNodes[1], t.childNodes[1]];
      h.islands.x = { resume: () => Array.from({ length: 10 }, (_, i) => [ADOPT, i + 1]) };
      const app = await dom.mountWasm(h.mod, root, { entry: "x", resume: true });
      const node = (id) => app.host.nodes.get(id);
      const same = node(2) === kept[0] && node(9) === kept[1];
      const before = root.textContent;
      app.host.apply(h.frame([2, 3, 4, 6, 9, 10].map((id) => [SET_TEXT, id, "[" + id + "]"])));
      return { same, before, p: root.querySelector("p").innerHTML, svg: t.innerHTML, ns: t.namespaceURI, warnings: h.warnings };
    });
    eq(r, {
      same: true, before: "abcdsvg", p: '[2][3][4]<b data-b="5">[6]</b>', svg: "[9][10]",
      ns: "http://www.w3.org/2000/svg", warnings: [],
    }, "adoption");
  }],

  ["connectLive skips replayed patches but accepts remounts and restarted sessions", "/blank", async (p) => {
    await p.run(async ({ h, dom }) => {
      window.root = document.body.appendChild(h.div());
      window.seen = [];
      new MutationObserver(() => { if (seen.at(-1) !== root.textContent) seen.push(root.textContent); }).observe(root, { childList: true, subtree: true });
      window.live = dom.connectLive("/live", "/live-event", root);
    });
    await p.until(`root.textContent === "new12"`, "live frames").catch(async () => { throw new Error(`live text: ${JSON.stringify(await p.evaluate("seen"))}`); });
    eq(await p.evaluate(`seen.includes("abxy") && !seen.some((s) => s.includes("xx"))`), true, "replayed id 3 applied once");
    eq(liveLog.slice(0, 3), [null, "3", "4"], "Last-Event-ID");
    await p.evaluate("live.close()");
  }],

  ["slow-loading data-bw-on=load island replays button clicks and lets plain links navigate", "/slow-load", async (p) => {
    await p.until(`window.__bw_ready === true`, "runtime");
    await p.click("#inc");
    await p.click("#nav");
    eq(await p.evaluate(`[document.querySelector("[data-bw-hydrated]") === null, document.querySelector("span").textContent, location.hash]`), [true, "7", "#changelog"], "while loading");
    await p.until(`document.querySelector("[data-bw-hydrated]") !== null`, "hydration");
    eq(await p.evaluate(`document.querySelector("span").textContent`), "8", "replayed click after hydration");
  }],

  ["OP_DEF_TEMPLATE, OP_DEF_SLOTS, and OP_SPAWN_SLOTS clone subtrees, bind slot paths, and survive CLEAR_ROOT", "/blank", async (p) => {
    const r = await p.run(async ({ h, dom }) => {
      const { SET_TEXT, APPEND, CLEAR, u8 } = h;
      const root = document.body.appendChild(h.div());
      const host = dom.createHost(root, () => {});
      host.apply(h.frame([
        [28, 1, '<li class="row"><span>a</span><b><i>x</i></b></li>'],
        [32, 1, u8(1), 2, u8(1), 0, u8(2), 1, 0],
        [34, 1, 0, 10, u8(0), u8(0)],
        [SET_TEXT, 11, "one"],
        [SET_TEXT, 12, "1"],
        [APPEND, 0, 10],
        [34, 1, 0, 20, u8(0), u8(0)],
        [SET_TEXT, 21, "two"],
        [APPEND, 0, 20],
      ]));
      const first = root.innerHTML;
      const distinct = host.nodes.get(10) !== host.nodes.get(20);
      host.apply(h.frame([
        [CLEAR],
        [34, 1, 0, 30, u8(0), u8(0)],
        [SET_TEXT, 31, "three"],
        [APPEND, 0, 30],
      ]));
      const afterClear = root.innerHTML;
      return { first, distinct, afterClear, errors: h.errors };
    });
    eq(r, {
      first: '<li class="row"><span>one</span><b><i>1</i></b></li><li class="row"><span>two</span><b><i>x</i></b></li>',
      distinct: true,
      afterClear: '<li class="row"><span>three</span><b><i>x</i></b></li>',
      errors: [],
    }, "template cloning");
  }],

  ["data-bw-hook lifecycle, CMD_PORT (onPort + bw-port CustomEvent), and HOST_PORT push", "/blank", async (p) => {
    const r = await p.run(async ({ h, dom }) => {
      const { EL, ATTR, APPEND, REMOVE, cmd } = h;
      const log = [];
      window.__bw_hooks = {
        widget: {
          mounted(el, ctx) {
            el.addEventListener("bw-port", (e) => log.push("ev:" + e.detail));
            log.push("mount:" + el.dataset.v);
            ctx.push("hi", "42");
          },
          updated(el) { log.push("update:" + el.dataset.v); },
          onPort(_el, data) { log.push("port:" + data); },
          destroyed() { log.push("destroy"); },
        },
      };
      h.islands.x = {
        mount: () => [
          [EL, 1, "div"], [ATTR, 1, "id", "w1"], [ATTR, 1, "data-v", "1"], [ATTR, 1, "data-bw-hook", "widget"],
          [APPEND, 0, 1],
          cmd(30, 0, "w1\nhello"),
        ],
        notify: (kind, payload) => {
          log.push(`notify:${kind}:${payload.replace(/\n/g, "|")}`);
          return [[ATTR, 1, "data-v", "2"]];
        },
      };
      const root = document.body.appendChild(h.div());
      const app = await dom.mountWasm(h.mod, root, { entry: "x" });
      app.host.apply(h.frame([[REMOVE, 1]]));
      app.close();
      return { log, errors: h.errors };
    });
    eq(r, {
      log: ["mount:1", "port:hello", "ev:hello", "notify:20:w1|hi|42", "update:2", "destroy"],
      errors: [],
    }, "hook + port");
  }],

  ["OP_CLONE_SEQ assigns pre-order dids, updates text, fires click, and OP_CLEAR_CHILDREN clears rows", "/blank", async (p) => {
    const r = await p.run(async ({ h, dom }) => {
      const { EL, SET_TEXT, APPEND, bind } = h;
      const root = document.body.appendChild(h.div());
      const clicks = [];
      const host = dom.createHost(root, (slot, kind) => clicks.push([slot, kind]));
      // Template: <tr>(0) <td class="a">(1) " "(2) <td>(3) <a>(4) " "(5)
      host.apply(h.frame([
        [EL, 1, "table"],
        [EL, 2, "tbody"],
        [APPEND, 1, 2],
        [APPEND, 0, 1],
        [28, 1, '<tr><td class="a"> </td><td><a> </a></td></tr>'],
        [31, 1, 10],
        [SET_TEXT, 12, "1"],
        [SET_TEXT, 15, "alpha"],
        bind(14, 1, 101),
        [APPEND, 2, 10],
        [31, 1, 20],
        [SET_TEXT, 22, "2"],
        [SET_TEXT, 25, "beta"],
        bind(24, 1, 102),
        [APPEND, 2, 20],
      ]));
      const tbody = host.nodes.get(2);
      const a1 = host.nodes.get(14);
      const a2 = host.nodes.get(24);
      const tags = [10, 11, 12, 13, 14, 15].map((id) => host.nodes.get(id)?.nodeName);
      const beforeHtml = tbody.innerHTML;
      a1.click();
      a2.click();
      host.apply(h.frame([[30, 2]]));
      const afterHtml = tbody.innerHTML;
      const leaked = [10, 11, 12, 13, 14, 15, 20, 21, 22, 23, 24, 25].filter((id) => host.nodes.has(id));
      return {
        tags,
        beforeHtml,
        clicks,
        afterHtml,
        leaked,
        keptTbody: host.nodes.get(2) === tbody,
        staleSlot: host.slotOf(a1, 1) === undefined,
        errors: h.errors,
      };
    });
    eq(r, {
      tags: ["TR", "TD", "#text", "TD", "A", "#text"],
      beforeHtml: '<tr><td class="a">1</td><td><a>alpha</a></td></tr><tr><td class="a">2</td><td><a>beta</a></td></tr>',
      clicks: [[101, 1], [102, 1]],
      afterHtml: "",
      leaked: [],
      keptTbody: true,
      staleSlot: true,
      errors: [],
    }, "OP_CLONE_SEQ + OP_CLEAR_CHILDREN");
  }],

  ["OP_DEF_SLOTS and OP_SPAWN_SLOTS spawn 3 tr rows in 3 ops, register only dynamic slots, and fast-drop via __bspan", "/blank", async (p) => {
    const r = await p.run(async ({ h, dom }) => {
      const { EL, APPEND, u8 } = h;
      const root = document.body.appendChild(h.div());
      const clicks = [];
      const host = dom.createHost(root, (slot, kind) => clicks.push([slot, kind]));
      const tpl = '<tr><td class="col-id"> </td><td class="col-lbl"><a class="lbl"> </a></td><td class="col-rm"><a class="rm"><span class="icon"></span></a></td><td class="col-pad"></td></tr>';
      host.apply(h.frame([
        [EL, 1, "table"],
        [EL, 2, "tbody"],
        [APPEND, 1, 2],
        [APPEND, 0, 1],
        [28, 1, tpl],
        // flags=1 (leaf), 4 descendant slots: [0,0], [1,0], [1,0,0], [2,0]
        [32, 1, u8(1), 4, u8(2), 0, 0, u8(2), 1, 0, u8(3), 1, 0, 0, u8(2), 2, 0],
      ]));
      const spawnRow = (base, idText, label, selSlot, rmSlot) => [
        34, 1, 3, base,
        u8(2), u8(1), idText, u8(3), label,
        u8(2), u8(2), u8(1), selSlot, u8(4), u8(1), rmSlot,
      ];
      const ops = host.apply(h.frame([
        spawnRow(10, "1", "one", 101, 201),
        spawnRow(15, "2", "two", 102, 202),
        spawnRow(20, "3", "three", 103, 203),
      ]));
      const tbody = host.nodes.get(2);
      const beforeHtml = tbody.innerHTML;
      const bspans = [10, 15, 20].map((id) => host.nodes.get(id).__bspan);
      const registeredIds = [...host.nodes.keys()].sort((a, b) => a - b);
      const tags = [10, 11, 12, 13, 14].map((id) => host.nodes.get(id)?.nodeName);
      const staticBids = [...tbody.querySelectorAll("td, span")].map((el) => el.__bid);
      const noBlAlloc = [12, 14, 17, 19, 22, 24].every((id) => {
        const el = host.nodes.get(id);
        return el.__bk === 1 && el.__bl === undefined;
      });
      for (const base of [10, 15, 20]) {
        host.nodes.get(base + 2).click();
        host.nodes.get(base + 4).querySelector("span.icon").click();
      }
      const clicksBefore = clicks.slice();
      const firstLbl = host.nodes.get(12);
      const firstRm = host.nodes.get(14);
      host.apply(h.frame([[30, 2]]));
      const afterHtml = tbody.innerHTML;
      const leaked = [];
      for (let id = 10; id <= 24; id++) if (host.nodes.has(id)) leaked.push(id);
      // Even if a detached node is clicked (or re-inserted manually), stale bindings must not fire.
      firstLbl.click();
      root.appendChild(firstLbl);
      firstLbl.click();
      firstLbl.remove();
      return {
        ops,
        bspans,
        registeredIds,
        tags,
        beforeHtml,
        staticUnregistered: staticBids.length === 15 && staticBids.every((v) => v === undefined),
        noBlAlloc,
        clicksBefore,
        clicksAfter: clicks,
        afterHtml,
        leaked,
        keptTbody: host.nodes.get(2) === tbody,
        staleSlots: host.slotOf(firstLbl, 1) === undefined && host.slotOf(firstRm, 1) === undefined,
        errors: h.errors,
      };
    });
    const row = (id, lbl) => `<tr><td class="col-id">${id}</td><td class="col-lbl"><a class="lbl">${lbl}</a></td><td class="col-rm"><a class="rm"><span class="icon"></span></a></td><td class="col-pad"></td></tr>`;
    eq(r, {
      ops: 3,
      bspans: [4, 4, 4],
      registeredIds: [0, 1, 2, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24],
      tags: ["TR", "#text", "A", "#text", "A"],
      beforeHtml: row("1", "one") + row("2", "two") + row("3", "three"),
      staticUnregistered: true,
      noBlAlloc: true,
      clicksBefore: [[101, 1], [201, 1], [102, 1], [202, 1], [103, 1], [203, 1]],
      clicksAfter: [[101, 1], [201, 1], [102, 1], [202, 1], [103, 1], [203, 1]],
      afterHtml: "",
      leaked: [],
      keptTbody: true,
      staleSlots: true,
      errors: [],
    }, "OP_DEF_SLOTS + OP_SPAWN_SLOTS + __bspan");
  }],

  ["MutationObserver skips normal blood-dom rows and still wires nested data-bw-island", "/blank", async (p) => {
    const r = await p.run(async ({ h, dom }) => {
      const { EL, ATTR, APPEND, TEXT } = h;
      let mounted = 0;
      h.islands.nested = {
        mount: () => { mounted++; return [[EL, 1, "span"], [TEXT, 2, "ok"], [APPEND, 1, 2], [APPEND, 0, 1]]; },
        resume: () => { mounted++; return []; },
      };
      const root = document.body.appendChild(h.div());
      const host = dom.createHost(root, () => {});
      await h.sleep(10);

      const origQsa = Element.prototype.querySelectorAll;
      let rowScans = 0;
      Element.prototype.querySelectorAll = function (sel) {
        if (sel === "[data-bw-island]" && this.__bid !== undefined) rowScans++;
        return origQsa.call(this, sel);
      };
      try {
        host.apply(h.frame([
          [EL, 1, "div"], [ATTR, 1, "class", "row"], [APPEND, 0, 1],
          [EL, 2, "div"], [ATTR, 2, "class", "row"], [APPEND, 0, 2],
        ]));
        await h.sleep(20);
        const scansBefore = rowScans;

        host.apply(h.frame([
          [EL, 3, "div"],
          [ATTR, 3, "data-bw-island", "nested"],
          [ATTR, 3, "data-bw-src", "/fake.wasm"],
          [ATTR, 3, "data-bw-on", "load"],
          [APPEND, 0, 3],
        ]));
        await h.sleep(150);
        const nested = host.nodes.get(3);
        return {
          scansBefore,
          hydrated: nested.getAttribute("data-bw-hydrated") === "true",
          mounted,
          errors: h.errors,
        };
      } finally {
        Element.prototype.querySelectorAll = origQsa;
      }
    });
    eq(r, { scansBefore: 0, hydrated: true, mounted: 1, errors: [] }, "MutationObserver nested island");
  }],

  ["on_scroll fires only for the scrolling element, not an ancestor scroller", "/blank", async (p) => {
    const r = await p.run(async ({ h, dom }) => {
      const { ADOPT, bind } = h;
      const root = document.body.appendChild(h.div(
        '<div id="outer" data-b="1" style="height:60px;overflow:auto"><div id="inner" data-b="2" style="height:40px;overflow:auto"><div style="height:200px"></div></div><div style="height:200px"></div></div>'));
      const got = [];
      const host = dom.createHost(root, (slot, kind) => got.push([slot, kind]));
      host.apply(h.frame([[ADOPT, 1], [ADOPT, 2], bind(1, 17, 0)]));
      root.querySelector("#inner").scrollTop = 30;
      await h.frameTick();
      const afterInner = got.slice();
      root.querySelector("#outer").scrollTop = 20;
      await h.frameTick();
      return { afterInner, afterOuter: got, errors: h.errors };
    });
    eq(r, { afterInner: [], afterOuter: [[0, 17]], errors: [] }, "scroll target-only");
  }],
];

let failed = 0;
try {
  const send = await connect();
  console.log(`=== ${(await send("Browser.getVersion")).product} ===`);
  for (const [name, path, fn] of tests) {
    const p = await openPage(send, path);
    try {
      await fn(p);
      console.log(`PASS ${name}`);
    } catch (err) {
      failed++;
      console.log(`FAIL ${name}\n     ${err.message}`);
    } finally {
      await p.close();
    }
  }
  await send("Browser.close").catch(() => {});
} finally {
  chrome.kill();
  await chrome.exited;
  server.stop(true);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(failed ? `${failed} of ${tests.length} browser tests failed` : `All ${tests.length} browser tests passed`);
process.exit(failed ? 1 : 0);