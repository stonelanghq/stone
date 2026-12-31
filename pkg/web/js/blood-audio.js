// blood-audio.js — dependency-free BWAU v1 coarse-buffer PCM Web Audio applier.
// Mirrors pkg/web/audio.blood byte-for-byte. Registers window.__bw_caps.audio.

const MAGIC = 0x55415742; // "BWAU" LE

let ctx = null;
let master = null;
let masterGainValue = 1;
let muted = false;
let resumeAfterHidden = false;
let visibilityHooked = false;

const buffers = new Map(); // sample id -> AudioBuffer
const voices = new Map(); // voice id -> { voiceId, id, src, gain, panner, retired }
const pendingUrls = new Map(); // sample id -> Promise (in-flight load_url fetch/decode)
const queuedPlays = new Map(); // sample id -> queued play requests awaiting decode
const td = new TextDecoder("utf-8");

let workletNode = null;
let workletGain = null;
let workletToken = 0;
let workletReleasePending = false;
const workletModules = new WeakMap(); // AudioContext -> Map<url, Promise>
const workletWasm = new Map(); // wasm url -> Promise<{ bytes: ArrayBuffer, mod: WebAssembly.Module }>

function audioCtor() {
  if (typeof window !== "undefined") {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) return AC;
  }
  if (typeof globalThis !== "undefined") {
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (AC) return AC;
  }
  return null;
}

function hookVisibility() {
  if (visibilityHooked) return;
  if (typeof document === "undefined" || typeof document.addEventListener !== "function") return;
  visibilityHooked = true;
  document.addEventListener("visibilitychange", () => {
    if (!ctx) return;
    if (document.visibilityState === "hidden") {
      if (ctx.state === "running" && typeof ctx.suspend === "function") {
        resumeAfterHidden = true;
        const p = ctx.suspend();
        if (p && typeof p.catch === "function") p.catch(() => {});
      }
    } else if (resumeAfterHidden) {
      resumeAfterHidden = false;
      if (typeof ctx.resume === "function") {
        const p = ctx.resume();
        if (p && typeof p.catch === "function") p.catch(() => {});
      }
    }
  });
}

function ensureContext() {
  if (ctx) return ctx;
  const AC = audioCtor();
  if (!AC) return null;
  try {
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : masterGainValue;
    master.connect(ctx.destination);
    hookVisibility();
  } catch {
    ctx = null;
    master = null;
    return null;
  }
  return ctx;
}

function unlockAudio() {
  const c = ensureContext();
  if (!c) return;
  if (c.state === "suspended" && typeof c.resume === "function") {
    const p = c.resume();
    if (p && typeof p.catch === "function") p.catch(() => {});
  }
}

function setMuted(m) {
  muted = !!m;
  if (master) master.gain.value = muted ? 0 : masterGainValue;
}

function setMasterGain(gain) {
  masterGainValue = Number.isFinite(gain) ? gain : 1;
  if (master) master.gain.value = muted ? 0 : masterGainValue;
}

function loadPcm(id, sampleRate, channels, sampleCount, dataOff, bytes, opsEnd, dv) {
  const ch = channels > 0 ? Math.min(32, channels) : 1;
  let sr = sampleRate > 0 ? sampleRate : 48000;
  if (sr < 8000) sr = 8000;
  else if (sr > 96000) sr = 96000;
  const base = opsEnd + dataOff;
  if (base > bytes.byteLength) return;
  const availSamples = Math.floor((bytes.byteLength - base) / 4);
  let frames = Math.floor(sampleCount / ch);
  const maxFrames = Math.floor(availSamples / ch);
  if (frames > maxFrames) frames = maxFrames;
  if (frames <= 0) return;
  const c = ensureContext();
  if (!c) return;
  let buf;
  try {
    buf = c.createBuffer(ch, frames, sr);
  } catch {
    return;
  }
  const absBase = bytes.byteOffset + base;
  if (ch === 1 && (absBase & 3) === 0) {
    buf.getChannelData(0).set(new Float32Array(bytes.buffer, absBase, frames));
  } else {
    for (let c0 = 0; c0 < ch; c0++) {
      const dst = buf.getChannelData(c0);
      for (let f = 0; f < frames; f++) {
        dst[f] = dv.getFloat32(base + (f * ch + c0) * 4, true);
      }
    }
  }
  buffers.set(id, buf);
}

function retireVoice(v) {
  if (!v || v.retired) return;
  v.retired = true;
  try { v.src.disconnect(); } catch {}
  try { v.gain.disconnect(); } catch {}
  try { v.panner?.disconnect(); } catch {}
  const cur = voices.get(v.voiceId);
  if (cur && cur.src === v.src) voices.delete(v.voiceId);
}

function setParam(param, value, rampS, now) {
  if (!param) return;
  if (Number.isFinite(rampS) && rampS > 0) {
    try {
      if (typeof param.cancelAndHoldAtTime === "function") {
        param.cancelAndHoldAtTime(now);
      } else if (typeof param.cancelScheduledValues === "function") {
        param.cancelScheduledValues(now);
        param.setValueAtTime(param.value, now);
      }
      param.linearRampToValueAtTime(value, now + rampS);
      return;
    } catch {}
  }
  try {
    if (typeof param.cancelScheduledValues === "function") param.cancelScheduledValues(now);
  } catch {}
  param.value = value;
}

function clampRate(rate) {
  if (!Number.isFinite(rate) || rate <= 0) return 1;
  return Math.max(0.01, Math.min(16, rate));
}

function stopVoice(voiceId, fadeS) {
  for (const [sid, q] of queuedPlays) {
    const next = q.filter((it) => it.voiceId !== voiceId);
    if (next.length === q.length) continue;
    if (next.length) queuedPlays.set(sid, next);
    else queuedPlays.delete(sid);
  }
  const v = voices.get(voiceId);
  if (!v) return;
  voices.delete(voiceId);
  const fade = Number.isFinite(fadeS) && fadeS > 0 ? fadeS : 0;
  const c = ctx;
  if (fade > 0.001 && c) {
    const now = c.currentTime;
    setParam(v.gain.gain, 0, fade, now);
    try {
      v.src.stop(now + fade + 0.02);
    } catch {
      retireVoice(v);
    }
  } else {
    try { v.src.stop(); } catch {}
    retireVoice(v);
  }
}

function playSound(id, voiceId, gain, rate, pan, loopOn, delayS) {
  if (pendingUrls.has(id) && !buffers.has(id)) {
    let q = queuedPlays.get(id);
    if (!q) q = [];
    q = q.filter((it) => it.voiceId !== voiceId);
    q.push({ voiceId, gain, rate, pan, loopOn, delayS });
    queuedPlays.set(id, q);
    return;
  }
  const c = ensureContext();
  if (!c) return;
  const buf = buffers.get(id);
  if (!buf) return;
  if (voices.has(voiceId)) stopVoice(voiceId, 0);
  const src = c.createBufferSource();
  src.buffer = buf;
  src.loop = !!loopOn;
  try { src.playbackRate.value = clampRate(rate); } catch {}
  const g = c.createGain();
  g.gain.value = Number.isFinite(gain) ? Math.max(0, gain) : 1;
  let panner = null;
  if (pan !== 0 && typeof c.createStereoPanner === "function") {
    panner = c.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, Number.isFinite(pan) ? pan : 0));
  }
  src.connect(g);
  if (panner) {
    g.connect(panner);
    panner.connect(master);
  } else {
    g.connect(master);
  }
  const voice = { voiceId, id, src, gain: g, panner, retired: false };
  src.onended = () => retireVoice(voice);
  voices.set(voiceId, voice);
  const delay = Number.isFinite(delayS) && delayS > 0 ? delayS : 0;
  try {
    src.start(c.currentTime + delay);
  } catch {
    retireVoice(voice);
  }
}

function setVoiceGain(voiceId, gain, rampS) {
  const v = voices.get(voiceId);
  if (!v || !ctx) return;
  const g = Number.isFinite(gain) ? Math.max(0, gain) : 1;
  setParam(v.gain.gain, g, rampS, ctx.currentTime);
}

function setVoiceRate(voiceId, rate, rampS) {
  const v = voices.get(voiceId);
  if (!v || !ctx) return;
  setParam(v.src.playbackRate, clampRate(rate), rampS, ctx.currentTime);
}

function unloadSample(id) {
  buffers.delete(id);
  pendingUrls.delete(id);
  queuedPlays.delete(id);
  const victims = [];
  for (const [vid, v] of voices) {
    if (v.id === id) victims.push(vid);
  }
  for (const vid of victims) stopVoice(vid, 0);
}

function loadUrl(id, url) {
  if (!url) return;
  if (pendingUrls.has(id) || buffers.has(id)) return;
  const c = ensureContext();
  if (!c) return;
  const fetchFn = (typeof window !== "undefined" && window.fetch) || (typeof fetch !== "undefined" ? fetch : null);
  if (typeof fetchFn !== "function") return;
  let p;
  p = Promise.resolve(fetchFn(url))
    .then((res) => {
      if (!res || res.ok === false) throw new Error("audio fetch failed");
      return res.arrayBuffer();
    })
    .then((ab) => c.decodeAudioData(ab))
    .then((buf) => {
      if (pendingUrls.get(id) !== p) return;
      pendingUrls.delete(id);
      buffers.set(id, buf);
      const q = queuedPlays.get(id);
      queuedPlays.delete(id);
      if (q) {
        for (const it of q) playSound(id, it.voiceId, it.gain, it.rate, it.pan, it.loopOn, it.delayS);
      }
    })
    .catch(() => {
      if (pendingUrls.get(id) === p) {
        pendingUrls.delete(id);
        queuedPlays.delete(id);
      }
    });
  pendingUrls.set(id, p);
}

function cleanupWorkletNode(node) {
  if (workletNode === node) workletNode = null;
  if (node) {
    try { if (node.port) node.port.onmessage = null; } catch {}
    try { if ("onaudioprocess" in node) node.onaudioprocess = null; } catch {}
    try { node.disconnect(); } catch {}
  }
  if (workletGain) {
    try { workletGain.disconnect(); } catch {}
    workletGain = null;
  }
}

function stopWorklet() {
  workletToken++;
  workletReleasePending = false;
  const n = workletNode;
  if (n) {
    try { n.port.postMessage({ type: "stop" }); } catch {}
  }
  cleanupWorkletNode(n);
}

function addWorkletModule(c, url) {
  let m = workletModules.get(c);
  if (!m) { m = new Map(); workletModules.set(c, m); }
  if (m.has(url)) return m.get(url);
  const p = Promise.resolve().then(() => c.audioWorklet.addModule(url)).catch((err) => {
    if (m.get(url) === p) m.delete(url);
    throw err;
  });
  m.set(url, p);
  return p;
}

function loadWorkletWasm(url) {
  if (workletWasm.has(url)) return workletWasm.get(url);
  const fetchFn = (typeof window !== "undefined" && window.fetch) || (typeof fetch !== "undefined" ? fetch : null);
  if (typeof fetchFn !== "function") return Promise.reject(new Error("fetch unavailable"));
  const p = Promise.resolve(fetchFn(url))
    .then((res) => {
      if (!res || res.ok === false) throw new Error("wasm fetch failed: " + url);
      return res.arrayBuffer();
    })
    .then((bytes) => WebAssembly.compile(bytes).then((mod) => ({ bytes, mod })))
    .catch((err) => {
      if (workletWasm.get(url) === p) workletWasm.delete(url);
      throw err;
    });
  workletWasm.set(url, p);
  return p;
}

async function createScriptSeqNode(c, mod, opts) {
  const MAX_CHUNK = 256, EV_STRIDE = 16, PACKED_BYTES = 2688;
  const inst = await WebAssembly.instantiate(mod, {});
  const W = inst.exports;
  if (typeof W.__wasm_call_ctors === "function") W.__wasm_call_ctors();
  const sr = opts.sampleRate || 48000;
  const packed = typeof W.blood_seq_open === "function";
  let handle = 0, bufPtr = 0, outLPtr = 0, outRPtr = 0, metersPtr = 0, eventsPtr = 0, statePtr = 0;
  let memBuf = null, outL, outR, meters, events, state;
  let stopped = false, releasing = false, closed = false;
  const bindViews = () => {
    memBuf = W.memory.buffer;
    if (packed) {
      outL = new Float32Array(memBuf, bufPtr, MAX_CHUNK);
      outR = new Float32Array(memBuf, bufPtr + 1024, MAX_CHUNK);
      meters = new Float32Array(memBuf, bufPtr + 2048, 16);
      events = new Float32Array(memBuf, bufPtr + 2112, EV_STRIDE * 8);
      state = new Int32Array(memBuf, bufPtr + 2624, 16);
    } else {
      outL = new Float32Array(memBuf, outLPtr, MAX_CHUNK);
      outR = new Float32Array(memBuf, outRPtr, MAX_CHUNK);
      meters = new Float32Array(memBuf, metersPtr, 16);
      events = new Float32Array(memBuf, eventsPtr, EV_STRIDE * 8);
      state = new Int32Array(memBuf, statePtr, 16);
    }
  };
  const closeWasm = () => {
    if (!packed || closed) return;
    closed = true;
    try { if (typeof W.blood_seq_close === "function") W.blood_seq_close(handle); } catch {}
  };
  if (packed) {
    handle = W.blood_seq_open(sr);
    bufPtr = W.blood_alloc(PACKED_BYTES, 16) >>> 0;
    bindViews();
    if (typeof W.blood_seq_cmd === "function") {
      W.blood_seq_cmd(handle, 4, opts.variantId | 0, 0);
      if (opts.autoStart) W.blood_seq_cmd(handle, 3, opts.trackId | 0, opts.phaseId | 0);
    }
  } else {
    W.blood_seq_init(sr);
    if (typeof W.blood_alloc === "function" && typeof W.blood_free === "function") {
      const reserve = W.blood_alloc(1 << 19, 16);
      if (reserve) W.blood_free(reserve, 1 << 19);
    }
    outLPtr = W.blood_seq_out_l_ptr() >>> 0;
    outRPtr = W.blood_seq_out_r_ptr() >>> 0;
    metersPtr = W.blood_seq_meters_ptr() >>> 0;
    eventsPtr = W.blood_seq_events_ptr() >>> 0;
    statePtr = W.blood_seq_state_ptr() >>> 0;
    bindViews();
    if (typeof W.blood_seq_set_variant === "function") W.blood_seq_set_variant(opts.variantId | 0);
    if (opts.autoStart) W.blood_seq_start(opts.trackId | 0, opts.phaseId | 0);
  }
  const node = c.createScriptProcessor(2048, 0, 2);
  const port = {
    onmessage: null,
    postMessage(msg) {
      if (!msg || stopped) return;
      if (packed) {
        switch (msg.type) {
          case "setVariant": W.blood_seq_cmd(handle, 4, msg.variantId | 0, 0); break;
          case "start":
            releasing = false;
            if (msg.variantId !== undefined) W.blood_seq_cmd(handle, 4, msg.variantId | 0, 0);
            W.blood_seq_cmd(handle, 3, msg.trackId | 0, msg.phaseId | 0);
            break;
          case "jump": releasing = false; W.blood_seq_cmd(handle, 2, msg.phaseId | 0, 0); break;
          case "stepLead": W.blood_seq_cmd(handle, 5, 0, 0); break;
          case "release": releasing = true; W.blood_seq_cmd(handle, 1, 0, 0); break;
          case "stop": W.blood_seq_cmd(handle, 0, 0, 0); closeWasm(); stopped = true; break;
        }
        return;
      }
      switch (msg.type) {
        case "setVariant": if (typeof W.blood_seq_set_variant === "function") W.blood_seq_set_variant(msg.variantId | 0); break;
        case "start":
          releasing = false;
          if (typeof W.blood_seq_set_variant === "function" && msg.variantId !== undefined) W.blood_seq_set_variant(msg.variantId | 0);
          W.blood_seq_start(msg.trackId | 0, msg.phaseId | 0);
          break;
        case "jump": releasing = false; W.blood_seq_jump(msg.phaseId | 0); break;
        case "stepLead": W.blood_seq_step_lead(); break;
        case "release": releasing = true; W.blood_seq_release(); break;
        case "stop": W.blood_seq_stop(); stopped = true; break;
      }
    },
  };
  const snapMeters = () => Array.from(meters.subarray(0, 13));
  node.port = port;
  node.onaudioprocess = (e) => {
    const ob = e.outputBuffer;
    const chL = ob.getChannelData(0);
    const chR = ob.numberOfChannels > 1 ? ob.getChannelData(1) : null;
    if (stopped) { chL.fill(0); if (chR) chR.fill(0); return; }
    let off = 0, batched = null;
    while (off < chL.length) {
      const chunk = Math.min(MAX_CHUNK, chL.length - off);
      const evCount = (packed ? W.blood_seq_render_into(handle, chunk, bufPtr, PACKED_BYTES) : W.blood_seq_render(chunk)) | 0;
      if (memBuf !== W.memory.buffer) bindViews();
      chL.set(outL.subarray(0, chunk), off);
      if (chR) chR.set(outR.subarray(0, chunk), off);
      if (evCount > 0) {
        if (!batched) batched = [];
        const n = Math.min(evCount, 8);
        for (let k = 0; k < n; k++) {
          const b = k * EV_STRIDE;
          for (let j = 0; j < 12; j++) batched.push(events[b + j]);
        }
      }
      off += chunk;
    }
    if (batched) port.onmessage?.({ data: { type: "events", ev: batched, m: snapMeters() } });
    else port.onmessage?.({ data: { type: "meters", m: snapMeters() } });
    if (releasing && state[1] === 0 && state[0] === 0) {
      releasing = false;
      stopped = true;
      closeWasm();
      port.onmessage?.({ data: { type: "released" } });
    }
  };
  return node;
}

function startWorklet(workletUrl, wasmUrl, trackId, variantId, phaseId, gain, onMsg) {
  stopWorklet();
  const token = workletToken;
  const c = ensureContext();
  if (!c) { onMsg?.("x:no audio context"); return; }
  unlockAudio();
  (async () => {
    try {
      const canWorklet = typeof c.audioWorklet?.addModule === "function" && typeof AudioWorkletNode === "function";
      const addP = canWorklet ? addWorkletModule(c, workletUrl).then(() => null, (e) => e) : Promise.resolve(new Error("AudioWorklet unavailable"));
      const [addErr, wasm] = await Promise.all([addP, loadWorkletWasm(wasmUrl)]);
      if (token !== workletToken) return;
      const baseOpts = { sampleRate: c.sampleRate, trackId, variantId, phaseId, autoStart: true };
      let node = null;
      let workletErr = addErr;
      if (!addErr) {
        const nodeOpts = (extra) => ({
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          processorOptions: { ...baseOpts, ...extra },
        });
        try {
          node = new AudioWorkletNode(c, "blood-wasm-seq", nodeOpts({ wasmModule: wasm.mod }));
        } catch {
          try {
            node = new AudioWorkletNode(c, "blood-wasm-seq", nodeOpts({ wasmBytes: wasm.bytes.slice(0) }));
          } catch (err2) {
            workletErr = err2;
          }
        }
      }
      if (!node) {
        if (typeof c.createScriptProcessor !== "function") throw workletErr || new Error("AudioWorklet unavailable");
        node = await createScriptSeqNode(c, wasm.mod, baseOpts);
        if (token !== workletToken) {
          try { node.port.postMessage({ type: "stop" }); } catch {}
          return;
        }
      }
      const g = c.createGain();
      g.gain.value = Number.isFinite(gain) ? gain : 1;
      node.connect(g);
      g.connect(master);
      workletNode = node;
      workletGain = g;
      if (workletReleasePending) {
        workletReleasePending = false;
        try { node.port.postMessage({ type: "release" }); } catch {}
      }
      node.port.onmessage = (e) => {
        const msg = e.data;
        if (!msg || token !== workletToken) return;
        switch (msg.type) {
          case "events":
            onMsg?.("e:" + (msg.ev || []).join(",") + "|" + (msg.m || []).join(","));
            break;
          case "meters":
            onMsg?.("m:" + (msg.m || []).join(","));
            break;
          case "released":
            onMsg?.("r");
            cleanupWorkletNode(node);
            break;
          case "error":
            onMsg?.("x:" + (msg.message || "worklet error"));
            cleanupWorkletNode(node);
            break;
        }
      };
      if ("onprocessorerror" in node) {
        node.onprocessorerror = () => {
          if (token !== workletToken) return;
          onMsg?.("x:worklet processor error");
          cleanupWorkletNode(node);
        };
      }
    } catch (err) {
      if (token === workletToken) onMsg?.("x:" + String(err?.message || err));
    }
  })();
}

function workletCmd(cmd, a, b) {
  if (cmd === 0) { stopWorklet(); return; }
  if (cmd === 6) {
    if (workletGain) workletGain.gain.value = a / 1000;
    return;
  }
  if (cmd === 1) {
    if (workletNode) {
      try { workletNode.port.postMessage({ type: "release" }); } catch {}
    } else {
      workletReleasePending = true;
    }
    return;
  }
  if (!workletNode) return;
  try {
    switch (cmd) {
      case 2: workletNode.port.postMessage({ type: "jump", phaseId: a }); break;
      case 3: workletNode.port.postMessage({ type: "start", trackId: a, phaseId: b }); break;
      case 4: workletNode.port.postMessage({ type: "setVariant", variantId: a }); break;
      case 5: workletNode.port.postMessage({ type: "stepLead" }); break;
    }
  } catch {}
}

export function applyAudio(bytes, onMsg) {
  if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 16 || dv.getUint32(0, true) !== MAGIC) {
    throw new Error("blood-audio: bad BWAU header");
  }
  const ver = dv.getUint16(4, true);
  if (ver !== 1) throw new Error(`blood-audio: unsupported BWAU v${ver}`);
  const opsLen = dv.getUint32(8, true);
  const dataLen = dv.getUint32(12, true);
  const opsEnd = 16 + opsLen;
  if (opsEnd + dataLen > bytes.byteLength) throw new Error("blood-audio: truncated frame");

  let p = 16;
  const u = () => {
    let v = 0, s = 0, b;
    do { b = bytes[p++]; v |= (b & 127) << s; s += 7; } while (b & 128);
    return v >>> 0;
  };
  const f = () => { const v = dv.getFloat32(p, true); p += 4; return v; };
  const u8 = () => bytes[p++];
  const strAt = (off, len) => {
    const base = opsEnd + off;
    if (base + len > bytes.byteLength) return "";
    return td.decode(bytes.subarray(base, base + len));
  };

  let count = 0;
  while (p < opsEnd) {
    const op = bytes[p++];
    count++;
    switch (op) {
      case 1: // unlock
        unlockAudio();
        break;
      case 2: // set_muted
        setMuted(u8() !== 0);
        break;
      case 3: // set_master_gain
        setMasterGain(f());
        break;
      case 4: { // load_pcm_f32
        const id = u(), sr = u(), ch = u(), n = u(), off = u();
        loadPcm(id, sr, ch, n, off, bytes, opsEnd, dv);
        break;
      }
      case 5: { // play
        const id = u(), voiceId = u(), gain = f(), rate = f(), pan = f();
        const loopOn = u8() !== 0;
        const delay = f();
        playSound(id, voiceId, gain, rate, pan, loopOn, delay);
        break;
      }
      case 6: { // stop
        const voiceId = u(), fade = f();
        stopVoice(voiceId, fade);
        break;
      }
      case 7: { // set_voice_gain
        const voiceId = u(), gain = f(), ramp = f();
        setVoiceGain(voiceId, gain, ramp);
        break;
      }
      case 8: { // set_voice_rate
        const voiceId = u(), rate = f(), ramp = f();
        setVoiceRate(voiceId, rate, ramp);
        break;
      }
      case 9: // unload
        unloadSample(u());
        break;
      case 10: { // load_url
        const id = u(), off = u(), len = u();
        loadUrl(id, strAt(off, len));
        break;
      }
      case 11: { // worklet_start
        const off1 = u(), len1 = u(), off2 = u(), len2 = u();
        const trackId = dv.getUint32(p, true); p += 4;
        const variantId = dv.getUint32(p, true); p += 4;
        const phaseId = dv.getUint32(p, true); p += 4;
        const gain = f();
        startWorklet(strAt(off1, len1), strAt(off2, len2), trackId, variantId, phaseId, gain, onMsg);
        break;
      }
      case 12: { // worklet_cmd
        const cmd = u(), a = u(), b = u();
        workletCmd(cmd, a, b);
        break;
      }
      default:
        throw new Error("blood-audio: unknown BWAU op " + op);
    }
  }
  return count;
}

if (typeof window !== "undefined") {
  window.__bw_caps = window.__bw_caps || {};
  window.__bw_caps.audio = applyAudio;
}
