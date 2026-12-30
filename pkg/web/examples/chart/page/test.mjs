// The chart island's real wasm, blood-core.js and uplot-port.js together, with a stand-in for
// uPlot that records what it's given. Build target/chart.wasm first (see chart.blood), then,
// from pkg/web: bun examples/chart/page/test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRuntime, mountIsland } from "../../../js/blood-core.js";
import { uplotPort } from "./uplot-port.js";

const here = dirname(fileURLToPath(import.meta.url));
const wasm = readFileSync(join(here, "../../../target/chart.wasm"));

class Node {
  constructor(tag, type = 1) {
    this.tagName = tag.toUpperCase(); this.nodeType = type; this.childNodes = []; this.attrs = new Map();
    this.listeners = new Map(); this.nodeValue = ""; this.className = "";
  }
  get firstChild() { return this.childNodes[0] || null; }
  get nextSibling() {
    const p = this.parentNode;
    return p ? p.childNodes[p.childNodes.indexOf(this) + 1] || null : null;
  }
  appendChild(c) { c.parentNode = this; this.childNodes.push(c); return c; }
  insertBefore(c, ref) { c.parentNode = this; this.childNodes.splice(this.childNodes.indexOf(ref), 0, c); return c; }
  removeChild(c) { this.childNodes.splice(this.childNodes.indexOf(c), 1); c.parentNode = null; }
  setAttribute(k, v) { this.attrs.set(k, v); }
  removeAttribute(k) { this.attrs.delete(k); }
  addEventListener(n, fn) { this.listeners.set(n, fn); }
  removeEventListener(n, fn) { if (this.listeners.get(n) === fn) this.listeners.delete(n); }
  set textContent(v) { this.childNodes = []; this.nodeValue = v; }
  get text() { return this.nodeType === 3 ? this.nodeValue : this.childNodes.map((c) => c.text).join(""); }
}
globalThis.document = {
  activeElement: null,
  createElement: (t) => new Node(t),
  createTextNode: (s) => { const n = new Node("#text", 3); n.nodeValue = s; return n; },
};

const plots = [];
class FakePlot {
  constructor(opts, data, el) {
    this.opts = opts; this.data = data; this.el = el; this.cursor = { idx: null }; this.clicks = [];
    this.over = { addEventListener: (name, fn) => { if (name === "click") this.clicks.push(fn); } };
    plots.push(this);
    for (const fn of opts.hooks.ready) fn(this);
  }
  setData(d) { this.data = d; }
}
globalThis.window = {
  dispatchEvent() {}, addEventListener() {}, removeEventListener() {}, scrollX: 0, scrollY: 0, scrollTo() {},
  __bw_ports: { uplot: uplotPort(FakePlot) },
};
// An HMR swap loads the module again through fetch.
globalThis.fetch = async () => new Response(wasm, { headers: { "content-type": "application/wasm" } });

const inst = await WebAssembly.instantiate(wasm, {});
const rt = createRuntime(inst.instance.exports, wasm.byteLength);
const root = new Node("div");
root.contains = () => false;
const island = mountIsland(root, rt, 1, "chart");
const box = root.childNodes[0];
const [plotEl, pick, add, reset] = box.childNodes;
const tick = () => new Promise((r) => setTimeout(r, 0));

// on_mount sent 12 points to the port, which drew them in the island's plot div.
assert.equal(plots.length, 1);
assert.equal(plots[0].el, plotEl);
assert.equal(plotEl.className, "chart__plot");
const [xs, ys] = plots[0].data;
assert.deepEqual(xs, [...Array(12).keys()]);
assert.equal(ys.length, 12);
assert.equal(pick.text, "Click a point.");

// Clicking point 3 comes back through send() and View.on_port as Msg.Picked(3).
plots[0].cursor.idx = 3;
plots[0].clicks[0]();
await tick();
assert.equal(pick.text, `Point 3: ${ys[3]}`);

// "Add a point" sends 13 points to the same chart; Reset sends the first 12 again.
root.listeners.get("click")({ target: add });
assert.equal(plots.length, 1);
assert.equal(plots[0].data[1].length, 13);
assert.deepEqual(plots[0].data[1].slice(0, 12), ys);
root.listeners.get("click")({ target: reset });
assert.deepEqual(plots[0].data, [xs, ys]);
assert.equal(pick.text, "Click a point.");

// After an HMR swap to a fresh instance, the send uPlot already holds still reaches the island.
await island.swap("/target/chart.wasm");
plots[0].cursor.idx = 4;
plots[0].clicks[0]();
await tick();
assert.equal(box.childNodes[1].text, `Point 4: ${ys[4]}`);

console.log("ok: examples/chart/page/test.mjs");
