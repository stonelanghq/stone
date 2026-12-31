#!/usr/bin/env node
// Times lists on wasm32: the best of 25 runs, for the default build and for the smallest one.
//   node bench/wasm/lists/run.mjs                 ns a round
//   node bench/wasm/lists/run.mjs --instructions  on Linux, machine instructions a round
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(import.meta.url), ROOT = resolve(dirname(HERE), '../../..'), OUT = resolve(ROOT, 'bench/wasm/out');
// How many rounds a call does, so that one takes some 10 ms.
const KERNELS = { push_fresh: 200, push_short: 200_000, push_room: 2_000_000, write: 2_000_000, write_row: 2_000_000, detach: 100_000 };
const BUILDS = { default: [], small: ['--opt', 's', '--lto', 'full'] };
const wasm = build => resolve(OUT, `lists-${build}.wasm`);
const load = build => new WebAssembly.Instance(new WebAssembly.Module(readFileSync(wasm(build)))).exports;

// Called by itself for --instructions: warms one kernel up and runs it `times` more.
if (process.argv[2] === '--run') {
  const [build, name, times] = process.argv.slice(3), run = load(build)[`lists_${name}`], rounds = KERNELS[name];
  for (let i = 0; i < 20 + Number(times); i++) run(rounds);
  process.exit();
}

mkdirSync(OUT, { recursive: true });
for (const [build, flags] of Object.entries(BUILDS)) {
  execFileSync(process.env.BLOOD || 'blood', [
    '--db', resolve(OUT, 'lists-store'), 'build', 'lists_bench.push_fresh', '--emit', 'cdylib', ...flags,
    '--target', 'wasm32-unknown-unknown', '-o', wasm(build),
  ], { cwd: ROOT, stdio: 'inherit' });
}
const counts = process.argv.includes('--instructions');
// A whole process, and one with 40 calls more: the difference is theirs alone.
const count = (build, name, times) => {
  const { stderr } = spawnSync('perf', ['stat', '-x,', '-e', 'instructions:u', process.execPath, HERE, '--run', build, name, String(times)], { encoding: 'utf8' });
  const found = Number(stderr.split('\n').find(line => line.includes('instructions'))?.split(',')[0]);
  if (!(found > 0)) throw new Error(`perf can't count instructions here:\n${stderr}`);
  return found;
};
const measure = (build, name, rounds) => {
  const run = load(build)[`lists_${name}`];
  let best = Infinity;
  for (let i = 0; i < 25; i++) { const start = process.hrtime.bigint(); run(rounds); best = Math.min(best, Number(process.hrtime.bigint() - start) / rounds); }
  return best;
};
const answer = (build, name, rounds) => {
  try { return load(build)[`lists_${name}`](rounds); } catch (e) {
    if (!(e instanceof WebAssembly.RuntimeError)) throw e;
    throw new Error(`${name} trapped in the ${build} build. Is ${process.env.BLOOD || 'blood'} built from this checkout? A compiler only works with the std it was built with.`, { cause: e });
  }
};
console.log(`Node ${process.versions.node}, ${counts ? 'instructions' : 'ns'} a round`);
for (const [name, rounds] of Object.entries(KERNELS)) {
  const answers = new Set(Object.keys(BUILDS).map(build => answer(build, name, rounds)));
  if (answers.size > 1) throw new Error(`${name} answers differently in each build: ${[...answers].join(' and ')}`);
  const each = Object.keys(BUILDS).map(build => (counts ? (count(build, name, 60) - count(build, name, 20)) / 40 / rounds : measure(build, name, rounds)));
  console.log(name.padEnd(12), ...each.map((n, i) => `${Object.keys(BUILDS)[i]} ${n.toFixed(1)}`.padEnd(20)));
}
