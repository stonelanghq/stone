#!/usr/bin/env node
// What it costs to let a JavaScript import throw: ns per call for a plain import, for one that can
// throw and doesn't, and for one that does. Needs WebAssembly.JSTag (Node 24.15) and LLVM 23.
//   BLOOD=/path/to/blood node bench/wasm/js-throw/run.mjs
// V8 unrolls small loops, and may treat the two differently. Compare them without that too:
//   node --no-wasm-loop-unrolling bench/wasm/js-throw/run.mjs
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, '../out/js-throw');
const wasm = resolve(OUT, 'js-throw.wasm');
// A workspace of its own: the repo's is also checked by the seed compiler, which can't read this.
mkdirSync(OUT, { recursive: true });
writeFileSync(resolve(OUT, 'workspace.blood'), 'Workspace { members: ["std", "js-throw"] }\n');
cpSync(resolve(HERE, '../../../std'), resolve(OUT, 'std'), { recursive: true });
for (const file of ['package.blood', 'js_throw.blood']) cpSync(resolve(HERE, file), resolve(OUT, 'js-throw', file));
execFileSync(process.env.BLOOD || 'blood', [
  '--db', resolve(OUT, 'store'), 'build', 'js-throw',
  '--cdylib', '--target', 'wasm32-unknown-unknown', '-o', wasm,
], { cwd: OUT, stdio: 'inherit' });

const mod = new WebAssembly.Module(readFileSync(wasm));
const bug = new Error('thrown on purpose');
function instance(stepOrThrow) {
  const held = [null, undefined, true, false];
  const { exports } = new WebAssembly.Instance(mod, {
    env: { step: (n) => n + 1, step_or_throw: stepOrThrow },
    'stone:js': {
      tag: WebAssembly.JSTag,
      put: (value, to) => { held[to] = value; },
      get: (from) => held[from],
      copy: (from, to) => { held[to] = held[from]; },
      clear: (at, n) => { for (const i of new Uint32Array(exports.memory.buffer, at, n)) held[i] = undefined; },
    },
  });
  return exports;
}

const CALLS = 1e6, THROWS = 2e4;
const median = (a) => a.sort((p, q) => p - q)[a.length >> 1];
function perCall(f, calls, want) {
  const start = performance.now();
  const got = f(calls) >>> 0;
  const ns = (performance.now() - start) / calls * 1e6;
  if (got !== want) throw new Error(`got ${got}, want ${want}`);
  return ns;
}

const { js_throw_plain: plain, js_throw_catching: catching } = instance((n) => n + 1);
const sum = Number(BigInt(CALLS) * BigInt(CALLS + 1) / 2n % (1n << 32n));
const times = { plain: [], catching: [] };
// The first 12 rounds let the engine finish compiling. After that, each round swaps which goes first.
for (let round = 0; round < 512; round++) {
  const turns = [['plain', plain], ['catching', catching]];
  if (round & 1) turns.reverse();
  for (const [name, f] of turns) {
    const ns = perCall(f, CALLS, sum);
    if (round >= 12) times[name].push(ns);
  }
}
const throwing = instance(() => { throw bug; }).js_throw_catching;
const thrown = Array.from({ length: 25 }, () => perCall(throwing, THROWS, THROWS * 1000));

const row = (name, ns, digits) => console.log(name.padEnd(28), ns.toFixed(digits).padStart(8), 'ns per call');
row('plain import', median(times.plain), 3);
row('can throw, does not', median(times.catching), 3);
row('throws, and is caught', median(thrown), 0);
