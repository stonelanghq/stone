// Fast zero-dependency unit tests for the blood-web v4 JS runtime (blood-net.js, blood-core.js).
import assert from "node:assert/strict";
import { createNet } from "./blood-net.js";
import { emitTrace, isTracing, loadWasmInstance, mountIsland } from "./blood-core.js";

// 1. emitTrace is gated behind window.__bwTrace and skips lazy payload factories when off.
{
  const events = [];
  globalThis.window = {
    __bwTrace: false,
    dispatchEvent(ev) { events.push(ev); },
    addEventListener() {},
    removeEventListener() {},
  };
  let called = 0;
  assert.equal(isTracing(), false);
  emitTrace("sse", () => { called++; return { name: "delta" }; });
  assert.equal(called, 0);
  assert.equal(events.length, 0);

  globalThis.window.__bwTrace = true;
  assert.equal(isTracing(), true);
  emitTrace("sse", () => { called++; return { name: "delta" }; });
  assert.equal(called, 1);
  assert.equal(events.length, 1);
  assert.equal(events[0].detail.kind, "sse");
  assert.equal(events[0].detail.name, "delta");
}

// 2. loadWasmInstance omits cache: "no-store" by default and passes it when opts.noStore is true.
{
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url, init });
    return { ok: false, status: 404 };
  };
  await assert.rejects(() => loadWasmInstance("/a.wasm"), /HTTP 404/);
  await assert.rejects(() => loadWasmInstance("/b.wasm", { noStore: true }), /HTTP 404/);
  assert.equal(seen[0].init, undefined);
  assert.deepEqual(seen[1].init, { cache: "no-store" });
}

// 3. blood-net: concurrent POSTs sharing a key do NOT abort each other; GETs are latest-wins.
{
  const calls = [];
  globalThis.fetch = (url, init) => new Promise((resolve, reject) => {
    const entry = { url, method: init.method, headers: init.headers, aborted: false, resolve };
    init.signal.addEventListener("abort", () => {
      entry.aborted = true;
      const err = new Error("aborted");
      err.name = "AbortError";
      reject(err);
    });
    calls.push(entry);
  });
  const replies = [];
  const net = createNet({
    isCurrentGen: () => true,
    sendFetch: (key, ok, status) => replies.push({ key, ok, status }),
    sendLoad: (key, ok, status) => replies.push({ key, ok, status }),
    sendSse() {},
    sendTimer() {},
    sendRoute() {},
  }, () => {});

  const p1 = net.runFetch(0, "create", "POST", "/api/todos", "", new Uint8Array(0), [["Content-Type", "application/json"], ["X-Req", "1"]], 1);
  const p2 = net.runFetch(0, "create", "POST", "/api/todos", "application/json", new Uint8Array([2]), [], 1);
  assert.equal(calls[0].aborted, false);
  assert.equal(calls[1].aborted, false);
  assert.equal(calls[0].headers["Content-Type"], "application/json");
  assert.equal(calls[0].headers["X-Req"], "1");
  calls[0].resolve({ status: 201, arrayBuffer: async () => new ArrayBuffer(0) });
  calls[1].resolve({ status: 201, arrayBuffer: async () => new ArrayBuffer(0) });
  await Promise.all([p1, p2]);
  assert.equal(replies.length, 2);

  const g1 = net.runFetch(1, "meta", "GET", "/api/meta", "", new Uint8Array(0), [], 1);
  const g2 = net.runFetch(1, "meta", "GET", "/api/meta", "", new Uint8Array(0), [], 1);
  assert.equal(calls[2].aborted, true);
  assert.equal(calls[3].aborted, false);
  calls[3].resolve({ status: 200, arrayBuffer: async () => new ArrayBuffer(0) });
  await Promise.all([g1, g2]);
  assert.equal(replies.length, 3);
}

// 4. blood-net: openSse subscribes only to requested event names (defaulting to ["message"]).
{
  const sources = [];
  globalThis.EventSource = class {
    constructor(url) { this.url = url; this.listeners = new Map(); sources.push(this); }
    addEventListener(name, fn) { this.listeners.set(name, fn); }
    close() { this.closed = true; }
  };
  const got = [];
  const net = createNet({
    isCurrentGen: () => true,
    sendSse: (key, tag, id, name, data) => got.push({ key, tag, id, name, data }),
  }, () => {});

  net.openSse("s1", "/e1", [], 1);
  assert.deepEqual([...sources[0].listeners.keys()].sort(), ["error", "message", "open"]);

  net.openSse("s2", "/e2", ["delta", "done", "delta"], 1);
  assert.deepEqual([...sources[1].listeners.keys()].sort(), ["delta", "done", "error", "open"]);
  assert.equal(sources[1].listeners.has("todo"), false);
  sources[1].listeners.get("delta")({ lastEventId: "7", data: "hi" });
  assert.deepEqual(got, [{ key: "s2", tag: 1, id: "7", name: "delta", data: "hi" }]);
  net.stopAll();
  assert.equal(sources[0].closed, true);
  assert.equal(sources[1].closed, true);
}

// 5. blood-net: setShortcuts filters synchronously, respects prevent/ignore_inputs/repeat/keyup/IME, and cleans up.
{
  const winListeners = new Map();
  globalThis.window = {
    __bwTrace: false,
    dispatchEvent() {},
    addEventListener(name, fn) { winListeners.set(name, fn); },
    removeEventListener(name, fn) { if (winListeners.get(name) === fn) winListeners.delete(name); },
  };
  const fired = [];
  const net = createNet({
    isCurrentGen: (g) => g === 1,
    sendShortcut: (id, e) => fired.push({ id, key: e.key }),
  }, () => {});

  // "/" -> prevent (16) | ignore_inputs (32) = 48
  // "k" -> meta (8) | prevent (16) = 24 (allowed inside inputs)
  // "Escape" -> keyup (128) = 128 (no prevent, allowed inside inputs)
  net.setShortcuts([
    { id: "find", key: "/", flags: 48 },
    { id: "pal", key: "k", flags: 24 },
    { id: "esc", key: "Escape", flags: 128 },
  ], 1);
  assert.equal(winListeners.has("keydown"), true);
  assert.equal(winListeners.has("keyup"), true);

  const mkEv = (over) => {
    let prevented = false;
    return {
      key: "", shiftKey: false, ctrlKey: false, altKey: false, metaKey: false,
      repeat: false, isComposing: false, keyCode: 0,
      target: { nodeType: 1, tagName: "DIV", isContentEditable: false },
      preventDefault() { prevented = true; },
      get prevented() { return prevented; },
      ...over,
    };
  };

  // Ignored while typing in INPUT
  const eIn = mkEv({ key: "/", target: { nodeType: 1, tagName: "INPUT" } });
  winListeners.get("keydown")(eIn);
  assert.equal(eIn.prevented, false);
  assert.equal(fired.length, 0);

  // Ignored during IME composition (isComposing or keyCode 229)
  winListeners.get("keydown")(mkEv({ key: "/", isComposing: true }));
  winListeners.get("keydown")(mkEv({ key: "/", keyCode: 229 }));
  assert.equal(fired.length, 0);

  // Ignored on repeat when repeat flag is off
  winListeners.get("keydown")(mkEv({ key: "/", repeat: true }));
  assert.equal(fired.length, 0);

  // Fires and calls preventDefault synchronously outside inputs
  const eOk = mkEv({ key: "/" });
  winListeners.get("keydown")(eOk);
  assert.equal(eOk.prevented, true);
  assert.deepEqual(fired, [{ id: "find", key: "/" }]);

  // Cmd+K fires even inside INPUT, case-insensitive
  const ePal = mkEv({ key: "K", metaKey: true, target: { nodeType: 1, tagName: "INPUT" } });
  winListeners.get("keydown")(ePal);
  assert.equal(ePal.prevented, true);
  assert.equal(fired.length, 2);

  // keyup shortcut fires on keyup without preventDefault
  const eEsc = mkEv({ key: "Escape" });
  winListeners.get("keyup")(eEsc);
  assert.equal(eEsc.prevented, false);
  assert.equal(fired.length, 3);

  // stopAll removes both listeners
  net.stopAll();
  assert.equal(winListeners.size, 0);
}

// 6. blood-core: delegated events (single/multi, stop/prevent, compositionend) and dropSubtree cleanup.
{
  const te = new TextEncoder();
  class FakeEl {
    constructor(tag, type = 1) {
      this.tagName = tag.toUpperCase();
      this.nodeType = type;
      this.className = "";
      this.childNodes = [];
      this.parentNode = null;
      this.attrs = new Map();
      this.listeners = new Map();
      this.nodeValue = "";
      this.value = "";
    }
    get firstChild() { return this.childNodes[0] || null; }
    get nextSibling() {
      if (!this.parentNode) return null;
      const i = this.parentNode.childNodes.indexOf(this);
      return i >= 0 ? (this.parentNode.childNodes[i + 1] || null) : null;
    }
    appendChild(c) { c.parentNode = this; this.childNodes.push(c); return c; }
    removeChild(c) {
      const i = this.childNodes.indexOf(c);
      if (i >= 0) this.childNodes.splice(i, 1);
      c.parentNode = null;
    }
    setAttribute(k, v) { this.attrs.set(k, v); }
    removeAttribute(k) { this.attrs.delete(k); }
    addEventListener(n, fn) { this.listeners.set(n, fn); }
    removeEventListener(n, fn) { if (this.listeners.get(n) === fn) this.listeners.delete(n); }
    set textContent(v) { this.childNodes = []; this.nodeValue = v; }
  }
  const origDoc = globalThis.document;
  globalThis.document = {
    createElement: (t) => new FakeEl(t, 1),
    createTextNode: (s) => { const n = new FakeEl("#text", 3); n.nodeValue = s; return n; },
  };
  function mkPatch(epoch, count, body, strArena = "", bins = new Uint8Array(0)) {
    const sb = te.encode(strArena);
    const out = new Uint8Array(24 + body.length + sb.length + bins.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, 0x504f5742, true);
    dv.setUint16(4, 4, true);
    dv.setUint16(6, 1, true); // FLAG_UTF16_OFFSETS
    dv.setUint32(8, epoch, true);
    dv.setUint32(12, count, true);
    dv.setUint32(16, body.length, true);
    dv.setUint32(20, sb.length, true);
    out.set(body, 24);
    out.set(sb, 24 + body.length);
    out.set(bins, 24 + body.length + sb.length);
    return out;
  }
  const bytes = [];
  let arena = "";
  const u8 = (v) => bytes.push(v & 255);
  const u16 = (v) => { u8(v); u8(v >> 8); };
  const u32 = (v) => { u8(v); u8(v >> 8); u8(v >> 16); u8(v >> 24); };
  const u64 = (v) => { u32(v); u32(0); };
  const v32 = (v) => { while (v >= 128) { u8((v & 127) | 128); v >>>= 7; } u8(v); };
  const str = (s) => { const off = arena.length; arena += s; v32(off); v32(s.length); };
  const mkValuePatch = (val) => {
    u8(10); u32(3); v32(0); v32(5); v32(5); v32(val.length);
    return mkPatch(2, 1, new Uint8Array(bytes.splice(0)), `value${val}`);
  };
  const valuePatch = mkValuePatch("NIHON");
  // 1: div (h=1, click id=10 + input id=11), 2: button (h=2, click id=20, flags=3 prevent|stop), 3: input (h=3, input id=30)
  u8(1); u32(1); str("div"); u64(101);
  u8(8); u32(1); str("class"); str("box");
  u8(12); u32(1); u16(2); u8(1); u8(0); u64(10); u8(12); u8(0); u64(11);
  u8(1); u32(2); str("button"); u64(0);
  u8(12); u32(2); u16(1); u8(1); u8(3); u64(20);
  u8(4); u32(1); u32(2);
  u8(1); u32(3); str("input"); u64(103);
  u8(12); u32(3); u16(1); u8(12); u8(0); u64(30);
  u8(4); u32(1); u32(3);
  u8(4); u32(0); u32(1);
  const mountPatch = mkPatch(1, 10, new Uint8Array(bytes.splice(0)), arena);
  const rmPatch = mkPatch(2, 1, new Uint8Array([6, 1, 0, 0, 0]));

  const events = [];
  let nextReply = new Uint8Array(0);
  const rt = {
    wasmBytes: 0,
    call(op, _id, input) {
      if (op === 3) return mountPatch;
      if (op === 2) {
        const dv = new DataView(input.buffer, input.byteOffset, input.byteLength);
        const rec = { ev: input[5], hid: Number(dv.getBigUint64(6, true)) };
        if (rec.ev === 12) { // InputEv: str value, bool checked, bool composing
          const n = dv.getUint32(18, true);
          rec.value = new TextDecoder().decode(input.subarray(22, 22 + n));
          rec.composing = input[23 + n] === 1;
        }
        events.push(rec);
        const r = nextReply;
        nextReply = new Uint8Array(0);
        return r;
      }
      return new Uint8Array(0);
    },
  };
  try {
    const root = new FakeEl("div");
    const inst = mountIsland(root, rt, 1, "t");
    const div = root.childNodes[0];
    const btn = div.childNodes[0];
    const inp = div.childNodes[1];
    assert.equal(div.className, "box");
    // Only root holds listeners; children hold zero.
    assert.equal(btn.listeners.size, 0);
    assert.equal(inp.listeners.size, 0);

    // Click button with prevent|stop: does NOT bubble to div (id=10).
    let prev = false, stop = false;
    root.listeners.get("click")({ target: btn, preventDefault() { prev = true; }, stopPropagation() { stop = true; } });
    assert.equal(prev, true);
    assert.equal(stop, true);
    assert.deepEqual(events, [{ ev: 1, hid: 20 }]);

    // Input handlers on the input and its ancestors both get the edited control's value and composing flag.
    const fire = (name, props) => root.listeners.get(name)({ target: inp, ...props });
    const take = () => events.splice(0);
    const both = (value, composing) => [{ ev: 12, hid: 30, value, composing }, { ev: 12, hid: 11, value, composing }];
    take();
    fire("compositionstart");
    assert.equal(inp._bwComposing, true);
    inp.value = "に";
    fire("input", { isComposing: true, inputType: "insertCompositionText" });
    assert.deepEqual(take(), both("に", true));
    inp.value = "日本";
    fire("compositionend");
    assert.equal(inp._bwComposing, false);
    assert.deepEqual(take(), both("日本", false));

    // Firefox's trailing input repeats the commit and is dropped once, even after the app rewrote the value.
    const trailing = { isComposing: false, inputType: "insertCompositionText" };
    fire("input", trailing);
    assert.deepEqual(take(), []);
    fire("input", trailing);
    assert.deepEqual(take(), both("日本", false));
    inp.value = "nihon";
    fire("compositionstart");
    nextReply = valuePatch;
    fire("compositionend");
    assert.equal(inp.value, "NIHON");
    assert.deepEqual(take(), [both("nihon", false)[0], both("NIHON", false)[1]]);
    fire("input", trailing);
    assert.deepEqual(take(), []);

    // A value write during composition waits for compositionend, when WASM may see no change and send no patch.
    const composeHeld = () => {
      fire("compositionstart");
      inp.value = "nihon";
      nextReply = valuePatch;
      fire("input", { isComposing: true, inputType: "insertCompositionText" });
      assert.equal(inp.value, "nihon");
      take();
    };
    composeHeld();
    fire("compositionend");
    assert.equal(inp.value, "NIHON");
    assert.deepEqual(take(), both("nihon", false));
    fire("input", trailing);
    assert.deepEqual(take(), []);

    // A newer write on compositionend replaces the held one, even when the DOM already has that value.
    for (const newer of ["Nihon", "nihon"]) {
      composeHeld();
      nextReply = mkValuePatch(newer);
      fire("compositionend");
      assert.equal(inp.value, newer);
      take();
      fire("input", trailing);
      assert.deepEqual(take(), []);
    }

    // A held write does not leak into the next composition.
    composeHeld();
    fire("compositionstart");
    fire("compositionend");
    assert.equal(inp.value, "nihon");
    take();
    inp.value = "NIHON";

    // A normal edit or a new composition forgets the last commit.
    fire("compositionstart");
    fire("compositionend");
    take();
    fire("input", { isComposing: false, inputType: "insertText" });
    assert.deepEqual(take(), both("NIHON", false));
    assert.equal(inp._bwCommitted, null);
    fire("compositionend");
    fire("compositionstart");
    assert.equal(inp._bwCommitted, null);
    take();
    fire("input", trailing);
    assert.deepEqual(take(), both("NIHON", true));
    fire("compositionend");
    take();

    // Elements without `.value` (contenteditable) only match right after their own commit.
    inp.value = undefined;
    inp._bwCommitted = undefined;
    fire("input", trailing);
    assert.deepEqual(take(), both("", false));

    // A nested island and the island around it both drop the same trailing input.
    const innerRoot = div.appendChild(new FakeEl("div"));
    const inner = mountIsland(innerRoot, rt, 2, "inner");
    const innerInp = innerRoot.childNodes[0].childNodes[1];
    innerInp.value = "日本";
    const fireNested = (name, props) => {
      const e = { target: innerInp, ...props };
      innerRoot.listeners.get(name)(e);
      root.listeners.get(name)(e);
    };
    fireNested("compositionstart");
    fireNested("compositionend");
    assert.deepEqual(take(), [...both("日本", false), both("日本", false)[1]]);
    fireNested("input", trailing);
    assert.deepEqual(take(), []);
    inner.unmount();
    div.removeChild(innerRoot);

    // Remove div: clears descendant __bh handles (no stale dispatch).
    nextReply = rmPatch;
    root.listeners.get("click")({ target: div });
    assert.equal(div.__bh, undefined);
    assert.equal(btn.__bh, undefined);
    assert.equal(inp.__bh, undefined);
    const before = events.length;
    root.listeners.get("click")({ target: btn });
    assert.equal(events.length, before);

    inst.unmount();
    assert.equal(root.listeners.size, 0);
  } finally {
    globalThis.document = origDoc;
  }
}

// 7. blood-core: UTF-16 arena (BMP + surrogate pair), OP_CLEAR_CHILDREN, OP_DEF_SLOTS/OP_SPAWN_SLOTS,
//    SET_PROP_STR detach, and OP_CMD_CAP.
{
  const te = new TextEncoder();
  class FakeNode {
    constructor(tag, type = 1, val = "") {
      this.tagName = tag.toUpperCase();
      this.nodeType = type;
      this.className = "";
      this.nodeValue = val;
      this.childNodes = [];
      this.parentNode = null;
      this.attrs = new Map();
      this.listeners = new Map();
    }
    get firstChild() { return this.childNodes[0] || null; }
    get nextSibling() {
      if (!this.parentNode) return null;
      const i = this.parentNode.childNodes.indexOf(this);
      return i >= 0 ? (this.parentNode.childNodes[i + 1] || null) : null;
    }
    appendChild(c) {
      if (c.nodeType === 11) {
        const kids = c.childNodes.slice();
        c.childNodes = [];
        for (const k of kids) this.appendChild(k);
        return c;
      }
      c.parentNode = this;
      this.childNodes.push(c);
      return c;
    }
    removeChild(c) {
      const i = this.childNodes.indexOf(c);
      if (i >= 0) this.childNodes.splice(i, 1);
      c.parentNode = null;
    }
    cloneNode(deep) {
      const n = new FakeNode(this.tagName, this.nodeType, this.nodeValue);
      n.className = this.className;
      if (deep) for (const k of this.childNodes) n.appendChild(k.cloneNode(true));
      return n;
    }
    set innerHTML(html) {
      // Minimal stub for `<tr><td> </td><td><a> </a></td></tr>`
      if (html.startsWith("<tr>")) {
        const tr = new FakeNode("tr");
        const td1 = new FakeNode("td"); td1.appendChild(new FakeNode("#text", 3, " "));
        const td2 = new FakeNode("td"); const a = new FakeNode("a"); a.appendChild(new FakeNode("#text", 3, " ")); td2.appendChild(a);
        tr.appendChild(td1); tr.appendChild(td2);
        this.content = { firstChild: tr };
      }
    }
    setAttribute(k, v) { this.attrs.set(k, v); }
    removeAttribute(k) { this.attrs.delete(k); }
    addEventListener(n, fn) { this.listeners.set(n, fn); }
    removeEventListener(n, fn) { if (this.listeners.get(n) === fn) this.listeners.delete(n); }
    set textContent(v) { this.childNodes = []; this.nodeValue = v; }
  }
  const origDoc = globalThis.document;
  globalThis.document = {
    createElement: (t) => new FakeNode(t, 1),
    createTextNode: (s) => new FakeNode("#text", 3, s),
    createDocumentFragment: () => new FakeNode("#frag", 11),
  };
  function makeEnc() {
    const ops = []; let arena = ""; const bins = []; let count = 0;
    const u8 = (v) => ops.push(v & 255);
    const u32 = (v) => { u8(v); u8(v >> 8); u8(v >> 16); u8(v >> 24); };
    const u64 = (v) => { u32(v); u32(0); };
    const v32 = (v) => { while (v >= 128) { u8((v & 127) | 128); v >>>= 7; } u8(v); };
    const str = (s) => { const off = arena.length; arena += s; v32(off); v32(s.length); };
    const bin = (arr) => { const off = bins.length; for (const b of arr) bins.push(b); v32(off); v32(arr.length); };
    return {
      u8, u32, u64, v32, str, bin, op(c) { count++; u8(c); },
      done(epoch = 1) {
        const sb = te.encode(arena);
        const out = new Uint8Array(24 + ops.length + sb.length + bins.length);
        const dv = new DataView(out.buffer);
        dv.setUint32(0, 0x504f5742, true);
        dv.setUint16(4, 4, true);
        dv.setUint16(6, 1, true);
        dv.setUint32(8, epoch, true);
        dv.setUint32(12, count, true);
        dv.setUint32(16, ops.length, true);
        dv.setUint32(20, sb.length, true);
        out.set(ops, 24);
        out.set(sb, 24 + ops.length);
        out.set(bins, 24 + ops.length + sb.length);
        return out;
      },
    };
  }
  const e = makeEnc();
  // tbody (h=1)
  e.op(1); e.u32(1); e.str("tbody"); e.u64(0);
  e.op(4); e.u32(0); e.u32(1);
  // DEF_TEMPLATE 7
  e.op(33); e.u32(7); e.str("<tr><td> </td><td><a> </a></td></tr>");
  // DEF_SLOTS 7 leaf=1, 3 paths: [0,0] (id text), [1,0] (a), [1,0,0] (lbl text, prefix of [1,0]!)
  e.op(35); e.u32(7); e.u8(1); e.u32(3);
  e.u8(2); e.v32(0); e.v32(0);
  e.u8(2); e.v32(1); e.v32(0);
  e.u8(3); e.v32(1); e.v32(0); e.v32(0);
  // SPAWN_SLOTS x2 attached to tbody (attach=2) with BMP + emoji surrogate pair!
  e.op(36); e.u32(7); e.u32(2); e.u32(10);
  e.u8(2); e.u8(1); e.str("1"); e.u8(3); e.str("a—b");
  e.u8(1); e.u8(2); e.u8(1); e.u32(77);
  e.op(36); e.u32(7); e.u32(2); e.u32(20);
  e.u8(2); e.u8(1); e.str("2"); e.u8(3); e.str("😀ok");
  e.u8(1); e.u8(2); e.u8(1); e.u32(88);
  // Large arena (>1 KiB) + SET_PROP_STR >= 13 chars on non-form element
  const pad = "x".repeat(1100);
  e.op(10); e.u32(1); e.str("customProp"); e.str("detached-value-12345");
  e.op(10); e.u32(1); e.str("padProp"); e.str(pad);
  // CMD_CAP audio with trailing binary payload
  e.op(38); e.u8(3); e.str(""); e.bin([0xde, 0xad, 0xbe, 0xef]);
  const mountP = e.done(1);

  const clr = makeEnc();
  clr.op(32); clr.u32(1);
  const clrP = clr.done(2);

  const audioSeen = [];
  globalThis.window.__bw_caps = { audio: (d) => audioSeen.push([...d]) };
  const clicks = [];
  let reply = new Uint8Array(0);
  const rt = {
    wasmBytes: 0,
    call(op, _id, input) {
      if (op === 3) return mountP;
      if (op === 2) {
        const dv = new DataView(input.buffer, input.byteOffset, input.byteLength);
        clicks.push(Number(dv.getBigUint64(6, true)));
        const r = reply; reply = new Uint8Array(0); return r;
      }
      return new Uint8Array(0);
    },
  };
  try {
    const root = new FakeNode("div");
    const inst = mountIsland(root, rt, 1, "s");
    const tbody = root.childNodes[0];
    assert.equal(tbody.childNodes.length, 2);
    const r1 = tbody.childNodes[0], r2 = tbody.childNodes[1];
    assert.equal(r1.childNodes[1].childNodes[0].childNodes[0].nodeValue, "a—b");
    assert.equal(r2.childNodes[1].childNodes[0].childNodes[0].nodeValue, "😀ok");
    assert.equal(r1.__bspan, 3);
    assert.equal(tbody.customProp, "detached-value-12345");
    assert.deepEqual(audioSeen, [[0xde, 0xad, 0xbe, 0xef]]);

    const a2 = r2.childNodes[1].childNodes[0];
    reply = clrP;
    root.listeners.get("click")({ target: a2 });
    assert.deepEqual(clicks, [88]);
    assert.equal(tbody.childNodes.length, 0);
    // Span-drop cleared nodes[20..23], so clicking detached a2 is ignored!
    root.listeners.get("click")({ target: a2 });
    assert.deepEqual(clicks, [88]);
    inst.unmount();
  } finally {
    delete globalThis.window.__bw_caps;
    globalThis.document = origDoc;
  }
}

// 8. blood-core: wheel/scroll/touch codes, passive listeners, target-only non-bubbling events,
//    and View.on_dom names that arrive in OP_DEF_EVENTS after the handlers that use them.
{
  class El {
    constructor(tag) { this.tagName = tag.toUpperCase(); this.nodeType = 1; this.childNodes = []; this.attrs = new Map(); this.ls = new Map(); }
    get firstChild() { return this.childNodes[0] || null; }
    get nextSibling() {
      if (!this.parentNode) return null;
      const i = this.parentNode.childNodes.indexOf(this);
      return i >= 0 ? (this.parentNode.childNodes[i + 1] || null) : null;
    }
    appendChild(c) { c.parentNode = this; this.childNodes.push(c); return c; }
    removeChild(c) { this.childNodes.splice(this.childNodes.indexOf(c), 1); c.parentNode = null; }
    setAttribute(k, v) { this.attrs.set(k, v); }
    removeAttribute(k) { this.attrs.delete(k); }
    addEventListener(n, fn, o) {
      if (!this.ls.has(n)) this.ls.set(n, []);
      this.ls.get(n).push({ fn, capture: !!o?.capture, passive: !!o?.passive });
    }
    removeEventListener(n, fn, o) {
      const l = (this.ls.get(n) || []).filter((x) => x.fn !== fn || x.capture !== !!o?.capture);
      if (l.length) this.ls.set(n, l); else this.ls.delete(n);
    }
    // The root's capture listeners, then its bubble listeners, as the browser runs them.
    emit(n, ev) {
      const l = this.ls.get(n) || [];
      for (const x of l) if (x.capture) x.fn(ev);
      for (const x of l) if (!x.capture) x.fn(ev);
    }
    set textContent(_v) { this.childNodes = []; }
  }
  const origDoc = globalThis.document;
  globalThis.document = { createElement: (t) => new El(t), createTextNode: () => new El("#text") };
  const enc = new TextEncoder();
  function mk(epoch, count, body, arena) {
    const sb = enc.encode(arena);
    const out = new Uint8Array(24 + body.length + sb.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, 0x504f5742, true); dv.setUint16(4, 4, true); dv.setUint16(6, 1, true);
    dv.setUint32(8, epoch, true); dv.setUint32(12, count, true);
    dv.setUint32(16, body.length, true); dv.setUint32(20, sb.length, true);
    out.set(body, 24); out.set(sb, 24 + body.length);
    return out;
  }
  let bytes = [], arena = "";
  const u8 = (v) => bytes.push(v & 255);
  const u16 = (v) => { u8(v); u8(v >> 8); };
  const u32 = (v) => { u8(v); u8(v >> 8); u8(v >> 16); u8(v >> 24); };
  const u64 = (v) => { u32(v); u32(0); };
  const v32 = (v) => { while (v >= 128) { u8((v & 127) | 128); v >>>= 7; } u8(v); };
  const str = (s) => { v32(arena.length); arena += s; v32(s.length); };
  const take = (epoch, count) => { const p = mk(epoch, count, new Uint8Array(bytes), arena); bytes = []; arena = ""; return p; };
  const handlers = (h, list) => { u8(12); u32(h); u16(list.length); for (const [c, f, id] of list) { u8(c); u8(f); u64(id); } };

  // Outer div (h1): wheel 40, scroll 41, touchmove 44. Inner div (h2): scroll 42 and View.on_dom
  // code 128 (43). The name for 128 comes last, after the handlers that use it.
  u8(1); u32(1); str("div"); u64(0);
  handlers(1, [[39, 0, 40], [40, 0, 41], [49, 0, 44]]);
  u8(1); u32(2); str("div"); u64(0);
  handlers(2, [[40, 0, 42], [128, 0, 43]]);
  u8(4); u32(1); u32(2);
  u8(4); u32(0); u32(1);
  u8(39); u8(128); u8(1); str("chart:select");
  const mountPatch = take(1, 7);

  const got = [];
  let reply = new Uint8Array(0); // the patch the next event's call returns
  const rt = {
    wasmBytes: 0,
    call(op, _id, input) {
      if (op === 3) return mountPatch;
      if (op !== 2) return new Uint8Array(0);
      const dv = new DataView(input.buffer, input.byteOffset, input.byteLength);
      const n = dv.getUint32(14, true);
      got.push({ ev: input[5], hid: Number(dv.getBigUint64(6, true)), pl: input.slice(18, 18 + n) });
      const r = reply;
      reply = new Uint8Array(0);
      return r;
    },
  };
  // Sends one event whose reply is `patch`, the way patches reach a mounted island.
  const deliver = (root, inner, patch) => { reply = patch; root.emit("scroll", { bubbles: false, target: inner }); got.length = 0; };
  try {
    const root = new El("div");
    const inst = mountIsland(root, rt, 1, "ev");
    const outer = root.childNodes[0], inner = outer.childNodes[0];
    const ls = (n) => root.ls.get(n) || [];

    // Listeners stay passive while no handler prevents. Bubbling codes listen in the bubble
    // phase, scroll in the capture phase, and View.on_dom names in both.
    assert.deepEqual(ls("wheel").map((x) => [x.capture, x.passive]), [[false, true]]);
    assert.deepEqual(ls("touchmove").map((x) => [x.capture, x.passive]), [[false, true]]);
    assert.deepEqual(ls("scroll").map((x) => [x.capture, x.passive]), [[true, true]]);
    assert.deepEqual(ls("chart:select").map((x) => [x.capture, x.passive]), [[true, true], [false, true]]);

    // scroll doesn't bubble: only the scrolled element's handler runs, with its offsets and sizes.
    inner.scrollTop = 120; inner.scrollLeft = 0; inner.scrollWidth = 300; inner.scrollHeight = 900;
    inner.clientWidth = 300; inner.clientHeight = 200;
    root.emit("scroll", { bubbles: false, target: inner });
    assert.equal(got.length, 1);
    assert.equal(got[0].hid, 42);
    const sv = new DataView(got[0].pl.buffer, got[0].pl.byteOffset);
    assert.deepEqual([0, 4, 8, 12, 16, 20].map((o) => sv.getFloat32(o, true)), [120, 0, 300, 900, 300, 200]);
    got.length = 0;

    // wheel bubbles from inner to outer's handler: deltas, mode, position, ctrl (a pinch).
    root.emit("wheel", { bubbles: true, target: inner, deltaX: 0, deltaY: -2.5, deltaZ: 0, deltaMode: 1, clientX: 7, clientY: 9, ctrlKey: true });
    assert.equal(got.length, 1);
    assert.equal(got[0].hid, 40);
    const wv = new DataView(got[0].pl.buffer, got[0].pl.byteOffset);
    assert.deepEqual([wv.getFloat32(0, true), wv.getFloat32(4, true), wv.getUint8(12), wv.getFloat32(13, true), wv.getFloat32(17, true), wv.getUint8(21)], [0, -2.5, 1, 7, 9, 2]);
    got.length = 0;

    // Touches: fingers down, then the changed ones, each id, x, y.
    root.emit("touchmove", { bubbles: true, target: inner, touches: [{ identifier: 3, clientX: 1, clientY: 2 }, { identifier: 4, clientX: 5, clientY: 6 }], changedTouches: [{ identifier: 4, clientX: 5, clientY: 6 }] });
    assert.deepEqual([...got[0].pl], [...new Uint8Array([2, 3, 0, 0, 0, 0, 0, 128, 63, 0, 0, 0, 64, 4, 0, 0, 0, 0, 0, 160, 64, 0, 0, 192, 64, 1, 4, 0, 0, 0, 0, 0, 160, 64, 0, 0, 192, 64])]);
    got.length = 0;

    // A custom element's event by name: object detail as JSON, then the target's value.
    inner.value = "q3";
    root.emit("chart:select", { bubbles: true, target: inner, detail: { id: 7 } });
    assert.equal(got.length, 1);
    assert.equal(got[0].ev, 128);
    assert.equal(got[0].hid, 43);
    const dv = new DataView(got[0].pl.buffer, got[0].pl.byteOffset);
    const dn = dv.getUint32(0, true);
    assert.equal(new TextDecoder().decode(got[0].pl.subarray(4, 4 + dn)), '{"id":7}');
    assert.equal(new TextDecoder().decode(got[0].pl.subarray(8 + dn)), "q3");
    got.length = 0;

    // A wheel handler with prevent makes its listener active, and preventDefault then works.
    handlers(1, [[39, 1, 40]]);
    // Code 129 has a handler before its name: nothing listens until the name arrives.
    handlers(2, [[40, 0, 42], [129, 0, 45]]);
    deliver(root, inner, take(2, 2));
    assert.deepEqual(ls("wheel").map((x) => x.passive), [false]);
    let prevented = 0;
    root.emit("wheel", { bubbles: true, target: outer, preventDefault() { prevented++; } });
    assert.equal(prevented, 1);
    assert.equal(ls("chart:other").length, 0);
    got.length = 0;

    // The name for 129 arrives, and 128 is renamed: listeners follow both.
    u8(39); u8(128); u8(2); str("chart:hover"); str("chart:other");
    deliver(root, inner, take(3, 1));
    assert.equal(ls("chart:select").length, 0);
    assert.equal(ls("chart:hover").length, 2);
    root.emit("chart:other", { bubbles: true, target: inner, detail: "plain" });
    assert.equal(got.length, 1);
    assert.equal(got[0].ev, 129);
    assert.equal(got[0].hid, 45);
    assert.equal(new TextDecoder().decode(got[0].pl.subarray(4, 9)), "plain");

    inst.unmount();
    assert.equal(root.ls.size, 0);
  } finally {
    globalThis.document = origDoc;
  }
}

// 9. blood-core: named ports. CMD_PORT reaches window.__bw_ports[name] after the patch's DOM
//    ops, with the keyed element; messages wait in the registry for a function set later (64 per
//    name, shared by every copy of the runtime); send() copies and comes back as IN_PORT on a
//    microtask; reserved names are refused; unmount stops send and drops its waiting messages.
{
  class El {
    constructor(tag) { this.tagName = tag.toUpperCase(); this.nodeType = 1; this.childNodes = []; this.attrs = new Map(); }
    get firstChild() { return this.childNodes[0] || null; }
    get nextSibling() { return null; }
    appendChild(c) { c.parentNode = this; this.childNodes.push(c); return c; }
    setAttribute(k, v) { this.attrs.set(k, v); }
    removeAttribute(k) { this.attrs.delete(k); }
    addEventListener() {}
    removeEventListener() {}
    set textContent(_v) { this.childNodes = []; }
  }
  const origDoc = globalThis.document, origWin = globalThis.window, origErr = console.error, origWarn = console.warn;
  globalThis.document = { createElement: (t) => new El(t), createTextNode: () => new El("#text") };
  const calls = [];
  const rec = (name, ret) => (el, data, send) => { calls.push({ name, el, data: [...data], send }); if (ret) throw ret; };
  globalThis.window = { dispatchEvent() {}, addEventListener() {}, removeEventListener() {}, __bw_ports: { chart: rec("chart"), bad: rec("bad", new Error("boom")) } };
  const errs = [], warns = [];
  console.error = (...a) => errs.push(a);
  console.warn = (...a) => warns.push(a);
  const enc = new TextEncoder();
  let bytes = [], arena = "", bins = [];
  const u8 = (v) => bytes.push(v & 255);
  const u32 = (v) => { u8(v); u8(v >> 8); u8(v >> 16); u8(v >> 24); };
  const u64 = (v) => { u32(v); u32(0); };
  const v32 = (v) => { while (v >= 128) { u8((v & 127) | 128); v >>>= 7; } u8(v); };
  const str = (t) => { v32(arena.length); arena += t; v32(t.length); };
  const bin = (b) => { v32(b.length ? bins.length : 0); v32(b.length); bins.push(...b); };
  const port = (name, key, data) => { u8(40); str(name); u64(key); bin(data); };
  const take = (epoch, count) => {
    const body = new Uint8Array(bytes), sb = enc.encode(arena), bb = new Uint8Array(bins);
    const out = new Uint8Array(24 + body.length + sb.length + bb.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, 0x504f5742, true); dv.setUint16(4, 4, true); dv.setUint16(6, bb.length ? 5 : 1, true);
    dv.setUint32(8, epoch, true); dv.setUint32(12, count, true);
    dv.setUint32(16, body.length, true); dv.setUint32(20, sb.length, true);
    out.set(body, 24); out.set(sb, 24 + body.length); out.set(bb, 24 + body.length + sb.length);
    bytes = []; arena = ""; bins = [];
    return out;
  };

  // A div keyed 77, then messages for: a set port, a port that throws, one set later, and a
  // name only Object.prototype has. 70 more for "cap" overflow its queue of 64.
  u8(1); u32(1); str("div"); u64(77);
  u8(4); u32(0); u32(1);
  port("bad", 77, [0]);
  port("chart", 77, [1, 2]);
  port("late", 77, [9]);
  port("constructor", 99, []);
  port("__bwq", 77, [1]);
  port("", 77, [1]);
  for (let i = 0; i < 70; i++) port("cap", 77, [i]);
  const mountPatch = take(1, 78);

  const sent = [];
  let reply = new Uint8Array(0);
  const rt = {
    wasmBytes: 0,
    call(op, _id, input) {
      if (op === 3) return mountPatch;
      if (op !== 2) return new Uint8Array(0);
      const dv = new DataView(input.buffer, input.byteOffset, input.byteLength);
      const n = dv.getUint32(1, true), name = new TextDecoder().decode(input.subarray(5, 5 + n));
      const m = dv.getUint32(5 + n, true);
      sent.push({ kind: input[0], name, data: [...input.subarray(9 + n, 9 + n + m)] });
      const r = reply;
      reply = new Uint8Array(0);
      return r;
    },
  };
  try {
    const root = new El("div");
    const inst = mountIsland(root, rt, 1, "ports");
    const div = root.childNodes[0];
    // The throwing port is reported and doesn't stop the next one. The reserved and empty names
    // are refused, and "cap" warns once that it dropped its oldest messages.
    assert.deepEqual(calls.map((c) => [c.name, c.el === div, c.data]), [["bad", true, [0]], ["chart", true, [1, 2]]]);
    assert.equal(errs.length, 3);
    assert.equal(warns.length, 1);
    assert.equal(window.__bw_ports.__bwq.has("__bwq"), false);
    calls.length = 0;

    window.__bw_ports.late = rec("late");
    assert.deepEqual(calls.map((c) => [c.name, c.el === div, c.data]), [["late", true, [9]]]);
    window.__bw_ports.constructor = rec("constructor");
    assert.deepEqual(calls.slice(1).map((c) => [c.name, c.el, c.data]), [["constructor", null, []]]);
    calls.length = 0;
    window.__bw_ports.cap = rec("cap");
    assert.equal(calls.length, 64);
    assert.deepEqual(calls[0].data, [6]);
    assert.deepEqual(calls[63].data, [69]);
    const send = calls[0].send;
    calls.length = 0;

    // send copies now and delivers on a microtask: a string, a typed array's own bytes, and an
    // ArrayBuffer changed right after the call.
    send("hi");
    send(new Uint32Array([5]));
    const ab = new Uint8Array([7, 8]).buffer;
    send(ab);
    new Uint8Array(ab)[0] = 99;
    assert.equal(sent.length, 0);
    await Promise.resolve();
    assert.deepEqual(sent, [
      { kind: 9, name: "cap", data: [104, 105] },
      { kind: 9, name: "cap", data: [5, 0, 0, 0] },
      { kind: 9, name: "cap", data: [7, 8] },
    ]);

    // A port registered later also works for messages that came after it was set.
    port("late", 77, [3]);
    reply = take(2, 1);
    send("x");
    await Promise.resolve();
    assert.deepEqual(calls.map((c) => [c.name, c.data]), [["late", [3]]]);

    // A second copy of the runtime, as two bundles on one page would load, queues into the same
    // registry, and setting the function delivers both copies' messages.
    const copy = await import("./blood-core.js?copy");
    port("shared", 77, [2]);
    const copyRoot = new El("div");
    const copyInst = copy.mountIsland(copyRoot, { wasmBytes: 0, call: (op) => (op === 3 ? take(1, 1) : new Uint8Array(0)) }, 2, "copy");
    port("shared", 77, [1]);
    reply = take(3, 1);
    send("y");
    await Promise.resolve();
    calls.length = 0;
    window.__bw_ports.shared = rec("shared");
    assert.deepEqual(calls.map((c) => c.data).sort(), [[1], [2]]);
    copyInst.unmount();

    // Unmount stops send and drops this island's waiting messages.
    port("never", 77, [4]);
    reply = take(4, 1);
    send("z");
    await Promise.resolve();
    assert.equal(window.__bw_ports.__bwq.has("never"), true);
    inst.unmount();
    assert.equal(window.__bw_ports.__bwq.has("never"), false);
    sent.length = 0;
    send("after");
    await Promise.resolve();
    assert.equal(sent.length, 0);
  } finally {
    globalThis.document = origDoc;
    globalThis.window = origWin;
    console.error = origErr;
    console.warn = origWarn;
  }
}

console.log("ok: test-v4.mjs (9/9 groups passed)");
