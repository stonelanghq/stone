// blood-dev.js — dev-only HMR client (CSS swap, WASM SNAPSHOT/RESTORE, server swap,
// Shadow DOM compile-error overlay, and allowlisted `--demo-edits` triggers).
const badge = () => document.getElementById("hmr-badge");
const demoNote = () => document.getElementById("demo-status");

window.__bwTrace = true;
function trace(kind, detail) {
  window.dispatchEvent(new CustomEvent("bw:trace", { detail: { kind, ts: Date.now(), ...detail } }));
}

function setBadge(text, state = "ok") {
  const el = badge();
  if (!el) return;
  el.textContent = text;
  el.dataset.state = state;
}

function setDemoNote(text) {
  const el = demoNote();
  if (el) el.textContent = text;
}

let overlayHost = null;
function showError(target, message) {
  if (!overlayHost) {
    overlayHost = document.createElement("div");
    overlayHost.id = "bw-dev-overlay";
    const shadow = overlayHost.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        .backdrop { position: fixed; inset: 0; background: rgba(6,7,9,0.78); display: flex; align-items: center; justify-content: center; padding: 24px; z-index: 99999; font-family: ui-sans-serif, system-ui, sans-serif; }
        .box { width: min(820px, 100%); max-height: 82vh; display: flex; flex-direction: column; background: #14161a; color: #eceef2; border: 1px solid #e05252; border-radius: 10px; overflow: hidden; }
        .head { display: flex; align-items: center; justify-content: space-between; padding: 12px 16px; background: #1d1416; border-bottom: 1px solid rgba(224,82,82,0.35); font-size: 13px; }
        .title { font-weight: 600; color: #ff8080; }
        .sub { color: #9aa1ad; font-size: 12px; margin-left: 10px; }
        button { background: transparent; color: #c7ccd4; border: 1px solid #2e333d; border-radius: 6px; padding: 4px 10px; cursor: pointer; font-size: 12px; }
        button:hover { background: #22262e; color: #fff; }
        pre { margin: 0; padding: 16px; overflow: auto; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 1.55; white-space: pre-wrap; color: #f0d6d6; }
      </style>
      <div class="backdrop" role="dialog" aria-label="Build error">
        <div class="box">
          <div class="head">
            <div><span class="title"></span><span class="sub">Previous build is still running</span></div>
            <button type="button" id="close">Esc</button>
          </div>
          <pre id="msg"></pre>
        </div>
      </div>`;
    shadow.getElementById("close").addEventListener("click", hideError);
    document.body.appendChild(overlayHost);
  }
  overlayHost.shadowRoot.querySelector(".title").textContent = `Build failed (${target})`;
  overlayHost.shadowRoot.getElementById("msg").textContent = message;
  overlayHost.hidden = false;
}

function hideError() {
  if (overlayHost) overlayHost.hidden = true;
}

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && overlayHost && !overlayHost.hidden) hideError();
});

async function refreshSourcePane() {
  const container = document.getElementById("source-panels");
  if (!container) return;
  const activeTab = document.querySelector('[data-bw-tap="tab"][data-bw-group="src"][aria-selected="true"]');
  const src = activeTab?.getAttribute("data-bw-panel") || "ui";
  try {
    const resp = await fetch(`/__source?src=${encodeURIComponent(src)}`, { cache: "no-store" });
    if (resp.ok) container.innerHTML = await resp.text();
  } catch {}
}

function swapCss(path, v) {
  const old = [...document.querySelectorAll('link[rel="stylesheet"]')].find((l) =>
    (l.getAttribute("href") || "").split("?")[0] === path
  );
  const next = document.createElement("link");
  next.rel = "stylesheet";
  next.href = `${path}?v=${v}`;
  next.onload = () => { if (old) old.remove(); };
  (old?.parentNode || document.head).appendChild(next);
}

async function swapAllWasm(url, meta) {
  const islands = window.__bwIslands || [];
  for (const isl of islands) {
    const res = await isl.swap(url, meta);
    const label = res.status === 0 ? "state preserved" : res.status === 1 ? "migrated" : "reset";
    setBadge(`WASM ${meta.elapsed_ms} ms · ${label}`, res.status === 2 ? "warn" : "ok");
    setDemoNote(`WASM rebuilt ${meta.elapsed_ms} ms, swapped ${res.swapMs} ms · ${label} (${res.snapBytes} B snap)`);
    trace("hmr", {
      event: "wasm", buildMs: meta.elapsed_ms, swapMs: res.swapMs,
      snapBytes: res.snapBytes, patchBytes: res.patchBytes, note: res.note, status: res.status,
    });
  }
}

const es = new EventSource("/__bw_dev/events");

es.addEventListener("hello", (e) => {
  try {
    const st = JSON.parse(e.data);
    if (st.last_error) {
      setBadge("HMR error", "err");
      showError("build", st.last_error);
    } else {
      setBadge("HMR ready", "ok");
    }
    trace("hmr", { event: "connected", contract: st.contract_hash, wasmMs: st.last_wasm_ms, serverMs: st.last_server_ms });
  } catch {
    setBadge("HMR ready", "ok");
  }
});

es.addEventListener("building", (e) => {
  const d = JSON.parse(e.data);
  setBadge(`building ${d.target}…`, "busy");
  setDemoNote(`Rebuilding ${d.target}…`);
});

es.addEventListener("css", (e) => {
  const d = JSON.parse(e.data);
  hideError();
  swapCss(d.path, d.v);
  setBadge(`CSS swapped · v${d.v}`, "ok");
  setDemoNote(`CSS swapped in place (0 rebuild, 0 state loss)`);
  trace("hmr", { event: "css", path: d.path, v: d.v });
});

es.addEventListener("wasm", async (e) => {
  const d = JSON.parse(e.data);
  hideError();
  try {
    await swapAllWasm(d.url, d);
    refreshSourcePane();
  } catch (err) {
    setBadge("swap rolled back", "err");
    showError("wasm swap", String(err));
    trace("hmr", { event: "rollback", note: String(err) });
  }
});

es.addEventListener("server", (e) => {
  const d = JSON.parse(e.data);
  hideError();
  for (const isl of window.__bwIslands || []) isl.refreshLoads();
  refreshSourcePane();
  if (!d.silent) {
    setBadge(`server ${d.elapsed_ms} ms · boot ${d.swap_ms} ms`, "ok");
    setDemoNote(`Server rebuilt ${d.elapsed_ms} ms, swapped ${d.swap_ms} ms · SQLite WAL kept`);
  }
  trace("hmr", { event: d.silent ? "ssr-sync" : "server", buildMs: d.elapsed_ms, swapMs: d.swap_ms, contract: d.contract_hash });
});

es.addEventListener("swap", async (e) => {
  const d = JSON.parse(e.data);
  hideError();
  try {
    await swapAllWasm(d.url, { elapsed_ms: d.wasm_ms });
    for (const isl of window.__bwIslands || []) isl.refreshLoads();
    refreshSourcePane();
    setBadge(`pair ${d.wasm_ms}+${d.server_ms} ms`, "ok");
    trace("hmr", { event: "contract-swap", wasmMs: d.wasm_ms, serverMs: d.server_ms, swapMs: d.swap_ms, contract: d.contract_hash });
  } catch (err) {
    showError("contract swap", String(err));
  }
});

es.addEventListener("error", (e) => {
  if (!e.data) {
    setBadge("HMR reconnecting", "warn");
    return;
  }
  const d = JSON.parse(e.data);
  setBadge(`error (${d.target})`, "err");
  setDemoNote(`Build failed (${d.target}) — previous build still live`);
  showError(d.target, d.message);
  trace("hmr", { event: "error", target: d.target, note: d.message.slice(0, 180) });
});

// Wire allowlisted `--demo-edits` buttons.
document.addEventListener("click", async (e) => {
  const btn = e.target?.closest?.("[data-demo-edit]");
  if (!btn) return;
  const id = btn.getAttribute("data-demo-edit");
  btn.disabled = true;
  try {
    const resp = await fetch(`/__bw_dev/demo-edit?id=${encodeURIComponent(id)}`, { method: "POST" });
    const data = await resp.json();
    if (data.state === "unchanged") setDemoNote(data.message);
  } catch (err) {
    setDemoNote(`Request failed: ${err}`);
  } finally {
    setTimeout(() => { btn.disabled = false; }, 250);
  }
});