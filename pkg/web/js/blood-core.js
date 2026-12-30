// blood-core.js — BWOP v4 microkernel, zero-create SSR adoption, delegated events,
// lazy motion/net chunks, and atomic HMR swap.

const MAGIC = 0x504f5742; // "BWOP"
const td = new TextDecoder("utf-8", { ignoreBOM: true });
const te = new TextEncoder();
const EMPTY = new Uint8Array(0);

const ABI = {
  INIT: 0, OPEN: 1, EVENT: 2, COMMIT: 3, FRAME: 4, LAYOUT: 5,
  ADOPT: 6, SNAPSHOT: 7, RESTORE: 8, CLOSE: 9, READ: 10, FAULT: 11,
};

const EV_NAMES = {
  1: "click", 2: "pointerdown", 3: "pointermove", 4: "pointerup", 5: "pointercancel",
  10: "keydown", 11: "keyup", 12: "input", 13: "change",
  14: "focusin", 15: "focusout", 36: "submit", 37: "dblclick",
};

const TRAP_NAMES = [
  "", "integer_overflow", "division_by_zero", "shift_out_of_bounds", "bounds_check",
  "requires_violation", "ensures_violation", "arena_out_of_memory", "step_budget_exceeded",
  "assertion_failed", "utf8_boundary", "heap_budget_exceeded",
];

let motionMod = null;
let motionModP = null;
let netMod = null;
let netModP = null;

function loadMotionMod() {
  if (motionMod) return Promise.resolve(motionMod);
  if (!motionModP) motionModP = import("./blood-motion.js").then((m) => (motionMod = m));
  return motionModP;
}

let faultMod = null;
let faultModP = null;

function loadFaultMod() {
  if (faultMod) return Promise.resolve(faultMod);
  if (!faultModP) {
    faultModP = import("./blood-fault.js").then((m) => (faultMod = m), (err) => {
      faultModP = null; // offline, say: the next trap tries again
      throw err;
    });
  }
  return faultModP;
}

function loadNetMod() {
  if (netMod) return Promise.resolve(netMod);
  if (!netModP) netModP = import("./blood-net.js").then((m) => (netMod = m));
  return netModP;
}

/** Preloads optional runtime chunks named by a comma-separated `data-bw-feat` attribute. */
export function preloadFeatures(feat) {
  if (!feat) return Promise.resolve();
  const ps = [];
  if (feat.includes("motion")) ps.push(loadMotionMod());
  if (feat.includes("net")) ps.push(loadNetMod());
  return ps.length ? Promise.all(ps) : Promise.resolve();
}

export function isTracing() {
  return typeof window !== "undefined" && !!window.__bwTrace;
}

export function emitTrace(kind, detail) {
  if (!isTracing()) return;
  const payload = typeof detail === "function" ? detail() : detail;
  window.dispatchEvent(new CustomEvent("bw:trace", { detail: { kind, ts: Date.now(), ...payload } }));
}

export function hexToBytes(hex) {
  if (!hex || hex.length % 2 !== 0) return EMPTY;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

class Writer {
  constructor(cap = 128) { this.buf = new Uint8Array(cap); this.dv = new DataView(this.buf.buffer); this.p = 0; }
  grow(n) {
    if (this.p + n <= this.buf.length) return;
    let c = this.buf.length * 2;
    while (c < this.p + n) c *= 2;
    const nb = new Uint8Array(c);
    nb.set(this.buf.subarray(0, this.p));
    this.buf = nb;
    this.dv = new DataView(nb.buffer);
  }
  u8(v) { this.grow(1); this.buf[this.p++] = v & 255; return this; }
  u16(v) { this.grow(2); this.dv.setUint16(this.p, v, true); this.p += 2; return this; }
  u32(v) { this.grow(4); this.dv.setUint32(this.p, v >>> 0, true); this.p += 4; return this; }
  u64(v) { this.grow(8); this.dv.setBigUint64(this.p, typeof v === "bigint" ? v : BigInt(v), true); this.p += 8; return this; }
  f32(v) { this.grow(4); this.dv.setFloat32(this.p, v, true); this.p += 4; return this; }
  bytes(b) { this.u32(b.byteLength); this.grow(b.byteLength); this.buf.set(b, this.p); this.p += b.byteLength; return this; }
  str(s) { return this.bytes(te.encode(s)); }
  done() { return this.buf.subarray(0, this.p); }
}

const FORM_VAL_RE = /^(INPUT|TEXTAREA|SELECT|OPTION)$/i;
const CAP_NAMES = ["", "canvas2d", "gpu", "audio"];

class Reader {
  constructor(u8, strs = null, bins = null) {
    this.u8a = u8;
    this.dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    this.p = 0;
    this.strs = strs;
    this.bins = bins;
  }
  u8() { return this.u8a[this.p++]; }
  u16() { const v = this.dv.getUint16(this.p, true); this.p += 2; return v; }
  u32() { const v = this.dv.getUint32(this.p, true); this.p += 4; return v; }
  u64() { const v = this.dv.getBigUint64(this.p, true); this.p += 8; return v; }
  f32() { const v = this.dv.getFloat32(this.p, true); this.p += 4; return v; }
  v32() {
    let v = 0, sh = 0, b;
    do { b = this.u8a[this.p++]; v |= (b & 127) << sh; sh += 7; } while (b >= 128);
    return v >>> 0;
  }
  bytes() {
    if (this.bins !== null) {
      const off = this.v32(), n = this.v32();
      return n === 0 ? EMPTY : this.bins.subarray(off, off + n);
    }
    const n = this.u32(); const s = this.u8a.subarray(this.p, this.p + n); this.p += n; return s;
  }
  str() {
    if (this.strs !== null) {
      const off = this.v32(), n = this.v32();
      return n === 0 ? "" : this.strs.slice(off, off + n);
    }
    return td.decode(this.bytes());
  }
}

export async function loadWasmInstance(url, opts = {}) {
  const init = opts.noStore ? { cache: "no-store" } : undefined;
  const resp = await fetch(url, init);
  if (!resp.ok) throw new Error(`WASM fetch failed: HTTP ${resp.status} (${url})`);
  const ct = resp.headers?.get?.("content-type") || "";
  let wasmBytes = Number(resp.headers?.get?.("content-length")) || 0;
  let mod;
  if (typeof WebAssembly.compileStreaming === "function" && ct.includes("application/wasm")) {
    try {
      mod = await WebAssembly.compileStreaming(resp);
    } catch {
      const retry = await fetch(url, init);
      const bytes = await retry.arrayBuffer();
      wasmBytes = bytes.byteLength;
      mod = await WebAssembly.compile(bytes);
    }
  } else {
    const bytes = await resp.arrayBuffer();
    wasmBytes = bytes.byteLength;
    mod = await WebAssembly.compile(bytes);
  }
  const imports = WebAssembly.Module.imports(mod);
  if (imports.length !== 0) {
    throw new Error(`blood-web: expected 0 WASM imports, got ${imports.length}`);
  }
  const inst = await WebAssembly.instantiate(mod, {});
  const ex = inst.exports;
  if (typeof ex.__wasm_call_ctors === "function") ex.__wasm_call_ctors();
  if (typeof ex.bw_call !== "function") throw new Error("blood-web: missing bw_call export");
  return createRuntime(ex, wasmBytes, mod);
}

export function createRuntime(ex, wasmBytes = 0, module = null) {
  const rt = { poisoned: false };
  let inCap = 1024;
  let inPtr = ex.blood_alloc(inCap, 16) >>> 0;
  let outCap = 16384;
  let outPtr = ex.blood_alloc(outCap, 16) >>> 0;

  function guard(label, fn) {
    try { return fn(); } catch (err) {
      if (typeof ex.__blood_last_trap_ptr === "function" && ex.memory) {
        const ptr = ex.__blood_last_trap_ptr() >>> 0;
        const buf = ex.memory.buffer;
        if (ptr && ptr + 16 <= buf.byteLength) {
          const dv = new DataView(buf, ptr, 16);
          const kind = dv.getUint32(0, true);
          const exprId = dv.getInt32(4, true);
          const name = kind === 255 ? "unhandled_fail" : (TRAP_NAMES[kind] || `trap_${kind}`);
          rt.poisoned = true;
          const e = new Error(`WASM trap [${label}] ${name} (expr=${exprId})`, { cause: err });
          e.bwTrap = { name, expr: exprId };
          throw e;
        }
      }
      // A Wasm stack overflow or other abort comes with no trap record; it poisons the
      // instance all the same.
      if (err instanceof RangeError || (typeof WebAssembly !== "undefined" && err instanceof WebAssembly.RuntimeError)) {
        rt.poisoned = true;
        err.bwTrap = { name: err instanceof RangeError ? "stack_overflow" : "wasm_abort", expr: -1 };
      }
      throw err;
    }
  }

  function ensureIn(n) {
    if (n <= inCap) return;
    if (inPtr) ex.blood_free(inPtr, inCap);
    inCap = Math.max(n, inCap * 2);
    inPtr = ex.blood_alloc(inCap, 16) >>> 0;
  }

  function ensureOut(n) {
    if (n <= outCap) return;
    if (outPtr) ex.blood_free(outPtr, outCap);
    outCap = Math.max(n, outCap * 2);
    outPtr = ex.blood_alloc(outCap, 16) >>> 0;
  }

  const h = guard("INIT", () => ex.bw_call(ABI.INIT, 0n, 0, 0, 0, 0, 0));

  function call(op, arg, input = EMPTY, label = `op_${op}`, copy = false) {
    ensureIn(input.byteLength);
    if (input.byteLength > 0) new Uint8Array(ex.memory.buffer, inPtr, input.byteLength).set(input);
    let need = Number(guard(label, () => ex.bw_call(op, h, arg, inPtr, input.byteLength, outPtr, outCap)));
    if (need > outCap) {
      ensureOut(need);
      need = Number(guard("READ", () => ex.bw_call(ABI.READ, h, arg, 0, 0, outPtr, outCap)));
    }
    if (need === 0) return EMPTY;
    const view = new Uint8Array(ex.memory.buffer, outPtr, need);
    return copy ? view.slice() : view;
  }

  // Error boundaries: the fault-mark box (0 when the module has none, as with serve_lite),
  // read after a trap, and the fresh instance a trapped one's islands move to.
  let markH = 0n;
  try { markH = BigInt(ex.bw_call(ABI.FAULT, h, 0, 0, 0, 0, 0)); } catch { markH = 0n; }
  let next = null;

  function faultMark() {
    if (!markH) return null;
    try {
      const n = Number(ex.bw_call(ABI.FAULT, markH, 1, 0, 0, outPtr, outCap));
      if (n < 4 || n > outCap) return null;
      const r = new Reader(new Uint8Array(ex.memory.buffer, outPtr, n).slice());
      const ids = [];
      for (let i = r.u32(); i > 0; i--) ids.push({ id: r.u64(), key: r.str() });
      return ids;
    } catch {
      return null;
    }
  }

  function successor() {
    if (next || !module) return next;
    const inst = new WebAssembly.Instance(module, {});
    if (typeof inst.exports.__wasm_call_ctors === "function") inst.exports.__wasm_call_ctors();
    next = createRuntime(inst.exports, wasmBytes, module);
    return next;
  }

  return Object.assign(rt, { ex, h, wasmBytes, call, faultMark, successor });
}

export function mountIsland(root, runtime, islandId, partName, propBytes = EMPTY) {
  let rt = runtime;
  let gen = 1;
  let epoch = 1;
  let nodes = [root];
  root.__bh = 0;
  const keys = new Map(); // BigInt -> Node
  const templates = new Map(); // tplId -> { proto, steps, refs, leaf }
  const attached = new Map(); // evCode -> [name, fn]

  function assignSeq(node, did) {
    nodes[did] = node;
    node.__bh = did++;
    let ch = node.firstChild;
    while (ch) {
      did = assignSeq(ch, did);
      ch = ch.nextSibling;
    }
    return did;
  }

  function bindOne(el, evCode, flags, id) {
    const bl = el.__bl;
    if (bl) {
      for (let i = 0; i < bl.length; i += 3) {
        if (bl[i] === evCode) { bl[i + 1] = flags; bl[i + 2] = id; return; }
      }
      bl.push(evCode, flags, id);
    } else if (el.__bk === undefined || el.__bk === evCode) {
      el.__bk = evCode; el.__bf = flags; el.__bs = id;
    } else {
      el.__bl = [el.__bk, el.__bf, el.__bs, evCode, flags, id];
      el.__bk = undefined; el.__bf = 0; el.__bs = undefined;
    }
  }
  let compAttached = false;
  let onCompStart = null;
  let onCompEnd = null;

  function trackNode(h, node) {
    nodes[h] = node;
    node.__bh = h;
  }

  function setKey(node, keyId) {
    if (keyId && keyId !== 0n) {
      keys.set(keyId, node);
      node.__bkey = keyId;
    }
  }

  function dropSubtree(el) {
    if (!el) return;
    const span = el.__bspan;
    if (span !== undefined) {
      const b = el.__bh;
      if (b !== undefined) {
        const end = b + span;
        for (let i = b; i <= end; i++) nodes[i] = undefined;
        el.__bh = undefined;
      }
      const k = el.__bkey;
      if (k !== undefined && keys.get(k) === el) keys.delete(k);
      return;
    }
    let ch = el.firstChild;
    while (ch) {
      dropSubtree(ch);
      ch = ch.nextSibling;
    }
    const h = el.__bh;
    if (h !== undefined) {
      if (nodes[h] === el) nodes[h] = undefined;
      el.__bh = undefined;
    }
    const k = el.__bkey;
    if (k !== undefined && keys.get(k) === el) keys.delete(k);
  }

  const reduced = (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) ? 1 : 0;

  function encodeKeyPayload(e) {
    const composing = !!(e.isComposing || e.keyCode === 229);
    const m = (e.shiftKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.altKey ? 4 : 0)
      | (e.metaKey ? 8 : 0) | (composing ? 16 : 0) | (e.repeat ? 32 : 0);
    return new Writer(32).str(e.key || "").u8(m).done();
  }

  function encodeDomPayload(evCode, e, el) {
    if ((evCode >= 1 && evCode <= 5) || evCode === 37) {
      return new Writer(16).u8(e.button || 0).f32(e.clientX || 0).f32(e.clientY || 0).done();
    }
    if (evCode === 10 || evCode === 11) return encodeKeyPayload(e);
    if (evCode === 12 || evCode === 13) {
      // The edited control, which is not `el` when the handler sits on an ancestor.
      const t = e.target || el;
      const composing = !!(e.isComposing || t._bwComposing);
      return new Writer(64).str(String(t.value ?? "")).u8(t.checked ? 1 : 0).u8(composing ? 1 : 0).done();
    }
    if (evCode === 36) {
      const fd = new FormData(el, e.submitter || undefined);
      const params = new URLSearchParams();
      for (const [k, v] of fd.entries()) {
        if (typeof v === "string") params.append(k, v);
      }
      return te.encode(params.toString());
    }
    return EMPTY;
  }

  function dispatchDom(evCode, name, e, el, id) {
    const pl = encodeDomPayload(evCode, e, el);
    const msg = new Writer(32 + pl.byteLength).u8(1).u32(epoch).u8(evCode).u64(id).bytes(pl).done();
    const patch = call(ABI.EVENT, islandId, msg, `EVENT:${name}`);
    if (patch.byteLength) applyPatch(patch, `event:${name}`);
  }

  function fireOn(cur, evCode, name, e) {
    let stopped = false;
    if (cur.__bk === evCode) {
      const flags = cur.__bf;
      if (flags & 1) e.preventDefault?.();
      if (flags & 2) { e.stopPropagation?.(); stopped = true; }
      dispatchDom(evCode, name, e, cur, cur.__bs);
    } else {
      const bl = cur.__bl;
      if (bl) {
        for (let i = 0; i < bl.length; i += 3) {
          if (bl[i] === evCode) {
            const flags = bl[i + 1];
            if (flags & 1) e.preventDefault?.();
            if (flags & 2) { e.stopPropagation?.(); stopped = true; }
            dispatchDom(evCode, name, e, cur, bl[i + 2]);
          }
        }
      }
    }
    return stopped;
  }

  function bubble(evCode, name, e, target) {
    let cur = target;
    const stopAt = root.parentNode;
    while (cur && cur !== stopAt) {
      const h = cur.__bh;
      if (h !== undefined && nodes[h] === cur) {
        if (fireOn(cur, evCode, name, e)) return;
      }
      if (cur === root) return;
      cur = cur.parentNode;
    }
  }

  // Firefox repeats the committed text in one more `input` after `compositionend`, which already sent it.
  function isRepeatedCommit(e) {
    const t = e.target;
    if (!t) return false;
    if (e._bwRepeat) return true;
    const committed = t._bwCommitted ?? null;
    t._bwCommitted = null;
    if (committed === null || e.isComposing || t._bwComposing) return false;
    if (!e.inputType?.includes("Composition") || committed !== String(t.value ?? "")) return false;
    e._bwRepeat = true; // An enclosing island's root sees the same event next.
    return true;
  }

  function ensureDelegated(evCode) {
    if (attached.has(evCode)) return;
    const name = EV_NAMES[evCode];
    if (!name) return;
    const fn = (e) => {
      if (evCode === 12 && isRepeatedCommit(e)) return;
      bubble(evCode, name, e, e.target);
    };
    root.addEventListener(name, fn);
    attached.set(evCode, [name, fn]);
    if (evCode === 12 && !compAttached) {
      compAttached = true;
      onCompStart = (e) => {
        if (!e.target) return;
        e.target._bwComposing = true;
        e.target._bwCommitted = null;
        e.target._bwHeld = null;
      };
      onCompEnd = (e) => {
        const el = e.target;
        if (!el) return;
        el._bwComposing = false;
        bubble(12, "input", { target: el, isComposing: false, stopPropagation: () => e.stopPropagation?.() }, el);
        const held = el._bwHeld ?? null;
        el._bwHeld = null;
        if (held !== null && el.value !== held) el.value = held;
        // Read after dispatch, so a value the app wrote back still counts as the committed one.
        el._bwCommitted = String(el.value ?? "");
      };
      root.addEventListener("compositionstart", onCompStart);
      root.addEventListener("compositionend", onCompEnd);
    }
  }

  function detachDelegated() {
    for (const [name, fn] of attached.values()) root.removeEventListener(name, fn);
    attached.clear();
    if (compAttached) {
      root.removeEventListener("compositionstart", onCompStart);
      root.removeEventListener("compositionend", onCompEnd);
      compAttached = false;
    }
  }

  const host = {
    root,
    isCurrentGen: (g) => g === gen,
    nodeByKey: (k) => keys.get(k) || null,
    sendLayout(buf) {
      const patch = call(ABI.LAYOUT, islandId, buf, "LAYOUT");
      if (patch.byteLength) applyPatch(patch, "layout", true);
    },
    sendFrame(buf) {
      const patch = call(ABI.FRAME, islandId, buf, "FRAME");
      // While a recovery runs the frame waits in its queue: keep the animation loop going.
      if (!patch.byteLength) return rec.recovering;
      applyPatch(patch, "frame", true);
      return true;
    },
    sendFetch(key, ok, status, body) {
      const inner = new Writer(8 + body.byteLength).u8(ok).u16(status).bytes(body).done();
      const msg = new Writer(16 + key.length + inner.byteLength).u8(2).str(key).bytes(inner).done();
      const patch = call(ABI.EVENT, islandId, msg, `FETCH:${key}`);
      if (patch.byteLength) applyPatch(patch, `fetch:${key}`);
    },
    sendLoad(key, ok, status, body) {
      const msg = new Writer(16 + key.length + body.byteLength).u8(3).str(key).u8(ok).u16(status).bytes(body).done();
      const patch = call(ABI.EVENT, islandId, msg, `LOAD:${key}`);
      if (patch.byteLength) applyPatch(patch, `load:${key}`);
    },
    sendSse(key, tag, id, name, data, retry = 0) {
      const iw = new Writer(64).u8(tag);
      if (tag === 1) iw.str(id).str(name).str(data);
      else if (tag === 2) iw.u32(retry);
      const inner = iw.done();
      const msg = new Writer(16 + key.length + inner.byteLength).u8(4).str(key).bytes(inner).done();
      const patch = call(ABI.EVENT, islandId, msg, `SSE:${key}`);
      if (patch.byteLength) applyPatch(patch, `sse:${name || tag}`);
    },
    sendTimer(key) {
      const msg = new Writer(16 + key.length).u8(5).str(key).done();
      const patch = call(ABI.EVENT, islandId, msg, `TIMER:${key}`);
      if (patch.byteLength) applyPatch(patch, `timer:${key}`);
    },
    sendRoute(path) {
      const msg = new Writer(16 + path.length).u8(6).str(path).done();
      const patch = call(ABI.EVENT, islandId, msg, "ROUTE");
      if (patch.byteLength) applyPatch(patch, "route");
    },
    sendShortcut(id, e) {
      const pl = encodeKeyPayload(e);
      const msg = new Writer(16 + id.length + pl.byteLength).u8(8).str(id).bytes(pl).done();
      const patch = call(ABI.EVENT, islandId, msg, `SHORTCUT:${id}`);
      if (patch.byteLength) applyPatch(patch, `shortcut:${id}`);
    },
  };

  let motion = motionMod ? motionMod.createMotion(host) : null;
  let motionQ = [];
  let motionLoading = false;
  function withMotion(curGen, fn) {
    if (motion) { fn(motion); return; }
    if (motionMod) { motion = motionMod.createMotion(host); fn(motion); return; }
    motionQ.push([curGen, fn]);
    if (!motionLoading) {
      motionLoading = true;
      loadMotionMod().then((m) => {
        motion = m.createMotion(host);
        const q = motionQ;
        motionQ = [];
        for (const [g, f] of q) if (g === gen) f(motion);
      });
    }
  }

  let net = netMod ? netMod.createNet(host, emitTrace) : null;
  let netQ = [];
  let netLoading = false;
  function withNet(curGen, fn) {
    if (net) { fn(net); return; }
    if (netMod) { net = netMod.createNet(host, emitTrace); fn(net); return; }
    netQ.push([curGen, fn]);
    if (!netLoading) {
      netLoading = true;
      loadNetMod().then((m) => {
        net = m.createNet(host, emitTrace);
        const q = netQ;
        netQ = [];
        for (const [g, f] of q) if (g === gen) f(net);
      });
    }
  }

  function applyPatch(bytes, reason, quiet = false) {
    const byteLen = bytes.byteLength;
    if (byteLen < 24) return { ok: true, adopted: 0, created: 0, ops: 0 };
    const hdv = new DataView(bytes.buffer, bytes.byteOffset, 24);
    const magic = hdv.getUint32(0, true);
    const ver = hdv.getUint16(4, true);
    const flags = hdv.getUint16(6, true);
    if (magic !== MAGIC || ver !== 4 || (flags & 1) === 0) {
      throw new Error(`bad BWOP header (${magic.toString(16)} v${ver} f${flags})`);
    }
    epoch = hdv.getUint32(8, true);
    const count = hdv.getUint32(12, true);
    const opsLen = hdv.getUint32(16, true);
    const strLen = hdv.getUint32(20, true);
    const opsEnd = 24 + opsLen;
    const strEnd = opsEnd + strLen;
    if (strEnd > byteLen) throw new Error("truncated BWOP frame");
    const decodedAll = strLen > 0 ? td.decode(bytes.subarray(opsEnd, strEnd)) : "";
    const binBytes = strEnd < byteLen ? bytes.subarray(strEnd, byteLen) : EMPTY;
    const r = new Reader(bytes.subarray(24, opsEnd), decodedAll, binBytes);
    let aims = null;
    let postCmds = null;
    let needFrame = null;
    let needCommit = false;
    let adopted = 0;
    let created = 0;
    let mismatch = false;
    let restoreMeta = null;
    let lastTplId = -1;
    let lastTpl = null;
    let frag = null;
    let fragPar = null;
    let fragParId = -1;
    const flushFrag = () => {
      if (frag && fragPar) fragPar.appendChild(frag);
      frag = null; fragPar = null; fragParId = -1;
    };
    const curGen = gen;
    const pushCmd = (fn) => { (postCmds || (postCmds = [])).push(fn); };

    for (let i = 0; i < count; i++) {
      const op = r.u8();
      if (frag && op !== 36 && op !== 7 && op !== 8 && op !== 9 && op !== 12 && op !== 37) flushFrag();
      switch (op) {
        case 1: { // CREATE_EL
          const h = r.u32(), tag = r.str(), keyId = r.u64();
          const el = document.createElement(tag);
          trackNode(h, el);
          if (keyId !== 0n) setKey(el, keyId);
          created++;
          break;
        }
        case 2: { // CREATE_TEXT
          const h = r.u32(), text = r.str();
          trackNode(h, document.createTextNode(text));
          created++;
          break;
        }
        case 3: { // CREATE_HTML
          const h = r.u32(), html = r.str();
          const span = document.createElement("span");
          span.innerHTML = html;
          trackNode(h, span);
          created++;
          break;
        }
        case 4: { // APPEND
          const p = nodes[r.u32()], c = nodes[r.u32()];
          if (p && c) p.appendChild(c);
          break;
        }
        case 5: { // INSERT_BEFORE
          const p = nodes[r.u32()], c = nodes[r.u32()], b = nodes[r.u32()];
          if (p && c) p.insertBefore(c, b || null);
          break;
        }
        case 6: { // REMOVE
          const h = r.u32();
          const el = nodes[h];
          if (el) {
            el.parentNode?.removeChild(el);
            dropSubtree(el);
          }
          break;
        }
        case 7: { // SET_TEXT
          const el = nodes[r.u32()], text = r.str();
          if (el && el.nodeValue !== text) el.nodeValue = text;
          break;
        }
        case 8: { // SET_ATTR
          const el = nodes[r.u32()], name = r.str(), val = r.str();
          if (el) {
            if (name === "class" && typeof el.className === "string") el.className = val;
            else el.setAttribute(name, val);
          }
          break;
        }
        case 9: { // DEL_ATTR
          const el = nodes[r.u32()], name = r.str();
          if (el) el.removeAttribute(name);
          break;
        }
        case 10: { // SET_PROP_STR
          const el = nodes[r.u32()], name = r.str();
          let val = r.str();
          if (el && name === "value") {
            // Writing now would break the composition, but WASM won't resend it: hold it for `compositionend`.
            el._bwHeld = el._bwComposing ? val : null;
            if (el._bwComposing) break;
          }
          if (el && el[name] !== val) {
            // Detach V8 SlicedString so non-form JS properties do not pin the frame arena.
            if (val.length >= 13 && strLen > 1024 && !(name === "value" && FORM_VAL_RE.test(el.tagName || ""))) {
              val = td.decode(te.encode(val));
            }
            el[name] = val;
          }
          break;
        }
        case 11: { // SET_PROP_BOOL
          const el = nodes[r.u32()], name = r.str(), val = r.u8() === 1;
          if (el && el[name] !== val) el[name] = val;
          break;
        }
        case 12: { // SET_HANDLERS
          const el = nodes[r.u32()], n = r.u16();
          if (n === 0) {
            if (el) { el.__bk = undefined; el.__bf = 0; el.__bs = undefined; el.__bl = undefined; }
          } else if (n === 1) {
            const evCode = r.u8(), flags = r.u8(), id = r.u64();
            if (el) {
              el.__bk = evCode; el.__bf = flags; el.__bs = id; el.__bl = undefined;
              if (!attached.has(evCode)) ensureDelegated(evCode);
            }
          } else {
            const bl = new Array(n * 3);
            for (let j = 0; j < n; j++) {
              const evCode = r.u8(), flags = r.u8(), id = r.u64();
              bl[j * 3] = evCode; bl[j * 3 + 1] = flags; bl[j * 3 + 2] = id;
              if (el && !attached.has(evCode)) ensureDelegated(evCode);
            }
            if (el) { el.__bk = undefined; el.__bf = 0; el.__bs = undefined; el.__bl = bl; }
          }
          break;
        }
        case 13: { // ADOPT_EL
          const h = r.u32(), p = nodes[r.u32()], ci = r.u32(), tag = r.str(), keyId = r.u64();
          const el = p?.childNodes?.[ci];
          if (el && el.nodeType === 1 && el.tagName.toLowerCase() === tag.toLowerCase()) {
            trackNode(h, el);
            if (keyId !== 0n) setKey(el, keyId);
            adopted++;
          } else {
            mismatch = true;
          }
          break;
        }
        case 14: { // ADOPT_TEXT
          const h = r.u32(), p = nodes[r.u32()], ci = r.u32(), text = r.str();
          let el = p?.childNodes?.[ci];
          if (!el && text === "" && p) {
            el = document.createTextNode("");
            p.appendChild(el);
            trackNode(h, el);
            adopted++;
          } else if (el && el.nodeType === 3) {
            trackNode(h, el);
            adopted++;
          } else {
            mismatch = true;
          }
          break;
        }
        case 15: { // SET_STYLE
          const el = nodes[r.u32()], prop = r.str(), val = r.str();
          if (el?.style) {
            const cur = el.style.getPropertyValue(prop);
            if (val === "") {
              if (cur !== "") el.style.removeProperty(prop);
            } else if (cur !== val) {
              el.style.setProperty(prop, val);
            }
          }
          break;
        }
        case 16: { // MEASURE_AIM
          (aims || (aims = [])).push({ springId: r.u64(), targetKey: r.u64(), containerKey: r.u64(), edge: r.u8() });
          break;
        }
        case 17: { // NEED_FRAME
          needFrame = r.u8() === 1;
          break;
        }
        case 18: { // CMD_FETCH
          const kind = r.u8(), key = r.str(), method = r.str(), url = r.str(), ct = r.str(), body = r.bytes().slice();
          const nh = r.u16(), hdrs = [];
          for (let j = 0; j < nh; j++) hdrs.push([r.str(), r.str()]);
          pushCmd(() => withNet(curGen, (n) => n.runFetch(kind, key, method, url, ct, body, hdrs, curGen)));
          break;
        }
        case 19: { const key = r.str(); if (net || netLoading) pushCmd(() => withNet(curGen, (n) => n.abortFetch(key))); break; }
        case 20: {
          const key = r.str(), url = r.str(), n = r.u16(), events = [];
          for (let j = 0; j < n; j++) events.push(r.str());
          pushCmd(() => withNet(curGen, (nm) => nm.openSse(key, url, events, curGen)));
          break;
        }
        case 21: { const key = r.str(); if (net || netLoading) pushCmd(() => withNet(curGen, (n) => n.closeSse(key))); break; }
        case 22: { const key = r.str(), ms = r.u32(); pushCmd(() => withNet(curGen, (n) => n.setTimer(key, ms, curGen))); break; }
        case 23: { const key = r.str(); if (net || netLoading) pushCmd(() => withNet(curGen, (n) => n.cancelTimer(key))); break; }
        case 24: { const keyId = r.u64(); pushCmd(() => keys.get(keyId)?.focus?.()); break; }
        case 25: { const url = r.str(), rep = r.u8() === 1; pushCmd(() => withNet(curGen, (n) => n.navigate(url, rep))); break; }
        case 26: { const on = r.u8() === 1; if (on || net || netLoading) pushCmd(() => withNet(curGen, (n) => n.setRouteSub(on))); break; }
        case 27: { // CLEAR_ROOT
          nodes = [root];
          root.__bh = 0;
          root.__bk = undefined; root.__bf = 0; root.__bs = undefined; root.__bl = undefined;
          keys.clear();
          root.textContent = "";
          break;
        }
        case 28: { // META_RESTORE
          restoreMeta = { status: r.u8(), note: r.str() };
          break;
        }
        case 29: { // SET_COLLAPSE
          const el = nodes[r.u32()], p = r.f32();
          if (el?.style) {
            if (p >= 0.999) {
              if (el.style.height !== "") el.style.removeProperty("height");
              if (el.style.overflow !== "") el.style.removeProperty("overflow");
            } else {
              const inner = el.firstElementChild;
              const full = inner ? inner.offsetHeight : el.scrollHeight;
              const nextH = `${Math.max(0, full * p).toFixed(2)}px`;
              if (el.style.overflow !== "hidden") el.style.overflow = "hidden";
              if (el.style.height !== nextH) el.style.height = nextH;
            }
          }
          break;
        }
        case 30: { // NEED_COMMIT
          needCommit = true;
          break;
        }
        case 31: { // CMD_SHORTCUTS
          const n = r.u16(), list = [];
          for (let j = 0; j < n; j++) list.push({ id: r.str(), key: r.str(), flags: r.u8() });
          if (n > 0 || net || netLoading) pushCmd(() => withNet(curGen, (nm) => nm.setShortcuts(list, curGen)));
          break;
        }
        case 32: { // CLEAR_CHILDREN
          const el = nodes[r.u32()];
          if (!el) break;
          if (el === root) {
            nodes = [root];
            root.__bh = 0;
            root.__bk = undefined; root.__bf = 0; root.__bs = undefined; root.__bl = undefined;
            keys.clear();
            root.textContent = "";
          } else {
            let ch = el.firstChild;
            while (ch) { dropSubtree(ch); ch = ch.nextSibling; }
            el.textContent = "";
          }
          break;
        }
        case 33: { // DEF_TEMPLATE
          const id = r.u32(), html = r.str();
          const t = document.createElement("template");
          t.innerHTML = html;
          templates.set(id, { proto: t.content ? t.content.firstChild : t.firstChild, steps: null, refs: null, leaf: false });
          lastTplId = -1;
          break;
        }
        case 34: { // CLONE_SEQ
          const id = r.u32(), base = r.u32(), keyId = r.u64();
          const entry = id === lastTplId ? lastTpl : (lastTplId = id, lastTpl = templates.get(id));
          const clone = entry?.proto ? entry.proto.cloneNode(true) : null;
          if (clone) {
            assignSeq(clone, base);
            if (keyId !== 0n) setKey(clone, keyId);
            created++;
          }
          break;
        }
        case 35: { // DEF_SLOTS
          const id = r.u32(), sflags = r.u8(), n = r.u32();
          const paths = new Array(n);
          for (let j = 0; j < n; j++) {
            const d = r.u8(), path = new Uint32Array(d);
            for (let k = 0; k < d; k++) path[k] = r.v32();
            paths[j] = path;
          }
          const entry = templates.get(id);
          if (entry) {
            const steps = new Array(n);
            for (let j = 0; j < n; j++) {
              const pj = paths[j];
              let bestFrom = 0, bestLen = 0;
              for (let q = 0; q < j; q++) {
                const pq = paths[q];
                if (pq.length >= pj.length || pq.length <= bestLen) continue;
                let ok = true;
                for (let m = 0; m < pq.length; m++) if (pq[m] !== pj[m]) { ok = false; break; }
                if (ok) { bestFrom = q + 1; bestLen = pq.length; }
              }
              steps[j] = { from: bestFrom, rel: bestLen ? pj.subarray(bestLen) : pj };
            }
            entry.steps = steps;
            entry.refs = new Array(n + 1).fill(null);
            entry.leaf = (sflags & 1) !== 0;
          }
          lastTplId = -1;
          break;
        }
        case 36: { // SPAWN_SLOTS
          const id = r.u32(), attach = r.u32(), base = r.u32();
          const entry = id === lastTplId ? lastTpl : (lastTplId = id, lastTpl = templates.get(id));
          const clone = entry?.proto ? entry.proto.cloneNode(true) : null;
          if (!clone) {
            const nt = r.u8(); for (let j = 0; j < nt; j++) { r.u8(); r.v32(); r.v32(); }
            const nb = r.u8(); for (let j = 0; j < nb; j++) { r.u8(); r.u8(); r.u32(); }
            break;
          }
          const steps = entry.steps;
          const refs = entry.refs || (entry.refs = [null]);
          refs[0] = clone;
          clone.__bh = base;
          nodes[base] = clone;
          if (steps) {
            const sc = steps.length;
            for (let j = 0; j < sc; j++) {
              const st = steps[j];
              let cur = refs[st.from];
              const rel = st.rel;
              for (let k = 0; k < rel.length && cur; k++) {
                let idx = rel[k];
                cur = cur.firstChild;
                while (idx-- > 0 && cur) cur = cur.nextSibling;
              }
              refs[j + 1] = cur;
              if (cur) { const did = base + 1 + j; cur.__bh = did; nodes[did] = cur; }
            }
            if (entry.leaf) clone.__bspan = sc;
          } else if (entry.leaf) {
            clone.__bspan = 0;
          }
          const nt = r.u8();
          for (let j = 0; j < nt; j++) {
            const off = r.u8(), v = r.str(), tn = refs[off];
            if (tn) tn.nodeValue = v;
          }
          const nb = r.u8();
          for (let j = 0; j < nb; j++) {
            const off = r.u8(), ev = r.u8(), sl = r.u32(), el = refs[off];
            if (el) {
              bindOne(el, ev, ev === 36 ? 1 : 0, sl);
              if (!attached.has(ev)) ensureDelegated(ev);
            }
          }
          if (attach !== 0) {
            const pid = attach - 1;
            if (pid !== fragParId) {
              flushFrag();
              const par = nodes[pid];
              if (par) {
                if (typeof document.createDocumentFragment === "function") {
                  frag = document.createDocumentFragment();
                  fragPar = par;
                  fragParId = pid;
                  frag.appendChild(clone);
                } else {
                  par.appendChild(clone);
                }
              }
            } else {
              frag.appendChild(clone);
            }
          }
          created++;
          break;
        }
        case 37: { // BIND_EVENT (slots single-binding, u32 slot)
          const el = nodes[r.u32()], ev = r.u8(), fl = r.u8(), sl = r.u32();
          if (el) {
            bindOne(el, ev, fl, sl);
            if (!attached.has(ev)) ensureDelegated(ev);
          }
          break;
        }
        case 38: { // CMD_CAP (opt-in canvas2d / gpu / audio)
          const kind = r.u8(), sel = r.str(), data = r.bytes().slice();
          pushCmd(() => {
            const name = CAP_NAMES[kind];
            const fn = typeof window !== "undefined" && window.__bw_caps?.[name];
            if (!fn) return;
            if (kind === 3) fn(data);
            else {
              const el = sel ? (root.querySelector?.(sel) || document.querySelector?.(sel)) : null;
              if (el) fn(el, data);
            }
          });
          break;
        }
        default:
          throw new Error(`unknown BWOP opcode ${op}`);
      }
    }
    flushFrag();
    if (lastTpl !== null) {
      for (const e of templates.values()) if (e.refs) e.refs.fill(null);
    }

    if (mismatch) return { ok: false, adopted, created, ops: count, restoreMeta };
    if (aims) withMotion(curGen, (m) => m.measure(aims));
    else if (motion && !quiet && reason !== "layout" && reason !== "frame") motion.clearAims();
    if (needFrame === true) withMotion(curGen, (m) => m.setNeedFrame(true));
    else if (needFrame === false && (motion || motionLoading)) withMotion(curGen, (m) => m.setNeedFrame(false));
    if (postCmds) for (const fn of postCmds) fn();
    if (needCommit && curGen === gen) {
      const cp = call(ABI.COMMIT, islandId, EMPTY, "COMMIT:exit");
      if (cp.byteLength) applyPatch(cp, "exit-unmount", true);
    }
    if (!quiet) {
      emitTrace("bwop", () => ({ reason, ops: count, bytes: byteLen, adopted, created, epoch }));
    }
    return { ok: true, adopted, created, ops: count, restoreMeta };
  }

  // ── Error boundaries ────────────────────────────────────────────────────────
  // A trap ends the Wasm call and can leave the instance in any state, so the island moves
  // to a fresh instance (blood-fault.js, loaded on the first trap): restore the last
  // checkpoint, replay every input since, then mark the failed boundary. Islands have no
  // imports, so their inputs are all that can differ between runs. Inputs that arrive while
  // that runs wait in a queue.
  const LOGGED = new Set([ABI.EVENT, ABI.COMMIT, ABI.FRAME, ABI.LAYOUT, ABI.ADOPT]);
  const rec = {
    checkpoint: null, log: [], logBytes: 0, faults: [], recovering: false, dead: false, due: false, queue: null,
    noSnap: false, snapTrap: null,
  };

  function call(op, arg, input = EMPTY, label = `op_${op}`, copy = false) {
    if (rec.dead) return EMPTY;
    if (!rec.recovering && rt.poisoned) startRecovery(null);
    if (rec.recovering) {
      if (LOGGED.has(op)) rec.queue.push([op, input.slice(), label]);
      return EMPTY;
    }
    // A due checkpoint waits for the next call: SNAPSHOT reuses the output buffer that the
    // previous call's patch still sits in.
    if (rec.due) {
      rec.due = false;
      checkpoint();
      if (rt.poisoned) {
        // The SNAPSHOT itself trapped: recover first, and run this input after.
        if (LOGGED.has(op)) rec.queue.push([op, input.slice(), label]);
        return EMPTY;
      }
    }
    let out;
    try {
      out = rt.call(op, arg, input, label, copy);
    } catch (err) {
      if (!err.bwTrap) throw err;
      startRecovery({ op, input: input.slice(), label, trap: err.bwTrap });
      return EMPTY;
    }
    if (LOGGED.has(op)) note(op, input);
    return out;
  }

  // Past 32 inputs or 64 KB, the next call takes a new checkpoint and the log starts over.
  // Without SNAPSHOT (serve_lite, or after one trapped) the log runs from the last checkpoint
  // or OPEN up to 1 MB; past that it goes, and a recovery starts the island from its props.
  function note(op, input) {
    if (rec.log === null) return;
    rec.log.push([op, input.slice()]);
    rec.logBytes += input.byteLength + 16;
    if (rec.noSnap) {
      if (rec.logBytes > 1 << 20) rec.log = null;
    } else if (rec.log.length >= 32 || rec.logBytes >= 65536) {
      rec.due = true;
    }
  }

  // A SNAPSHOT that traps poisons the instance: start recovery, counted as a fault, and stop
  // taking snapshots, since the same state would trap again.
  function checkpoint() {
    let snap = EMPTY;
    try {
      snap = rt.call(ABI.SNAPSHOT, islandId, EMPTY, "SNAPSHOT", true);
    } catch (err) {
      if (!err.bwTrap) throw err;
      rec.noSnap = true;
      startRecovery({ op: null, input: EMPTY, label: "SNAPSHOT", trap: err.bwTrap });
      return;
    }
    if (snap.byteLength) {
      rec.checkpoint = snap;
      rec.log = [];
      rec.logBytes = 0;
    } else {
      rec.noSnap = true;
    }
  }

  const fctx = {
    rec, islandId, partName, root, propBytes, reduced, Writer, note, checkpoint,
    get rt() { return rt; },
    set rt(next) { rt = next; },
    get openIn() { return openIn; },
    apply(patch, why) { if (patch.byteLength) applyPatch(patch, why); },
    // Replies and frames meant for the island as it was are dropped from here on.
    stopEffects() {
      gen += 1;
      motionQ = [];
      netQ = [];
      motion?.stop();
      net?.stopAll();
    },
    die(why) {
      fctx.stopEffects();
      rec.dead = true;
      root.setAttribute("data-bw-faulted", why);
      root.inert = true;
    },
  };

  function startRecovery(fault) {
    if (rec.recovering) return;
    rec.recovering = true;
    rec.queue = [];
    loadFaultMod()
      .then((m) => m.recover(fctx, fault))
      .catch(() => fctx.die(fault ? fault.trap.name : "lost"))
      .finally(() => {
        rec.recovering = false;
        const queued = rec.queue;
        rec.queue = null;
        for (const [op, input, label] of queued) fctx.apply(call(op, islandId, input, label), "queued");
      });
  }

  root.addEventListener("click", (e) => {
    if (faultMod && e.target?.closest?.("[data-bw-remount]")) faultMod.remount(fctx);
  });

  // Open + adopt SSR HTML (falling back to clean remount on mismatch).
  const openIn = new Writer(32 + propBytes.byteLength).str(partName).u8(reduced).bytes(propBytes).done();
  call(ABI.OPEN, islandId, openIn, "OPEN");
  const hasSsr = root.childNodes.length > 0;
  let bootRes;
  if (hasSsr) {
    const adoptPatch = call(ABI.ADOPT, islandId, EMPTY, "ADOPT");
    bootRes = applyPatch(adoptPatch, "adopt");
    if (!bootRes.ok) {
      console.warn("blood-web: SSR mismatch; remounting island", partName);
      const remount = call(ABI.COMMIT, islandId, new Uint8Array([1]), "COMMIT:remount");
      bootRes = applyPatch(remount, "remount");
    }
  } else {
    const mountPatch = call(ABI.COMMIT, islandId, EMPTY, "COMMIT:mount");
    bootRes = applyPatch(mountPatch, "mount");
  }
  root.setAttribute("data-bw-hydrated", "1");
  checkpoint();
  emitTrace("hydrated", () => ({
    part: partName, adopted: bootRes.adopted, created: bootRes.created, wasmBytes: rt.wasmBytes,
  }));

  // Atomic, rollback-safe WASM HMR swap: SNAPSHOT -> new instance -> RESTORE -> COMMIT.
  async function swap(url, meta = {}) {
    const t0 = performance.now();
    const nextRt = await loadWasmInstance(url, { noStore: true });
    const instMs = Math.round(performance.now() - t0);

    const active = document.activeElement;
    const focusKey = active && root.contains(active) ? (active.__bkey || 0n) : 0n;
    const selStart = focusKey && typeof active.selectionStart === "number" ? active.selectionStart : null;
    const selEnd = focusKey && typeof active.selectionEnd === "number" ? active.selectionEnd : null;
    const scrollX = window.scrollX, scrollY = window.scrollY;

    const snap = rt.call(ABI.SNAPSHOT, islandId, EMPTY, "SNAPSHOT", true);
    const restoreIn = new Writer(32 + propBytes.byteLength + snap.byteLength)
      .str(partName).u8(reduced).bytes(propBytes).bytes(snap).done();

    let restoreOut, commitPatch;
    try {
      restoreOut = nextRt.call(ABI.RESTORE, islandId, restoreIn, "RESTORE", true);
      commitPatch = nextRt.call(ABI.COMMIT, islandId, EMPTY, "COMMIT:hmr", true);
    } catch (err) {
      try { nextRt.call(ABI.CLOSE, islandId, EMPTY, "CLOSE"); } catch {}
      throw err;
    }

    const rr = new Reader(restoreOut);
    const status = restoreOut.byteLength ? rr.u8() : 2;
    const note = restoreOut.byteLength > 1 ? rr.str() : "restored";

    const oldRt = rt;
    gen += 1;
    motionQ = [];
    netQ = [];
    motion?.stop();
    net?.stopAll();
    templates.clear();
    rt = nextRt;
    try { oldRt.call(ABI.CLOSE, islandId, EMPTY, "CLOSE"); } catch {}

    const res = applyPatch(commitPatch, "hmr-swap");
    // The new instance is the old snapshot restored and committed: make that the checkpoint,
    // so a recovery before the next snapshot rebuilds this, not the island before the swap.
    rec.checkpoint = snap;
    rec.log = [[ABI.COMMIT, EMPTY]];
    rec.logBytes = 16;
    checkpoint();
    if (focusKey) {
      const target = keys.get(focusKey);
      if (target && typeof target.focus === "function") {
        target.focus({ preventScroll: true });
        if (selStart !== null && typeof target.setSelectionRange === "function") {
          try { target.setSelectionRange(selStart, selEnd ?? selStart); } catch {}
        }
      }
    }
    window.scrollTo(scrollX, scrollY);

    const swapMs = Math.round(performance.now() - t0);
    return {
      status, note, snapBytes: snap.byteLength, patchBytes: commitPatch.byteLength,
      ops: res.ops, created: res.created, instMs, swapMs, buildMs: meta.elapsed_ms ?? 0,
    };
  }

  function refreshLoads() {
    const patch = call(ABI.EVENT, islandId, new Uint8Array([7]), "REFRESH_ALL");
    if (patch.byteLength) applyPatch(patch, "refresh-all");
  }

  function unmount() {
    gen += 1;
    motionQ = [];
    netQ = [];
    motion?.stop();
    net?.stopAll();
    detachDelegated();
    nodes = [];
    keys.clear();
    templates.clear();
    try { rt.call(ABI.CLOSE, islandId, EMPTY, "CLOSE"); } catch {}
    root.removeAttribute("data-bw-hydrated");
  }

  function recoveryStats() {
    return {
      logInputs: rec.log ? rec.log.length : -1, logBytes: rec.logBytes, checkpoint: !!rec.checkpoint,
      dead: rec.dead, recovering: rec.recovering,
    };
  }

  return { partName, root, swap, refreshLoads, unmount, recoveryStats };
}
