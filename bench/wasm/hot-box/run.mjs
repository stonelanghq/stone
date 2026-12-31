#!/usr/bin/env node
// Times one std.hot box claim per call from JavaScript: the best of 25 rounds of 200,000 calls.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const OUT = resolve(ROOT, 'bench/wasm/out');
const wasm = resolve(OUT, 'hot-box.wasm');
mkdirSync(OUT, { recursive: true });
execFileSync(process.env.BLOOD || 'blood', [
  '--db', resolve(OUT, 'hot-box-store'), 'build', 'hot_box_bench.pinned', '--release', '--emit', 'cdylib',
  '--target', 'wasm32-unknown-unknown', '-o', wasm,
], { cwd: ROOT, stdio: 'inherit' });

const { exports: ex } = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(wasm)), {});
const ROUNDS = 25;
const CALLS = 200_000;

function best(claim, handle) {
  let ns = Infinity;
  for (let round = 0; round < ROUNDS; round++) {
    const start = process.hrtime.bigint();
    for (let i = 0; i < CALLS; i++) claim(handle);
    ns = Math.min(ns, Number(process.hrtime.bigint() - start) / CALLS);
  }
  return ns;
}

console.log(`Node ${process.versions.node}, ns per call`);
for (const kind of ['pinned', 'shared']) {
  const handle = ex[`box_${kind}`]();
  let claims = 0;
  for (const name of ['none', 'take_put', 'with_mut', 'lease']) {
    console.log(`${kind} ${name}`.padEnd(18), best(ex[`box_${name}`], handle).toFixed(1));
    if (name === 'none') continue;
    claims += ROUNDS * CALLS;
    if (ex[`box_${name}`](handle) !== ++claims) throw new Error(`${kind} ${name} lost a claim`);
  }
}
