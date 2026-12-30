// Reproducible bundle-size report (raw / gzip -9 / brotli -11) for blood-web.
// Usage: bun scripts/sizes.mjs [--wasm-opt] [extra-files...]
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

const args = process.argv.slice(2);
let checkWasmOpt = false;
const extra = [];
for (const arg of args) {
  if (arg === "--wasm-opt") checkWasmOpt = true;
  else extra.push(arg);
}

const fmt = (bytes) => `${bytes.toLocaleString("en-US")} B (${(bytes / 1024).toFixed(2)} KiB)`;

function measure(buf) {
  const raw = buf.byteLength;
  const gz = gzipSync(buf, { level: 9 }).byteLength;
  const br = brotliCompressSync(buf, {
    params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
  }).byteLength;
  return { raw, gz, br };
}

const jsEntries = existsSync("js") ? readdirSync("js").sort() : [];
const minJs = jsEntries
  .filter((f) => /^blood-.*\.min\.js$/.test(f))
  .map((f) => join("js", f));
const srcJs = jsEntries
  .filter((f) => /^blood-.*\.js$/.test(f) && !f.endsWith(".min.js"))
  .map((f) => join("js", f));
const defaultWasm = ["counter", "todo-mini", "crud", "todo.release"]
  .map((name) => join("target", `${name}.wasm`))
  .filter((p) => existsSync(p));

const files = [...new Set([...minJs, ...defaultWasm, ...extra])];

console.log("| File | Raw | gzip -9 | brotli -11 |");
console.log("| :--- | ---: | ---: | ---: |");
const measured = new Map();
for (const file of files) {
  if (!existsSync(file)) {
    console.log(`| \`${file}\` | missing | — | — |`);
    continue;
  }
  const m = measure(readFileSync(file));
  measured.set(file, m);
  console.log(`| \`${file}\` | ${fmt(m.raw)} | ${fmt(m.gz)} | ${fmt(m.br)} |`);
}

let totalLines = 0;
for (const file of srcJs) {
  const text = readFileSync(file, "utf8");
  if (text.length === 0) continue;
  const lines = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  totalLines += lines;
}
console.log(`\nNon-minified \`js/blood-*.js\`: ${totalLines.toLocaleString("en-US")} lines across ${srcJs.length} file(s).`);

if (checkWasmOpt) {
  const wasmOpt = Bun.which("wasm-opt");
  if (!wasmOpt) {
    console.log("\nNote: `wasm-opt` not found on PATH; skipping `-Oz` check.");
  } else {
    const wasmFiles = files.filter((f) => f.endsWith(".wasm") && measured.has(f));
    if (wasmFiles.length > 0) {
      const tmpDir = join(tmpdir(), "blood-web-sizes");
      mkdirSync(tmpDir, { recursive: true });
      console.log("\n| File (`wasm-opt -Oz`) | Raw | Saved | gzip -9 | brotli -11 |");
      console.log("| :--- | ---: | ---: | ---: | ---: |");
      for (const file of wasmFiles) {
        const tmp = join(tmpDir, `bw-sizes-${process.pid}-${basename(file)}`);
        try {
          const proc = Bun.spawnSync([
            wasmOpt, "-Oz", "--strip-debug", "--strip-producers",
            "--enable-simd", "--enable-bulk-memory", "--enable-nontrapping-float-to-int",
            "--enable-sign-ext", "--enable-mutable-globals", "--enable-multivalue",
            file, "-o", tmp,
          ], {
            stdout: "pipe",
            stderr: "pipe",
          });
          if (proc.exitCode !== 0) {
            const err = proc.stderr.toString().trim().split("\n")[0] || `exit ${proc.exitCode}`;
            console.log(`| \`${file}\` | error: ${err} | — | — | — |`);
            continue;
          }
          const orig = measured.get(file);
          const opt = measure(readFileSync(tmp));
          const pct = orig.raw > 0 ? (((orig.raw - opt.raw) / orig.raw) * 100).toFixed(1) : "0.0";
          console.log(`| \`${file}\` | ${fmt(opt.raw)} | ${pct}% | ${fmt(opt.gz)} | ${fmt(opt.br)} |`);
        } finally {
          if (existsSync(tmp)) unlinkSync(tmp);
        }
      }
    }
  }
}
