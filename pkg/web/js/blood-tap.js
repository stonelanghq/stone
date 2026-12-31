// blood-tap.js — Tier 1 declarative page actions (zero WASM).
document.addEventListener("click", (e) => {
  const el = e.target?.closest?.("[data-bw-tap]");
  if (!el) return;
  const kind = el.getAttribute("data-bw-tap");
  if (kind === "tab") {
    const group = el.getAttribute("data-bw-group");
    const panel = el.getAttribute("data-bw-panel");
    if (!group || !panel) return;
    for (const t of document.querySelectorAll(`[data-bw-tap="tab"][data-bw-group="${CSS.escape(group)}"]`)) {
      t.setAttribute("aria-selected", t === el ? "true" : "false");
    }
    for (const p of document.querySelectorAll(`[data-bw-panel-group="${CSS.escape(group)}"]`)) {
      p.hidden = p.getAttribute("data-bw-panel-id") !== panel;
    }
    const q = el.getAttribute("data-bw-query");
    if (q) {
      const u = new URL(location.href);
      u.searchParams.set(q, panel);
      history.replaceState(null, "", u);
    }
  } else if (kind === "copy") {
    const text = el.getAttribute("data-bw-copy") ?? "";
    const done = el.getAttribute("data-bw-done") || "Copied";
    const orig = el.dataset.bwOrig ?? (el.dataset.bwOrig = el.textContent || "Copy");
    if (!navigator.clipboard?.writeText) return;
    navigator.clipboard.writeText(text).then(() => {
      el.textContent = done;
      clearTimeout(el._bwT);
      el._bwT = setTimeout(() => { el.textContent = orig; }, 1400);
    }).catch(() => {});
  } else if (kind === "toggle") {
    const id = el.getAttribute("data-bw-target");
    const target = id ? document.getElementById(id) : null;
    if (target) {
      target.hidden = !target.hidden;
      el.setAttribute("aria-expanded", target.hidden ? "false" : "true");
    }
  } else if (kind === "doc-attr") {
    const name = el.getAttribute("data-bw-name");
    const val = el.getAttribute("data-bw-value") ?? "";
    if (!name) return;
    document.documentElement.setAttribute(name, val);
    if (el.getAttribute("data-bw-remember") === "1") {
      try { localStorage.setItem(`bw:${name}`, val); } catch {}
    }
  }
});