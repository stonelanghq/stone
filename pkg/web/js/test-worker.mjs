// Unit tests for js/blood-worker.js and js/blood-worker.min.js (zero external dependencies).
// Run: bun js/test-worker.mjs
import assert from "node:assert/strict";

const te = new TextEncoder();
const td = new TextDecoder("utf-8");

// Minimal valid zero-import WASM module used only as a WebAssembly.Module token;
// instantiate is wrapped per test to return a deterministic JS export stub.
const EMPTY_WASM = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
const EMPTY_MOD = new WebAssembly.Module(EMPTY_WASM);

function makeStubExports(onResume) {
  const memory = new WebAssembly.Memory({ initial: 2 });
  let bump = 1024;
  let lastReq = "";
  const writeOut = (str, ptr, cap) => {
    const bytes = te.encode(str);
    if (bytes.byteLength <= cap) {
      new Uint8Array(memory.buffer, ptr, bytes.byteLength).set(bytes);
    }
    return bytes.byteLength;
  };
  return {
    memory,
    blood_alloc(cap) {
      const p = bump;
      bump = (bump + Math.max(cap, 16) + 15) & ~15;
      if (bump > memory.buffer.byteLength - 4096) bump = 1024;
      return p;
    },
    blood_free() {},
    bw_http_start(ptr, len) {
      lastReq = td.decode(new Uint8Array(memory.buffer, ptr, len));
      return 1;
    },
    bw_http_resume(_h, reqId, status, bPtr, bLen, outPtr, outCap) {
      const body = td.decode(new Uint8Array(memory.buffer, bPtr, bLen));
      const action = onResume({ reqId, status, body, lastReq });
      return writeOut(action, outPtr, outCap);
    },
    bw_http_close() {},
  };
}

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest("SHA-256", te.encode(str));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function makeMockCaches() {
  const stored = new Map();
  const matched = [];
  let puts = 0;
  let deletes = 0;
  return {
    stored,
    matched,
    get puts() { return puts; },
    get deletes() { return deletes; },
    reset() { stored.clear(); matched.length = 0; puts = 0; deletes = 0; },
    api: {
      default: {
        async match(req) {
          matched.push(req.url);
          const hit = stored.get(req.url);
          return hit ? hit.clone() : undefined;
        },
        async put(req, res) {
          puts++;
          stored.set(req.url, res);
        },
        async delete(req) {
          deletes++;
          return stored.delete(req.url);
        },
      },
    },
  };
}

async function runSuite(modPath) {
  const { createWorker } = await import(modPath);

  async function withStubWorker(onResume, options, fn) {
    const origInst = WebAssembly.instantiate;
    WebAssembly.instantiate = async () => ({ exports: makeStubExports(onResume) });
    try {
      const worker = createWorker(EMPTY_MOD, options);
      await fn(worker);
    } finally {
      WebAssembly.instantiate = origInst;
    }
  }

  // 1. maxRequestBytes: explicit 0 rejects non-empty body and allows empty body;
  //    empty/whitespace/null/undefined/boolean env and option values fall back to default.
  {
    const echo = () => "REPLY 200\n\nok";
    await withStubWorker(echo, { maxRequestBytes: 0 }, async (w) => {
      const rEmpty = await w.fetch(new Request("https://example.test/p", { method: "POST", body: "" }));
      assert.equal(rEmpty.status, 200);
      const rOne = await w.fetch(new Request("https://example.test/p", { method: "POST", body: "a" }));
      assert.equal(rOne.status, 413);
    });

    await withStubWorker(echo, {}, async (w) => {
      const rZero = await w.fetch(
        new Request("https://example.test/p", { method: "POST", body: "a" }),
        { MAX_REQUEST_BYTES: "0" },
      );
      assert.equal(rZero.status, 413);

      for (const unset of ["", "   ", null, undefined]) {
        const r = await w.fetch(
          new Request("https://example.test/p", { method: "POST", body: "hello" }),
          { MAX_REQUEST_BYTES: unset },
        );
        assert.equal(r.status, 200, `${modPath}: expected 200 for MAX_REQUEST_BYTES=${JSON.stringify(unset)}`);
      }
    });

    for (const unset of ["", "  ", null, undefined, false]) {
      await withStubWorker(echo, { maxRequestBytes: unset }, async (w) => {
        const r = await w.fetch(new Request("https://example.test/p", { method: "POST", body: "hello" }));
        assert.equal(r.status, 200, `${modPath}: expected 200 for option maxRequestBytes=${JSON.stringify(unset)}`);
      });
    }
  }

  // 2. Shared cache request-header gating and SHA-256 __bw_h partitioning.
  {
    const origFetch = globalThis.fetch;
    const origCaches = globalThis.caches;
    const mc = makeMockCaches();
    globalThis.caches = mc.api;
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return new Response(`body-${calls}`, { status: 200, headers: { "content-type": "text/plain" } });
    };
    try {
      for (const hdr of ["authorization", "cookie", "proxy-authorization", "x-api-key"]) {
        mc.reset();
        const onResume = ({ reqId, body }) =>
          reqId === 0
            ? `FETCH 1 60 GET https://up.test/item\nH:${hdr}:val\n\n`
            : `REPLY 200\n\n${body}`;
        await withStubWorker(onResume, {}, async (w) => {
          const r = await w.fetch(new Request("https://example.test/"));
          assert.equal(r.status, 200);
        });
        assert.equal(mc.matched.length, 0, `${modPath}: ${hdr} should skip shared cache match`);
        assert.equal(mc.stored.size, 0, `${modPath}: ${hdr} should skip shared cache put`);

        // Explicit x-bw-cache-public: 1 allows shared cache and partitions with SHA-256.
        mc.reset();
        const onResumePub = ({ reqId, body }) =>
          reqId === 0
            ? `FETCH 1 60 GET https://up.test/item\nH:${hdr}:val\nH:x-bw-cache-public:1\n\n`
            : `REPLY 200\n\n${body}`;
        await withStubWorker(onResumePub, {}, async (w) => {
          const r = await w.fetch(new Request("https://example.test/"));
          assert.equal(r.status, 200);
        });
        const expected = await sha256Hex(`${hdr}:val`);
        assert.equal(mc.stored.size, 1, `${modPath}: ${hdr} with x-bw-cache-public:1 should cache`);
        const keyUrl = [...mc.stored.keys()][0];
        assert.equal(new URL(keyUrl).searchParams.get("__bw_h"), expected);
        assert.equal(expected.length, 64);
      }

      // Non-scoped custom header is also partitioned with SHA-256.
      mc.reset();
      const onResumeAccept = ({ reqId, body }) =>
        reqId === 0
          ? "FETCH 1 60 GET https://up.test/data?a=1\nH:accept:application/json\n\n"
          : `REPLY 200\n\n${body}`;
      await withStubWorker(onResumeAccept, {}, async (w) => {
        await w.fetch(new Request("https://example.test/"));
      });
      const expAccept = await sha256Hex("accept:application/json");
      assert.equal(new URL([...mc.stored.keys()][0]).searchParams.get("__bw_h"), expAccept);
    } finally {
      globalThis.fetch = origFetch;
      if (origCaches === undefined) delete globalThis.caches;
      else globalThis.caches = origCaches;
    }
  }

  // 3. Synchronous throw in fetch() before first await clears inflight entry,
  //    and oversized x-bw-timeout-ms is clamped to 0x7fffffff.
  {
    const origFetch = globalThis.fetch;
    const origTimeout = AbortSignal.timeout;
    const seenTimeouts = [];
    AbortSignal.timeout = (ms) => {
      seenTimeouts.push(ms);
      return origTimeout.call(AbortSignal, Math.min(ms, 5000));
    };
    let attempt = 0;
    globalThis.fetch = () => {
      attempt++;
      if (attempt === 1) throw new Error("sync boom");
      return Promise.resolve(new Response("recovered", { status: 200 }));
    };
    try {
      const onResume = ({ reqId, status, body }) =>
        reqId === 0
          ? "FETCH 1 60 GET https://up.test/flaky\nH:x-bw-timeout-ms:9999999999999\n\n"
          : `REPLY 200\n\n${status}:${body}`;
      await withStubWorker(onResume, {}, async (w) => {
        const r1 = await w.fetch(new Request("https://example.test/"));
        assert.equal(await r1.text(), "0:sync boom");
        const r2 = await w.fetch(new Request("https://example.test/"));
        assert.equal(await r2.text(), "200:recovered");
        assert.equal(attempt, 2);
        assert.equal(seenTimeouts[0], 0x7fffffff);
      });
    } finally {
      globalThis.fetch = origFetch;
      AbortSignal.timeout = origTimeout;
    }
  }

  // 4. Response-header cache directives (no-store, private, private="...", Set-Cookie) on 200 and 304.
  {
    const origFetch = globalThis.fetch;
    const origCaches = globalThis.caches;
    const origNow = Date.now;
    const mc = makeMockCaches();
    globalThis.caches = mc.api;
    let now = 1_700_000_000_000;
    Date.now = () => now;
    try {
      const uncacheable = [
        ["no-store", { "cache-control": "no-store" }],
        ["NO-STORE mixed", { "cache-control": "max-age=60, NO-STORE" }],
        ["private", { "cache-control": "private, max-age=60" }],
        ["private=Set-Cookie", { "cache-control": 'Private="Set-Cookie", max-age=60' }],
        ["private=list", { "cache-control": 'private="Set-Cookie, X-Tag", max-age=60' }],
        ["set-cookie", { "set-cookie": "sid=abc; Path=/; HttpOnly" }],
      ];

      // 4a. 200 responses skip both caches.default and isolate lastGood, even with x-bw-cache-public: 1.
      for (const [label, hdrs] of uncacheable) {
        mc.reset();
        let calls = 0;
        globalThis.fetch = async () => {
          calls++;
          return new Response(`v${calls}`, { status: 200, headers: { "content-type": "text/plain", ...hdrs } });
        };
        const onResume = ({ reqId, status, body }) =>
          reqId === 0
            ? "FETCH 1 60 GET https://up.test/resp\nH:x-bw-cache-public:1\n\n"
            : `REPLY 200\n\n${status}:${body}`;
        await withStubWorker(onResume, {}, async (w) => {
          assert.equal(await (await w.fetch(new Request("https://example.test/"))).text(), "200:v1");
          assert.equal(await (await w.fetch(new Request("https://example.test/"))).text(), "200:v2", `${modPath}: 200 ${label} must not stay in lastGood`);
        });
        assert.equal(calls, 2, `${modPath}: 200 ${label} should re-fetch`);
        assert.equal(mc.puts, 0, `${modPath}: 200 ${label} must not write caches.default`);
      }

      // 4b. Header object exposing only getSetCookie() is also skipped.
      {
        mc.reset();
        let calls = 0;
        globalThis.fetch = async () => {
          calls++;
          return {
            status: 200,
            ok: true,
            headers: { get: () => null, getSetCookie: () => ["a=1"] },
            async text() { return `c${calls}`; },
          };
        };
        const onResume = ({ reqId, body }) =>
          reqId === 0 ? "FETCH 1 60 GET https://up.test/gsc\n\n" : `REPLY 200\n\n${body}`;
        await withStubWorker(onResume, {}, async (w) => {
          assert.equal(await (await w.fetch(new Request("https://example.test/"))).text(), "c1");
          assert.equal(await (await w.fetch(new Request("https://example.test/"))).text(), "c2");
        });
        assert.equal(mc.puts, 0, `${modPath}: getSetCookie() must skip caches.default`);
      }

      // 4c. Quoted extension value containing "no-store" is not treated as the no-store directive.
      {
        mc.reset();
        let calls = 0;
        globalThis.fetch = async () => {
          calls++;
          return new Response(`ok-${calls}`, { status: 200, headers: { "cache-control": 'ext="no-store, private", max-age=60' } });
        };
        const onResume = ({ reqId, body }) =>
          reqId === 0 ? "FETCH 1 60 GET https://up.test/ext\n\n" : `REPLY 200\n\n${body}`;
        await withStubWorker(onResume, {}, async (w) => {
          assert.equal(await (await w.fetch(new Request("https://example.test/"))).text(), "ok-1");
          assert.equal(await (await w.fetch(new Request("https://example.test/"))).text(), "ok-1");
        });
        assert.equal(calls, 1);
        assert.equal(mc.puts, 1);
      }

      // 4d. 304 with no-store returns the revalidated body, clears retryAt, drops stale lastGood and shared cache entry.
      {
        mc.reset();
        now = 1_700_000_000_000;
        let step = 0;
        globalThis.fetch = async () => {
          step++;
          if (step === 1) return new Response("seed", { status: 200, headers: { etag: '"e1"' } });
          if (step === 2) return new Response(null, { status: 304, headers: { "cache-control": "no-store", etag: '"e1"' } });
          return new Response("down", { status: 500 });
        };
        const onResume = ({ reqId, status, body }) =>
          reqId === 0
            ? "FETCH 1 10 GET https://up.test/reval-ns\nH:x-bw-swr:1\n\n"
            : `REPLY 200\n\n${status}:${body}`;
        await withStubWorker(onResume, {}, async (w) => {
          assert.equal(await (await w.fetch(new Request("https://example.test/"))).text(), "200:seed");
          assert.equal(mc.puts, 1);
          now += 15_000;
          assert.equal(await (await w.fetch(new Request("https://example.test/"))).text(), "200:seed");
          assert.equal(mc.puts, 1, `${modPath}: 304 no-store must not re-put`);
          assert.equal(mc.stored.size, 0, `${modPath}: 304 no-store should evict caches.default`);
          // Next request must not serve stale 203 from lastGood or caches.default.
          assert.equal(await (await w.fetch(new Request("https://example.test/"))).text(), "500:down");
        });
      }

      // 4e. 304 with private / private="Set-Cookie" / Set-Cookie does not refresh lastGood or write caches.default.
      for (const [label, hdrs] of [
        ["private", { "cache-control": "private" }],
        ["private=Set-Cookie", { "cache-control": 'private="Set-Cookie"' }],
        ["set-cookie", { "set-cookie": "sid=2; Path=/" }],
      ]) {
        mc.reset();
        now = 1_700_000_000_000;
        let step = 0;
        globalThis.fetch = async () => {
          step++;
          if (step === 1) return new Response("seed", { status: 200, headers: { etag: '"e1"' } });
          if (step === 2) return new Response(null, { status: 304, headers: { etag: '"e2"', ...hdrs } });
          return new Response("fresh", { status: 200 });
        };
        const onResume = ({ reqId, status, body }) =>
          reqId === 0
            ? "FETCH 1 10 GET https://up.test/reval-p\nH:x-bw-cache-public:1\n\n"
            : `REPLY 200\n\n${status}:${body}`;
        await withStubWorker(onResume, {}, async (w) => {
          assert.equal(await (await w.fetch(new Request("https://example.test/"))).text(), "200:seed");
          assert.equal(mc.puts, 1);
          now += 15_000;
          assert.equal(await (await w.fetch(new Request("https://example.test/"))).text(), "200:seed");
          assert.equal(mc.puts, 1, `${modPath}: 304 ${label} must not write caches.default`);
          // Still stale (lastGood was not refreshed), so the very next request re-fetches.
          assert.equal(await (await w.fetch(new Request("https://example.test/"))).text(), "200:fresh", `${modPath}: 304 ${label} must not refresh lastGood`);
        });
      }

      // 4f. Uncacheable 200 still clears retryAt after a prior 500 (verified via non-SWR refresh then SWR call).
      {
        mc.reset();
        now = 1_700_000_000_000;
        let step = 0;
        globalThis.fetch = async () => {
          step++;
          if (step === 1) return new Response("err", { status: 500 });
          if (step === 2) return new Response("ok-ns", { status: 200, headers: { "cache-control": "no-store" } });
          return new Response("ok-after", { status: 200 });
        };
        let swr = false;
        const onResume = ({ reqId, status, body }) =>
          reqId === 0
            ? `FETCH 1 10 GET https://up.test/retry\n${swr ? "H:x-bw-swr:1\n" : ""}\n`
            : `REPLY 200\n\n${status}:${body}`;
        await withStubWorker(onResume, {}, async (w) => {
          assert.equal(await (await w.fetch(new Request("https://example.test/"))).text(), "500:err");
          assert.equal(await (await w.fetch(new Request("https://example.test/"))).text(), "200:ok-ns");
          swr = true;
          assert.equal(await (await w.fetch(new Request("https://example.test/"))).text(), "200:ok-after");
        });
      }
    } finally {
      Date.now = origNow;
      globalThis.fetch = origFetch;
      if (origCaches === undefined) delete globalThis.caches;
      else globalThis.caches = origCaches;
    }
  }
}

await runSuite("./blood-worker.js");
await runSuite("./blood-worker.min.js");
console.log("ok: test-worker.mjs (4/4 groups passed on .js and .min.js)");
