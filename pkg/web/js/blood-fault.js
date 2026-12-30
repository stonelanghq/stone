// blood-fault.js: error-boundary recovery for blood-core.js, loaded on an island's first trap.
//
// The trapped instance can be in any state, so the island moves to a fresh one: restore the
// last checkpoint, replay every input since with the output dropped (no fetches, events or
// other commands go out), then send IN_FAIL for the boundary that was drawing and the
// trapping input again. That boundary draws its fallback. With no boundary open (a trap in
// `on`, or outside every boundary) the island fails and draws its Part.fallback instead.
const EVENT = 2, COMMIT = 3, OPEN = 1, RESTORE = 8, CLOSE = 9;
const IN_FAIL = 10;
const EMPTY = new Uint8Array(0);
const FORCE = new Uint8Array([1]);

// Puts the island on `next` as it was before the trap: from the checkpoint and the log, or,
// when the log is gone (past its cap with no SNAPSHOT), from props. Returns "replayed",
// "props" or "" when it failed.
function rebuild(ctx, next) {
  const { rec } = ctx;
  try {
    if (rec.log === null) {
      // Inputs since the last checkpoint are gone, so the checkpoint is no use either.
      next.call(OPEN, ctx.islandId, ctx.openIn, "OPEN");
      rec.checkpoint = null;
      rec.log = [];
      rec.logBytes = 0;
      return "props";
    }
    if (rec.checkpoint) {
      const rin = new ctx.Writer(48 + ctx.propBytes.byteLength + rec.checkpoint.byteLength)
        .str(ctx.partName).u8(ctx.reduced).bytes(ctx.propBytes).bytes(rec.checkpoint).u8(1).done();
      next.call(RESTORE, ctx.islandId, rin, "RESTORE");
    } else {
      next.call(OPEN, ctx.islandId, ctx.openIn, "OPEN");
    }
    for (const [op, input] of rec.log) next.call(op, ctx.islandId, input, "REPLAY");
    return "replayed";
  } catch {
    return "";
  }
}

function report(ctx, trap, bnd) {
  const detail = { island: ctx.partName, trap: trap.name, expr: trap.expr, boundary: bnd ? bnd.key : "" };
  if (typeof CustomEvent === "function") ctx.root.dispatchEvent?.(new CustomEvent("bw:fault", { bubbles: true, detail }));
  if (typeof window !== "undefined") window.__bw_on_fault?.(detail);
}

// Runs `op` on the island's instance and applies its patch. A trap starts another
// recovery, which the fault count bounds.
function run(ctx, next, op, input, label) {
  let out;
  try {
    out = next.call(op, ctx.islandId, input, label, true);
  } catch (err) {
    if (!err.bwTrap) {
      ctx.die("error");
      return null;
    }
    recover(ctx, { op, input, label, trap: err.bwTrap });
    return null;
  }
  ctx.note(op, input);
  return out;
}

// `fault` is { op, input, label, trap } for the island that trapped (op is null when the
// trap came from a checkpoint's SNAPSHOT), or null for an island whose instance another
// island's trap left behind. Three faults in ten seconds lock the failed boundary (retry
// does nothing); a fourth takes the island down.
export function recover(ctx, fault) {
  const { rec } = ctx;
  const old = ctx.rt;
  let bnd = null;
  if (fault) {
    const now = Date.now();
    rec.faults = rec.faults.filter((t) => now - t < 10000);
    rec.faults.push(now);
    const open = old.faultMark();
    bnd = open && open.length ? open[open.length - 1] : null;
    report(ctx, fault.trap, bnd);
    if (rec.faults.length > 3) return ctx.die(fault.trap.name);
  }
  let next = null;
  try { next = old.successor(); } catch {}
  const how = next ? rebuild(ctx, next) : "";
  if (!how) return ctx.die(fault ? fault.trap.name : "lost");
  ctx.rt = next;
  if (how === "props") {
    // Nothing of the old state survives: draw the island from scratch. No boundary fallback
    // shows, and the trapping input is dropped with the rest.
    ctx.stopEffects();
    const out = run(ctx, next, COMMIT, FORCE, "COMMIT:props");
    if (out) ctx.apply(out, "props");
    return;
  }
  if (!fault || fault.op === null) return;
  const fail = new ctx.Writer(64).u8(IN_FAIL).u64(bnd ? bnd.id : 0n).str(fault.trap.name)
    .str(bnd ? bnd.key : "").u8(rec.faults.length >= 3 ? 1 : 0).done();
  next.call(EVENT, ctx.islandId, fail, "FAIL");
  ctx.note(EVENT, fail);
  // A boundary fallback can stand in for the trapping input; a failed island only redraws.
  let out = bnd ? run(ctx, next, fault.op, fault.input, fault.label) : run(ctx, next, COMMIT, EMPTY, "COMMIT:fault");
  if (out === null) return;
  if (bnd && out.byteLength === 0) {
    // The input changed nothing (a retry the fresh failure blocked): draw the fallback.
    out = run(ctx, next, COMMIT, EMPTY, "COMMIT:fault");
    if (out === null) return;
  }
  ctx.apply(out, "fault");
}

// `View.remount` in an island fallback: start the island again from its props, nothing failed.
export function remount(ctx) {
  const { rec } = ctx;
  const next = ctx.rt.poisoned ? ctx.rt.successor() : ctx.rt;
  if (!next) return;
  try { next.call(CLOSE, ctx.islandId, EMPTY, "CLOSE"); } catch {}
  ctx.stopEffects();
  ctx.rt = next;
  rec.dead = false;
  rec.faults = [];
  rec.checkpoint = null;
  rec.log = [];
  rec.logBytes = 0;
  rec.noSnap = false;
  ctx.root.removeAttribute("data-bw-faulted");
  ctx.root.inert = false;
  next.call(OPEN, ctx.islandId, ctx.openIn, "OPEN");
  ctx.apply(next.call(COMMIT, ctx.islandId, FORCE, "COMMIT:remount", true), "remount");
  ctx.checkpoint();
}
