// Reproducible zero-dependency JS minifier/bundler for blood-web (uses Bun.build).
// Usage: bun scripts/build-js.mjs [--all]
//
// Produces:
//   js/blood-tap.min.js     Tier 1 declarative runtime (0 WASM)
//   js/blood-motion.min.js  Lazy motion chunk
//   js/blood-net.min.js     Lazy net/SSE/timer/route/shortcut chunk
//   js/blood-fault.min.js   Lazy error-boundary recovery chunk (loaded on the first trap)
//   js/blood-core.min.js    Core BWOP v4 runtime (lazy-imports *.min.js chunks)
//   js/blood-boot.min.js    Single-request boot + core bundle (lazy-imports *.min.js chunks)
// With --all, also rebuilds blood-{worker,canvas2d,gpu,audio,worklet}.min.js.
import { writeFileSync } from "node:fs";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

const all = process.argv.includes("--all");
const lazyPlugin = {
  name: "bw-lazy-chunks",
  setup(build) {
    build.onResolve({ filter: /^\.\/blood-(motion|net|fault)\.js$/ }, (args) => ({
      path: args.path.replace(/\.js$/, ".min.js"),
      external: true,
    }));
  },
};

async function buildOne(entry, outfile, keepLazy = false) {
  const res = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    format: "esm",
    minify: true,
    plugins: keepLazy ? [lazyPlugin] : [],
  });
  if (!res.success) {
    for (const log of res.logs) console.error(log);
    throw new Error(`build-js failed for ${entry}`);
  }
  let code = await res.outputs[0].text();
  if (keepLazy && (!code.includes("./blood-motion.min.js") || !code.includes("./blood-net.min.js"))) {
    throw new Error(`${outfile}: expected external lazy imports for blood-motion.min.js and blood-net.min.js`);
  }
  if (!code.endsWith("\n")) code += "\n";
  writeFileSync(outfile, code, "utf8");
  const buf = Buffer.from(code, "utf8");
  const gz = gzipSync(buf, { level: 9 }).byteLength;
  const br = brotliCompressSync(buf, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).byteLength;
  console.log(`${outfile.padEnd(26)} raw=${String(buf.byteLength).padStart(6)}  gz9=${String(gz).padStart(5)}  br11=${String(br).padStart(5)}`);
}

await buildOne("js/blood-tap.js", "js/blood-tap.min.js");
await buildOne("js/blood-motion.js", "js/blood-motion.min.js");
await buildOne("js/blood-net.js", "js/blood-net.min.js");
await buildOne("js/blood-fault.js", "js/blood-fault.min.js");
await buildOne("js/blood-core.js", "js/blood-core.min.js", true);
await buildOne("js/blood-boot.js", "js/blood-boot.min.js", true);

if (all) {
  for (const name of ["worker", "canvas2d", "gpu", "audio", "worklet"]) {
    await buildOne(`js/blood-${name}.js`, `js/blood-${name}.min.js`);
  }
}
