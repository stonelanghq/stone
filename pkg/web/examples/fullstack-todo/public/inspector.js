// inspector.js — tiny showcase-only listener for `bw:trace` events (Wire, SSE, BWOP, HMR).
window.__bwTrace = true;
const MAX_ROWS = 40;

function prependRow(listId, tag, tagCls, summary, meta) {
  const list = document.getElementById(listId);
  if (!list) return;
  const empty = list.querySelector(".log-empty");
  if (empty) empty.remove();
  const row = document.createElement("div");
  row.className = "log-row";
  const t = document.createElement("span");
  t.className = `log-tag ${tagCls}`;
  t.textContent = tag;
  const s = document.createElement("span");
  s.className = "log-msg";
  s.textContent = summary;
  const m = document.createElement("span");
  m.className = "log-meta";
  m.textContent = meta;
  row.append(t, s, m);
  list.prepend(row);
  while (list.children.length > MAX_ROWS) list.lastChild.remove();
}

window.addEventListener("bw:trace", (e) => {
  const d = e.detail;
  if (!d) return;
  if (d.kind === "hydrated") {
    const stat = document.getElementById("adopt-stat");
    if (stat) stat.textContent = `adopted ${d.adopted} · ${d.created} created`;
    prependRow("wire-log", "ADOPT", "t-ok", `${d.part} hydrated (${d.adopted} nodes, ${d.created} created)`, `${(d.wasmBytes / 1024).toFixed(1)} KB`);
  } else if (d.kind === "http") {
    const cls = d.status >= 200 && d.status < 300 ? "t-http" : "t-err";
    prependRow("wire-log", d.method, cls, `${d.url} → ${d.status} (${d.kind})`, `${d.bytes} B · ${d.ms} ms`);
  } else if (d.kind === "sse") {
    prependRow("wire-log", "SSE", "t-sse", `${d.name}${d.id ? ` #${d.id}` : ""} ${d.data || ""}`, "live");
  } else if (d.kind === "bwop") {
    if (d.reason === "adopt") return;
    prependRow("wire-log", "BWOP", "t-op", `${d.reason} (${d.ops} ops, ${d.created} new)`, `${d.bytes} B`);
  } else if (d.kind === "hmr") {
    if (d.event === "wasm") {
      prependRow("hmr-log", "WASM", d.status === 2 ? "t-warn" : "t-ok",
        `${d.note} · snap ${d.snapBytes} B · patch ${d.patchBytes} B`,
        `build ${d.buildMs} ms · swap ${d.swapMs} ms`);
    } else if (d.event === "server" || d.event === "ssr-sync") {
      prependRow("hmr-log", d.event === "ssr-sync" ? "SSR" : "SRV", "t-http",
        d.event === "ssr-sync" ? "background SSR binary synced" : "native child swapped over SQLite WAL",
        `build ${d.buildMs} ms · boot ${d.swapMs} ms`);
    } else if (d.event === "css") {
      prependRow("hmr-log", "CSS", "t-sse", `${d.path}?v=${d.v}`, "0 rebuild");
    } else if (d.event === "connected") {
      prependRow("hmr-log", "READY", "t-ok", `contract ${d.contract}`, `wasm ${d.wasmMs} ms · srv ${d.serverMs} ms`);
    } else if (d.event === "error" || d.event === "rollback") {
      prependRow("hmr-log", "ERR", "t-err", d.note || "build failed", d.target || "");
    } else if (d.event === "contract-swap") {
      prependRow("hmr-log", "PAIR", "t-ok", `atomic swap · ${d.contract}`, `${d.wasmMs}+${d.serverMs} ms`);
    }
  }
});