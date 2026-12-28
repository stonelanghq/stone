# Proofs

How Vial proves that code can't crash, checks those proofs on every build and reports the result as one number.

Status: design. Nothing under `compiler/vial/` exists yet. "Today" means Blood as merged on December 28, 2026. Measurements used the released 0.0.25 compiler, one job, on an Apple M6.

## What Blood already has

Blood proves more than its docs say. After lowering, every function's BIR goes through `compiler/prove`, which turns checked operations it can prove into unchecked ones (`Bounds.Checked` to `Proved`, `IntAddChecked` to `IntAddNoWrap`). Code generation refuses any such claim it can't prove again.

| Piece | Proves today | Leaves out |
|---|---|---|
| `compiler/prove` (ranges and lengths) | Bounds, overflow, division and shifts inside one function | Anything a called function guarantees |
| `compiler/prove/verify_bir_own.blood` | No use after free, double free or stale view, as a second check after `compiler/own` | Borrows stored deep in a recursive type. The fix is in progress |
| Type checker | A function stays inside its `needs` list | No second check on BIR. C code behind `allow_ffi: true` is trusted |
| `where` types | A literal or guarded value fits the type | Other values trap in `Percent(n)`. The prover forgets the range once a value is stored in an array |
| `requires`, `ensures` | Give facts to the function's own body | Run-time checks. Callers can't skip the first or use the second |
| `@budget` | Limits in `const` | Traps at run time in a `fn` |
| `pkg/verify` | Properties of a model you write | Says nothing about the code itself |
| `blood profile --prove` | Counts proved and unproved operations, with source lines | See [Counting](#counting) |

### What the QOI decoder shows

`pkg/image/qoi.blood` and `pkg/image/qoi/decode.blood` hold 29 functions with 368 counted checks. Blood proves 299 (81.2%). I found what the other 69 lack by editing a private copy, one kind of fact at a time:

| Missing fact | Checks | Example |
|---|---|---|
| A slice keeps its length when lent to a call | 19 | `dst.len()` after `qoi_lazy_special(.., mut dst, ..)` |
| The range of a helper's result | 19 | `index[qoi_slot(px)]`, where `qoi_slot` ends in `& 63` |
| What callers always pass | 17 | `QOI_DELTAS[op]` inside a helper, where `op` is a byte |
| How a call's results relate | 6 | A status code that means "`p` is still in range" |
| A `const` built from other `const`s | 4 | `QOI_MIN_BYTES` |
| Arithmetic the prover can't do | 4 | `b` stays a multiple of 4 |

So 61 of the 69 are facts lost at a call. Edits stood in for the facts, so treat the split as close, not exact. **Facts across calls come first; a stronger prover comes second.**

## What a promise is

A promise is one condition at one operation in one function's BIR. It must hold every time execution gets there. The compiler finds them all; nobody writes them.

An operation can carry several. `s[0..n]` needs `n` in range *and* on a UTF-8 boundary. Today's report calls it proved after the first, and it still crashes on the second.

| Kind | Condition |
|---|---|
| Overflow | The exact result fits the type, for scalars, SIMD lanes and unary minus |
| Bounds | The index or range is inside the length |
| Division, shift | The divisor isn't 0 (nor `MIN / -1`). The shift is under the width |
| Text | A cut falls on a UTF-8 boundary |
| Stated | An `assert`, `ensures` or `where` constructor holds |
| Call | The callee's conditions hold at this call |
| Unreachable | Execution never gets here |
| Budget | The function stays inside its `@budget` |

There's no kind for unwrapping a missing value, since Blood has no unwrap that traps.

One function, `sites`, lists the promises of an operation. It matches all 128 `BirOp` variants with no `_` arm, so a new operation from upstream doesn't compile until someone says how it can trap.

**"Can't crash"** means no execution reaches a trap, for any arguments the types and `requires` clauses allow. Three things are outside it and always reported beside it:

- **Out of memory.** The report lists each allocation, with its proven size limit where there is one.
- **Stack overflow.** The report says whether the call tree has recursion.
- **Running forever.** A hang isn't a crash. Proving that loops end is a later promise.

## Facts across calls

Each function gets a proof signature, inferred from its body like Blood's ownership signatures:

| Part | Says | In `qoi_lazy_special` |
|---|---|---|
| Before | What must hold on entry | `at_in < total`, and `total` pixels fit in `dst` |
| After | What holds on return, per outcome | If the status is `QOI_RET_OK`, the new `at` is at most `total` |
| Keeps | What the call leaves alone | `dst.len()` |

- **Before** comes from the function's own promises. When one depends only on parameters, it moves to the caller.
- **After** may depend on a result: "if the status is X, then Y". Decoders return status codes, so this matters.
- Functions that call each other are solved as a group, as ownership does. That's sound because a crash happens after finitely many steps.

A `pub` function can't have a hidden condition. Either its author writes the `requires`, or its promise counts as unproven. `qoi_sample_mode` is `pub` and reads `data[sp]` up to a `chunks_end` it never checks, so it needs `requires chunks_end <= data.len()`.

## Writing a proof

There's no proof language. An agent adds ordinary Blood that already compiles and already means something at run time:

| To say | Write |
|---|---|
| Callers must guarantee this | `requires chunks_end <= data.len()` |
| Callers can rely on this | `ensures { r => r < 64 }` |
| This holds here, or every time around this loop | `assert !ran \|\| p >= 3` |
| Every value of this kind is in range | `type Symbol = u16 where self < 320` |

A statement the checker can't prove stays a run-time check, so a wrong guess costs speed, never safety. A proven one costs nothing. The `where` form also covers array elements (`[Symbol; 512]`), so the checker needs no "for all".

`blood check --proof NAME` is the agent's interface. For each unproven promise it prints, as text or `--json`:

1. The operation, its source line and the condition.
2. The facts known there.
3. Where it breaks: true on entry but lost going around the loop, or lost at a named call.
4. The fact that would finish it, when one would.

The agent adds a line and runs it again. Wuffs has shipped image decoders this way for years, with a checker and no solver.

### Where proofs live

The stated facts live in the source. The detailed proof, called a certificate, lives in Blood's store and is never committed. A certificate names BIR instructions, and any compiler release can change those. In git they'd go stale at every upgrade and fill diffs nobody can review, and the checker verifies each one again anyway. Stated facts survive upgrades, and the compiler rebuilds certificates from them.

| Command | Finds proofs | Checks proofs |
|---|---|---|
| `blood check --proof` | Yes, where the store has none | Yes |
| `blood build --proof` | Never. A missing certificate means the check stays | Yes |

A fresh clone therefore runs the finder once. CI keeps its store between runs, so it skips even that.

## Certificates and the checker

A fact is a linear inequality over whole numbers, such as `at_b + 4 <= dst.len()`. It can carry a condition, as in "if `status` is 3". Its variables are registers, slots, lengths and values on entry.

A certificate holds the facts true at the start of each block, plus one short derivation per promise and per jump. A derivation has two kinds of step: add up known facts with given multipliers, then divide and round; or apply one rule from a fixed list, such as "`x & 63` is at most 63". The tail loop of `qoi_sync_index` reads four bytes at `b` while `b < at_b`:

```text
known   b = 4q,  at_b = 4*at,  b + 1 <= at_b,  at_b <= dst.len()
combine 4q + 1 <= 4*at
divide  q + 1 <= at          (by 4, rounding)
so      b + 4 <= at_b <= dst.len()
```

The checker walks each function once, in order. It never searches, guesses or repeats, so its time is linear in the size of the code and the certificate. Finding `b = 4q` is somebody else's problem.

### Trusted core

| Part of `compiler/vial/check/` | Job | Lines, at most |
|---|---|---|
| `sites` | List every promise of every operation | 450 |
| `terms` | Exact arithmetic wider than 64 bits. Add facts, divide, round | 350 |
| `steps` | What each operation makes true. Anything unlisted makes its results unknown | 700 |
| `rules` | About 25 fixed rules for masks, shifts, division, bit counts | 350 |
| `slots` | Which facts a write, a loan or a call erases | 400 |
| `calls` | Conditions at calls, facts at returns | 300 |
| `walk` | Blocks, jumps and the facts at each | 250 |
| `decode` | Read a certificate, with size limits | 200 |
| **Total** | | **3,000** |

A test fails if the total passes 3,000. The core imports BIR's definitions and nothing from `compiler/prove`. For scale, `compiler/prove` is 31,783 lines without tests, 12,668 of them the range prover.

Proofs also rest on code outside the core: the ownership checker (the core assumes two mutable places never overlap), the rest of the compiler, LLVM and `std/rt`. Trusting only the core is where this ends up. At first, most of the number will rest on Blood's larger prover, and the report will say how much.

### How the core is tested

- Each rule runs on every 8-bit input, and on edge values at 16, 32 and 64 bits.
- Each step of a valid certificate is altered in turn. The checker must refuse all of them, as `compiler/prove/witness_tests.blood` does now.
- Random small functions run in the BIR interpreter. A trap at a proven operation is a bug in the core.
- **Audit builds** keep every proven check and report any that fires. They run on the image package's fuzz tests before a single check is removed.

## Finding proofs

The finder can be wrong or slow without harm, because the core checks what it returns.

1. **Blood's prover.** Its claims already cover 81% of QOI.
2. **Signatures.** Infer before, after and keeps, callees first.
3. **Guess and drop.** At each loop, propose facts from guards, constants, steps and `assert`s. Drop those the loop breaks until the rest hold together.
4. **Arithmetic.** Search for the multipliers.
5. **The agent.** Whatever is left.

The finder stops after a fixed number of steps, never after a time, so every machine gets the same answer.

## Caching and speed

Proof results are products of Blood's query system, like ownership results. `Phase.Verify` is declared there and unused. It would publish two outputs:

| Output | Read by | Changes when |
|---|---|---|
| Proof signature | Callers | What the function guarantees changes |
| Seal: proven operations, certificate digest, checker version | Code generation and the report | The function or a callee's signature changes |

Editing a body without changing its signature rechecks that one function. This is how `ControlFlowLoan` already limits ownership rechecks. Generic functions are proven per instance. A promise counts as proven only if every instance proves it.

| | Today | Target |
|---|---|---|
| Cold check of `qoi.blood` and what it uses | 373 ms, 17 ms of it ownership, lowering and proving | At most 5 ms more |
| Nothing changed | 10 to 20 ms | No change |
| One function changed | | Under 1 ms of proof checking |
| Finding all of QOI's proofs | 1.0 s for the whole command that finds 299, cold | Under 10 s, once |

The targets are goals, not measurements. For comparison, the Linux work in [Prior work](#prior-work) averages 49 microseconds per proof.

## Dropping a check

Blood's gate stays as it is. `verify_direct_unit` checks the unit with its remaining checks in place. Then a second gate runs the core on the same unit and its seal, and only that turns `Checked` into `Proved`. After it, a release build only cuts blocks meant for other platforms before it writes LLVM IR.

- **No seal, a stale seal or a refused certificate:** the check stays. There's no flag to skip this.
- **A proof that relies on callers:** the check goes only if every call to that function in the program is proven. Calls from C, exports and function values count as unproven. This is decided at link time, so each function still has one body.
- The seal's digest joins the shard's `spec_digest`, so a cached object can't outlive its proof.
- Development builds keep their checks. Their rewrite passes run Blood's prover again, which would refuse Vial's claims.

## Counting

```text
proof: 322 of 368 crash promises proven (87.5%), 46 left in 14 functions
       299 by Blood's prover, 23 by the checker
```

That's QOI as it should read after step 2 of [the first target](#first-target-qoi).

- The number is proven promises over all promises, rounded down. Only a complete proof prints 100%.
- Ownership and `needs` don't add to it. Breaking either already fails the build, so counting them would only inflate the number.
- Code with no body to check, C code and uninstantiated generics are listed by name. While any are reachable, the total can't be 100%.
- `blood check --proof=100` fails below 100, which is all CI needs. Without `--proof`, nothing changes.

`blood profile --prove` can't be this number. It skips text boundaries, `requires` at calls, asserts, `where` constructors, unary minus, SIMD arithmetic and crypto blocks.

## Later promises

| Promise | Plan |
|---|---|
| Stays inside `needs` | Check it a second time on BIR: every callee's list is inside the caller's, minus what it provides. About 100 lines |
| Memory limit | Add up proven allocation sizes. QOI makes one, of at most 248 times the input's size |
| Always finishes | A value that goes down each time around the loop |
| Correct output | `ensures` clauses about contents. Needs facts beyond linear ones, so not in this core |

## Hooks in Anomaly's files

Blood's public history starts on December 22. In the week since, `compiler/prove` had 68 commits and `compiler/bir` 61. Vial's code stays in `compiler/vial/` (namespace `blood.vial`), and these are the only edits elsewhere. None are made yet.

| File | Edit |
|---|---|
| `pkg/core/query.blood`, `pkg/core/cache.blood`, `compiler/query/graph.blood`, `compiler/query/log.blood` | Two `Facet` rows and their tags |
| `compiler/query/session.blood` | `Phase.Verify` calls Vial's stage |
| `compiler/prove/verify_bir.blood` | `verify_direct_unit` calls the second gate before it wraps the unit |
| `compiler/codegen/unit_input.blood` | One optional field for the seal |
| `compiler/emit/shard/` | The seal's digest in `spec_digest` |
| `compiler/query/close.blood` | Which functions have only proven callers |
| `compiler/drive/cli_parse.blood` and the check report | `--proof[=N]` on `check`, `--proof` on `build`, and the report line |

New operations from upstream will break `sites` at merge time. That's on purpose, and costs a line or two each.

## First target: QOI

| Decoder, with its encoder where they share files | Proved | Counted | Share |
|---|---|---|---|
| **QOI, decoder only** | **299** | **368** | **81.2%** |
| VP8 | 2,106 | 2,336 | 90.1% |
| WebP | 1,614 | 1,901 | 84.9% |
| PNG | 3,241 | 3,926 | 82.5% |
| JPEG, without `jpeg.blood` | 2,570 | 3,164 | 81.2% |
| BMP | 189 | 273 | 69.2% |
| GIF | 223 | 338 | 65.9% |
| TGA | 94 | 144 | 65.2% |
| PPM | 58 | 91 | 63.7% |
| TIFF | 192 | 342 | 56.1% |

QOI is a real decoder: SIMD kernels, six modes picked by sampling the input, and bytes from anyone. It has no recursion, C code or decoding tables built from the input, and one allocation. It needs every kind of fact in this design, at a size one person can check by hand. I read all 69 open checks and expect each to hold. PNG is next, since it adds tables whose contents matter.

The claim, exactly: *for every byte slice, `Header` and `Caps`, `image.qoi_header` and `image.qoi_decode` return a value or fail with `image.Error`. They never reach a trap, assuming memory and stack don't run out.* It covers the 29 functions and what they call: `new_header`, `be32`, `std.bytes.load_u32_be`, `Vec.filled` and `Vec.slice_mut`.

Order of work, each step reporting the number and both times:

1. `sites`, compared with today's 368.
2. The core for code without loops, "after" facts for the four small helpers, and folded constants. That should prove 23 more.
3. "Before" and "keeps" facts. Another 36.
4. Loops, status codes and the last 10.
5. An audit build over the fuzz tests, then the hooks, then remove checks.

Steps 1 and 2 touch none of Anomaly's files.

## Risks

| Risk | What we do |
|---|---|
| A wrong rule in the core removes a check that was needed, which is worse than a crash | The tests above, audit builds first, and one line per rule in a list short enough to review |
| Ownership is wrong somewhere, so a "can't change" fact is false | Don't remove checks until the borrow fix in `compiler/own` lands. Keep audit builds after that |
| The core outgrows 3,000 lines. `slots` and `steps` are the likely ones | The size test. Drop precision before adding lines |
| Upstream changes BIR faster than Vial can follow | Few hooks. Unknown operations lose facts, never safety |
| Inferred conditions pile up through deep call chains | A limit per function. Past it, the promise stays unproven and the author writes a `requires` |
| Rebuilding certificates after a compiler upgrade is slow or fails | Fixed step limit, and a nightly run that reports proofs lost |
| Agents add `assert`s that never get proven | They're counted, so the number goes down |
| LLVM already removes most of these checks, so proofs add little speed | Measure it first |

## Measure first

1. **What checks cost.** Time QOI with all checks, and with the proven ones removed by hand. This sets the most speed that proofs can buy. The case for safety doesn't depend on it.
2. **Certificate size and check time** for `qoi_sync_index` and `qoi_decode_delta`, the two hardest shapes.
3. **How many of the 69 need an agent.** I expect at most three.
4. **Merge cost.** Replay a week of upstream commits against `sites` and count the breaks.

## Choices

| Instead of | We chose | Because |
|---|---|---|
| Growing `compiler/prove` | A separate small checker | It's 12,668 lines of search, and all of it would have to be trusted |
| An SMT solver such as Z3 in the build | Certificates | Solvers are slow, change between versions and must be trusted. `compiler/prove` bans them too |
| Proofs in Lean or Coq | Stated facts in Blood | Every programmer and agent would need a second language |
| New syntax for loop facts | `assert` | It exists, and an unproven one still protects you |
| Two bodies per function, checked and unchecked | One, decided at link time | Less code, and no new kind of instance |

## Prior work

- [Wuffs](https://github.com/google/wuffs/blob/main/doc/note/assertions.md): image and compression decoders with stated facts, checked at compile time without a solver.
- [Prove It to the Kernel](https://dl.acm.org/doi/10.1145/3731569.3764796) (SOSP 2025): Linux checks proofs that user programs supply, in about 49 microseconds each on average.
- [Cranelift](https://bytecodealliance.org/articles/wasmtime-and-cranelift-in-2023): checks facts about memory accesses on generated machine code, for around 1% of compile time.
