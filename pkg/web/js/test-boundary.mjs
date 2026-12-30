// Error-boundary recovery in blood-core.js against a real Wasm island (examples/boundary).
// Build it first, from pkg/web:
//   blood build bnd_demo.bw_call -o target/bnd-demo.wasm --emit cdylib --target wasm32-unknown-unknown --opt z
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRuntime, mountIsland } from "./blood-core.js";

const WASM = "target/bnd-demo.wasm";
if (!existsSync(WASM)) {
  console.log(`skip: test-boundary.mjs (${WASM} not built)`);
  process.exit(0);
}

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
    this.style = { setProperty() {}, removeProperty() {} };
    this.value = "";
    this.checked = false;
  }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get nextSibling() {
    if (!this.parentNode) return null;
    const i = this.parentNode.childNodes.indexOf(this);
    return i >= 0 ? (this.parentNode.childNodes[i + 1] || null) : null;
  }
  get textContent() {
    if (this.nodeType === 3) return this.nodeValue;
    return this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(v) { this.childNodes = []; this.nodeValue = v; }
  appendChild(c) {
    if (c.nodeType === 11) {
      for (const k of c.childNodes.slice()) this.appendChild(k);
      c.childNodes = [];
      return c;
    }
    if (c.parentNode) c.parentNode.removeChild(c);
    c.parentNode = this;
    this.childNodes.push(c);
    return c;
  }
  insertBefore(c, ref) {
    if (!ref) return this.appendChild(c);
    if (c.nodeType === 11) {
      for (const k of c.childNodes.slice()) this.insertBefore(k, ref);
      c.childNodes = [];
      return c;
    }
    if (c.parentNode) c.parentNode.removeChild(c);
    const i = this.childNodes.indexOf(ref);
    c.parentNode = this;
    this.childNodes.splice(i < 0 ? this.childNodes.length : i, 0, c);
    return c;
  }
  removeChild(c) {
    const i = this.childNodes.indexOf(c);
    if (i >= 0) this.childNodes.splice(i, 1);
    c.parentNode = null;
    return c;
  }
  remove() { this.parentNode?.removeChild(this); }
  replaceChildren() { for (const c of this.childNodes) c.parentNode = null; this.childNodes = []; }
  cloneNode(deep) {
    const n = new FakeNode(this.tagName, this.nodeType, this.nodeValue);
    n.className = this.className;
    for (const [k, v] of this.attrs) n.attrs.set(k, v);
    if (deep) for (const k of this.childNodes) n.appendChild(k.cloneNode(true));
    return n;
  }
  setAttribute(k, v) { this.attrs.set(k, String(v)); if (k === "class") this.className = String(v); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  closest(sel) {
    const m = /^\[([a-z-]+)\]$/.exec(sel);
    for (let n = this; n; n = n.parentNode) if (m && n.attrs?.has(m[1])) return n;
    return null;
  }
  addEventListener(n, fn) {
    if (!this.listeners.has(n)) this.listeners.set(n, []);
    this.listeners.get(n).push(fn);
  }
  removeEventListener(n, fn) {
    const l = this.listeners.get(n);
    if (l) this.listeners.set(n, l.filter((f) => f !== fn));
  }
  dispatchEvent(ev) {
    for (let n = this; n; n = n.parentNode) for (const fn of n.listeners.get(ev.type) || []) fn(ev);
    return true;
  }
}

globalThis.document = {
  createElement: (t) => new FakeNode(t, 1),
  createTextNode: (s) => new FakeNode("#text", 3, s),
  createDocumentFragment: () => new FakeNode("#frag", 11),
};
const faults = [];
let fetches = 0;
globalThis.window = {
  scrollX: 0,
  scrollY: 0,
  scrollTo() {},
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() {},
  __bw_on_fault: (d) => faults.push(d),
};
globalThis.fetch = () => { fetches++; return new Promise(() => {}); };

function all(n, out = []) { out.push(n); for (const c of n.childNodes) all(c, out); return out; }
function byText(root, text) { return all(root).find((n) => n.nodeType === 1 && n.textContent === text) || null; }
function click(root, el) {
  assert(el, "element to click");
  for (const fn of root.listeners.get("click") || []) {
    fn({ type: "click", target: el, button: 0, clientX: 0, clientY: 0, preventDefault() {}, stopPropagation() {} });
  }
}
function has(root, text) { return byText(root, text) !== null; }
const tick = () => new Promise((r) => setTimeout(r, 20));

const bytes = readFileSync(WASM);
const mod = await WebAssembly.compile(bytes);
const inst = await WebAssembly.instantiate(mod, {});
const rt = createRuntime(inst.exports, bytes.byteLength, mod);

const a = new FakeNode("div");
const b = new FakeNode("div");
const ha = mountIsland(a, rt, 1, "bnd-demo");
const hb = mountIsland(b, rt, 2, "bnd-demo");
assert(has(a, "panel ok") && has(a, "count 0"));

// Recovery loads blood-fault.js on the first trap and runs after it; wait for it.
async function settle() {
  for (let i = 0; i < 100; i++) {
    if (!ha.recoveryStats().recovering && !hb.recoveryStats().recovering) return;
    await tick();
  }
  throw new Error("recovery did not finish");
}

// 1. A trap while the panel draws: the panel falls back, the rest of the island keeps its state.
click(a, byText(a, "Add"));
click(b, byText(b, "Add"));
click(b, byText(b, "Add"));
assert(has(a, "count 1") && has(b, "count 2"));
click(a, byText(a, "Load"));
await tick();
const fetchesBefore = fetches;
assert.equal(fetchesBefore, 1);
click(a, byText(a, "Break"));
await settle();
assert(has(a, "panel failed: bounds_check"), "panel fallback");
assert(has(a, "count 1"), "state before the trap is kept");
assert.equal(faults.length, 1);
assert.deepEqual([faults[0].trap, faults[0].boundary, faults[0].island], ["bounds_check", "panel", "bnd-demo"]);
// Replay sent nothing: no second fetch, one fault report.
await tick();
assert.equal(fetches, fetchesBefore);

// 2. The other island on the trapped instance moves on its next call and keeps its state.
click(b, byText(b, "Add"));
await settle();
assert(has(b, "count 3"), "sibling island kept its state");
assert(has(b, "panel ok"));
assert.equal(faults.length, 1);

// 3. Retry after the cause is fixed brings the panel back.
click(a, byText(a, "Fix"));
click(a, byText(a, "Retry"));
assert(has(a, "panel ok"), "retry redraws the body");

// 4. A trap in on: the island draws Part.fallback; Restart starts it again from props.
click(a, byText(a, "Boom"));
await settle();
assert(has(a, "island down: bounds_check"), "island fallback");
assert.equal(faults.length, 2);
assert.equal(faults[1].boundary, "");
click(a, byText(a, "Restart"));
assert(has(a, "count 0") && has(a, "panel ok"), "remount from props");

// 5. Three traps in ten seconds lock the boundary: Retry does nothing and nothing loops.
click(a, byText(a, "Break"));
await settle();
click(a, byText(a, "Retry"));
await settle();
click(a, byText(a, "Retry"));
await settle();
assert.equal(faults.length, 5);
assert(has(a, "panel failed: bounds_check"));
click(a, byText(a, "Retry"));
await settle();
assert.equal(faults.length, 5, "locked: retry ran nothing");
assert(!ha.recoveryStats().dead);
click(a, byText(a, "Add"));
assert(has(a, "count 1"));

// 6. The log stays bounded: past 32 inputs a new checkpoint replaces it.
// b's first call finds its instance poisoned by a's traps and moves; the clicks queue meanwhile.
for (let i = 0; i < 40; i++) click(b, byText(b, "Add"));
await settle();
click(b, byText(b, "Add"));
const st = hb.recoveryStats();
assert(st.checkpoint && st.logInputs < 32 && st.logBytes < 65536, JSON.stringify(st));
assert(has(b, "count 44"));

// 7. A SNAPSHOT that traps is a counted fault: the island recovers, keeps every input, and
//    stops taking snapshots. Island c gets its own instance, whose SNAPSHOT is made to trap.
const inst2 = await WebAssembly.instantiate(mod, {});
const rtc = createRuntime(inst2.exports, bytes.byteLength, mod);
const realCall = rtc.call;
let trapSnap = false;
rtc.call = (op, ...rest) => {
  if (op === 7 && trapSnap) {
    rtc.poisoned = true;
    const err = new Error("WASM trap [SNAPSHOT] heap_budget_exceeded");
    err.bwTrap = { name: "heap_budget_exceeded", expr: 0 };
    throw err;
  }
  return realCall(op, ...rest);
};
const c = new FakeNode("div");
const hc = mountIsland(c, rtc, 1, "bnd-demo");
trapSnap = true;
const before = faults.length;
for (let i = 0; i < 33; i++) click(c, byText(c, "Add"));
await (async () => { for (let i = 0; i < 100 && hc.recoveryStats().recovering; i++) await tick(); })();
assert.equal(faults.length, before + 1, "the SNAPSHOT trap was reported");
assert.equal(faults[faults.length - 1].trap, "heap_budget_exceeded");
assert(has(c, "count 33"), "every click applied once");
assert(!hc.recoveryStats().checkpoint || hc.recoveryStats().logInputs >= 0);

// 8. Past 1 MB of log with no snapshots, the log goes; a trap then starts the island from props.
for (let i = 0; i < 30000 && hc.recoveryStats().logInputs !== -1; i++) click(c, byText(c, "Add"));
assert.equal(hc.recoveryStats().logInputs, -1, "log dropped past its cap");
click(c, byText(c, "Boom"));
await (async () => { for (let i = 0; i < 100 && hc.recoveryStats().recovering; i++) await tick(); })();
assert(has(c, "count 0") && has(c, "panel ok"), "restarted from props");
assert(!hc.recoveryStats().dead);
click(c, byText(c, "Add"));
assert(has(c, "count 1"));

// 9. After a dev hot swap the swap is the checkpoint: a SNAPSHOT that traps right after it
//    recovers to the swapped island, with every input before the swap.
const inst3 = await WebAssembly.instantiate(mod, {});
const rtd = createRuntime(inst3.exports, bytes.byteLength, mod);
const d = new FakeNode("div");
const hd = mountIsland(d, rtd, 1, "bnd-demo");
for (let i = 0; i < 10; i++) click(d, byText(d, "Add"));
assert(has(d, "count 10"));
const realFetch = globalThis.fetch;
const realInstantiate = WebAssembly.instantiate;
globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => "" }, arrayBuffer: async () => bytes });
// The swapped-in instance traps on its first SNAPSHOT, the one swap() takes as a checkpoint.
WebAssembly.instantiate = async (m, imp) => {
  const real = await realInstantiate(m, imp);
  const ex = real.exports;
  let armed = true;
  const wrapped = { ...ex, bw_call: (op, ...rest) => {
    if (op === 7 && armed) { armed = false; throw new WebAssembly.RuntimeError("unreachable"); }
    return ex.bw_call(op, ...rest);
  } };
  return { exports: wrapped }; // instantiate(Module) resolves to an Instance
};
try {
  await hd.swap("/bnd-demo.wasm");
} finally {
  WebAssembly.instantiate = realInstantiate;
  globalThis.fetch = realFetch;
}
await (async () => { for (let i = 0; i < 100 && hd.recoveryStats().recovering; i++) await tick(); })();
assert(has(d, "count 10"), "the swap kept the count");
click(d, byText(d, "Add"));
await (async () => { for (let i = 0; i < 100 && hd.recoveryStats().recovering; i++) await tick(); })();
assert(has(d, "count 11"), "recovery after the swap kept every input");
assert(!hd.recoveryStats().dead);

console.log("ok: test-boundary.mjs (9/9 groups passed)");
