import { readFileSync } from "node:fs";
import { createWorker } from "./blood-worker.js";
import { mountWasm } from "./blood-dom.js";

const assert = (c, m) => { if (!c) throw new Error("FAIL: " + m); };

const pageMod = await WebAssembly.compile(readFileSync("target/blood-lang-page.wasm"));
const wrkMod = await WebAssembly.compile(readFileSync("target/blood-lang-worker.wasm"));
assert(WebAssembly.Module.imports(pageMod).length === 0, "page.wasm must have 0 imports");
assert(WebAssembly.Module.imports(wrkMod).length === 0, "server.wasm must have 0 imports");
console.log("PASS 0 imports on page.wasm & server.wasm");

for (const f of ["index.html", "changelog.html", "404.html"]) {
  const html = readFileSync("target/blood-lang-dist/" + f, "utf8");
  const tags = [...html.matchAll(/<script([^>]*)>/gi)].map(m => m[1]);
  const bad = tags.filter(a => !/\bsrc=/.test(a) && !/type="application\/ld\+json"/.test(a));
  assert(bad.length === 0, `${f} has inline executable <script>: ${JSON.stringify(bad)}`);
  console.log(`PASS ${f}: ${tags.length} <script> tags, 0 inline executable`);
}

const worker = createWorker(wrkMod);
const env = {
  CANONICAL_HOST: "blood-lang.org",
  ASSETS: { fetch: async () => new Response("<h1>ok</h1>", { headers: { "Content-Type": "text/html" } }) },
};
const r1 = await worker.fetch(new Request("http://blood-lang.org/"), env);
assert(r1.status === 301 && r1.headers.get("location") === "https://blood-lang.org/", "canonical redirect");
const r2 = await worker.fetch(new Request("https://blood-lang.org/bawk"), env);
assert(r2.status === 301 && r2.headers.get("location").endsWith("/apps/bawk2"), "bawk redirect");
const r3 = await worker.fetch(new Request("https://blood-lang.org/api/stars", { method: "POST" }), env);
assert(r3.status === 405, "stars POST 405");
const r4 = await worker.fetch(new Request("https://blood-lang.org/"), env);
assert(r4.status === 200 && r4.headers.get("content-security-policy").includes("wasm-unsafe-eval"), "asset CSP");
const r5 = await worker.fetch(new Request("https://dev.blood-lang.org/"), { ...env, CANONICAL_HOST: "dev.blood-lang.org" });
assert(r5.headers.get("x-robots-tag") === "noindex, nofollow", "dev noindex");
console.log("PASS server.wasm + blood-worker.js (redirects, 405, CSP, noindex)");

class N {
  constructor(t) { this.tag = t; this.attrs = new Map(); this.children = []; this.parentNode = null; this.style = { setProperty(){}, removeProperty(){} }; }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.get(k) ?? null; }
  removeAttribute(k) { this.attrs.delete(k); }
  appendChild(c) { c.parentNode = this; this.children.push(c); }
  insertBefore(c) { c.parentNode = this; this.children.push(c); }
  removeChild(c) { this.children = this.children.filter(x => x !== c); }
  addEventListener() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
}
const doc = { createElement: t => new N(t), createElementNS: (_, t) => new N(t), createTextNode: () => new N("#text") };
const entries = ["hero","bench","derives","verify","ui","shrinking","effects","incremental","refinements","finale","borrowing","concurrency","safety"];
for (const entry of entries) {
  const root = new N("div");
  const app = await mountWasm(pageMod, root, { entry, doc });
  assert(app.lastOps > 0 && root.children.length > 0, `entry ${entry} mounted empty`);
  app.notify(1, 10, "100,16.6,1,640,260,0");
  app.notify(15, 0, "mute\n0");
  app.notify(15, 0, "mute\n1");
  app.close();
}
console.log(`PASS all ${entries.length}/13 page.wasm entries mounted, ticked rAF, handled mute broadcast, and closed!`);
const clHtml = readFileSync("target/blood-lang-dist/changelog.html", "utf8");
const p23 = clHtml.indexOf("v0.0.23");
const p22 = clHtml.indexOf("v0.0.22");
assert(p23 !== -1 && p22 !== -1 && p23 < p22, "changelog must sort newest first (v0.0.23 before v0.0.22)");
console.log("PASS changelog sorted newest-first (v0.0.23 before v0.0.22)");