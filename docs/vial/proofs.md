# Proofs

How Vial proves that code can't crash, checks those proofs on every build and reports the result as one number.

Status: `blood check --proof` counts every promise and proves many that Blood's prover leaves open. Removing checks is still design. "Today" means Blood as merged on December 28, 2026. Measurements used the released 0.0.25 compiler, one job, on an Apple M6.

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

`pkg/image/qoi.blood` and `pkg/image/qoi/decode.blood` hold 29 functions. `blood profile --prove` counts 368 checks there and 299 proved, but 2 of those are additions in an `@overflow(wrap)` function, which never trap. That leaves **297 of 366 (81.1%)**. I found what the other 69 lack by editing a private copy, one kind of fact at a time:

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

A promise is one condition at one place in one function's BIR. It must hold every time execution gets there. The compiler finds them all; nobody writes them.

An operation can carry several. `s[0..n]` needs `n` in range *and* on a UTF-8 boundary. Today's report calls it proved after the first, and it still crashes on the second.

| Kind | Condition | Check can be removed? |
|---|---|---|
| Overflow | The exact result fits the type, for scalars, SIMD lanes and unary minus | Yes |
| Bounds | The index or range is inside the length | Yes |
| Division, shift | The divisor isn't 0 (nor `MIN / -1`). The shift is under the width | Yes |
| Text | Bytes are UTF-8, or a cut falls between characters | Not yet: emitted even when the range is proven |
| Stated | An `assert`, `ensures` or `where` constructor holds | Not yet: a plain branch |
| Call | A written `requires` holds at this call, or the callee is unknown | Not yet: a plain branch in the callee |
| C boundary | C returned no unexpected `NULL` or bad text, a string has no embedded NUL, a callback runs on its own thread | No |
| Unreachable | Execution never gets here | Not yet |
| Budget | The function stays inside its `@budget` | No |

BIR marks overflow, bounds, division and shifts as checked or proved, so proving them removes code. (Owned string slices are the exception: they call `std/rt`, which checks the range again.) "Not yet" kinds are proven and counted, but keep their check until BIR and code generation can say otherwise.

One function, `sites`, lists the promises of an operation, of every index inside the places it names, of its ownership row, and of the way each block ends. The ownership row (`OwnershipOp`) is the second half of a BIR instruction: it fills, replaces, drops or takes memory, and its places can hold indexes that trap. `sites` matches all 128 `BirOp` variants and every `OwnershipOp` with no `_` arm, so a new one from upstream doesn't compile until someone says how it can trap. A constant whose evaluation traps isn't one, because `blood check` already refuses it.

A test compares it with `compiler/llvm/runtime/needs.blood`, which lists the traps each operation's code may call. Any trap named there and missing from `sites` fails the test, apart from a short list of reasons (`Cast` declares one it never calls).

**"Can't crash"** means no execution reaches a trap, for any arguments the types and `requires` clauses allow. Three things are outside it. There's no check to prove for the first two, so they don't count in the share. The report names the functions where nothing limits them, and `--proof=100` fails while there's one. It doesn't add up what many small requests take together, so a goal of 100 doesn't promise that the program fits in the memory a machine has:

- **Out of memory.** The report names each function that takes memory with no limit. That's a list whose length isn't in the source, one that takes more than 1 MB, one of items that own memory themselves, or anything added to a list, a text or a recursive value. An arena frees nothing until it closes, so a slice of any size counts too when a loop can take it again while the same arena is open.
- **Stack overflow.** The report names each function that can call itself, however indirectly, and each one that can need more than 4 MB of stack together with what it calls. A thread gets 8 MB. The sum takes every value in a function as if none shared room, so it's usually too high. A thread that's started with a smaller stack isn't covered.
- **Running forever.** A hang isn't a crash. Proving that loops end is a later promise.

## Facts across calls

Each function gets a proof signature, inferred from its body like Blood's ownership signatures:

| Part | Says | In `qoi_lazy_special` |
|---|---|---|
| Before | What must hold on entry | `at_in < total`, and `total` pixels fit in `dst` |
| After | What holds at one exit: the return, or a given failure | If the status is `QOI_RET_OK`, the new `at` is at most `total` |
| Keeps | What the call leaves alone | `dst.len()` |

**Before** comes from the function's own promises. When one depends only on parameters, it moves to the caller. **After** may depend on a result: "if the status is X, then Y". Decoders return status codes, so this matters.

A `pub` function you name on the command line can be called from code nobody has seen, so an inferred before can't help it. Either its author writes the `requires`, or the promise counts as unproven. `qoi_sample_mode` is `pub` and reads `data[sp]` up to a `chunks_end` it never checks, so it needs `requires chunks_end <= data.len()`. A `pub` function that's only reached, such as `std.bytes.load_u32_be`, is judged by the calls in this program.

### When a call's facts count

Take `fn f(i, flag) { if flag { a[i] }; i }`. Its before is `i < len` and its after is `r < len`. A caller that runs `f(100, false)` breaks the before, nothing traps, and the after is false. So:

1. A call is **good** when the checker proves the callee's before at that call.
2. A callee's after and keeps facts can be used only after a good call, unless their proof relied on no before. Those hold after any call, even a bad one.
3. The checker marks each fact that relied on the current function's own before, and everything derived from it.

Then one pass over the whole program decides which functions are **settled**, meaning their before holds every time they run. It scans every body and every constant.

1. Take out every function that the system, C, the linker or code generation can call: the entry, tests, exports, native roots, every runtime helper bound to the program, and the hooks that generated LLVM IR calls.
2. Of the rest, start with the functions that have at least one mention, where every mention is a plain call in a body the checker scanned.
3. Drop one if some call to it isn't good, or is good only by relying on the before of a caller that isn't in the set.
4. Repeat 3 until nothing changes.

Step 2 is written the safe way round. A kind of reference nobody thought of, in BIR or in a constant, leaves a function unsettled. It can't see calls that only code generation makes, so those are safe only because of the list in step 1. That list is Blood's own: `emit_bundle_base_roots` in `compiler/emit/shard/plan/scan.blood`, plus `RT_IR_CALLED_HOOKS`. `check --proof` closes one function at a time, so it can't read all of it there. It takes the runtime helpers and native roots from each program, and finds `@export` and `@c_fn` functions by their source. It leaves out two: an entry has to be `pub` and takes no parameters, so there's nothing to rely on, and the hooks are in `std/rt`, where nothing is proven.

This is sound. Take the first moment a settled function starts with a false before. The call was good, and either it didn't rely on the caller's before, or the caller was settled and that before held. Both ways the proof at the call applies, so the callee's before was true.

**A check is removed only if its proof relied on no before, or its function is settled.**

Under `check --proof`, code you didn't name is settled by the calls in this program alone. That's fine for a report about this program, and not for removing anything: Blood shares compiled code between programs by its content, so the next program would get the function without its check. So removal has two more rules:

- Only a function that's named and settled loses a check whose proof relied on its before.
- The check for a `requires` sits in the callee. It only goes if every caller, in every program that can use this copy, is proven to keep it.

None of these can be settled:

| Function | Why |
|---|---|
| `main`, tests, `@export`, `@c_fn` | The system or C calls them |
| A `pub` function, a method or a generic you named, under `check` | Code nobody has seen can call it |
| A private function that something uncompiled refers to: a generic, a layer, or a file you didn't name | The calls made there haven't been seen |
| Any function used as a value, also inside a constant | The call goes through a pointer |
| Forked jobs and their cleanup | The scheduler calls them |
| Service and layer operations | Their callers are wired at link time |
| Runtime helpers and hooks | Code generation calls them by name, even when a plain call exists too |
| Drop, clone and other calls the compiler inserts | No call appears in BIR |
| A function nothing mentions | Something unseen must be calling it, or nobody is |
| Anything a body outside the scan could call | An unseen caller could break the before |

### Recursion

Signatures for functions that call each other are guessed in rounds, at most eight. If they haven't stopped changing, the whole group gets empty signatures. The checker never sees the rounds: it checks each function once, against the final signatures. That's sound because a crash or a return happens after finitely many steps.

## Writing a proof

There's no proof language. An agent adds ordinary Blood that already compiles and already means something at run time:

| To say | Write |
|---|---|
| Callers must guarantee this | `requires chunks_end <= data.len()` |
| Callers can rely on this | `ensures { r => r < 64 }` |
| This holds here, or every time around this loop | `assert !ran \|\| p >= 3` |
| Every value of this kind is in range | `type Symbol = u16 where self < 320` |

A statement the checker can't prove stays a run-time check, so a wrong guess costs speed, never safety. For now a proven one stays too, so put them outside the hottest loops. The `where` form also covers array elements (`[Symbol; 512]`), so the checker needs no "for all".

`blood check --proof NAME` is the agent's interface. For each unproven promise it prints, as text or `--json`:

1. The operation, its source line and the condition.
2. The facts known there.
3. Where it breaks: true on entry but lost going around the loop, or lost at a named call.
4. The fact that would finish it, when one would.

The agent adds a line and runs it again. Wuffs has shipped image decoders this way for years, with a checker and no solver.

### Lines that take checks out

A proof of Vial's removes nothing yet, but Blood's prover already drops a check once it's told how long a list is. So `check --proof` also looks for loops that check an index every turn, and says what to write before them:

```text
src/numbers.blood:12  numbers.add_into
    assert a.len() <= b.len()
src/grid.blood:31  grid.sum
    let row = g[i - 1].view_of()
    assert n <= row.len() + 1
    and read row[j] instead of g[i - 1][j]
```

None of this is trusted. The lines are ordinary Blood, they run, and Blood's own prover takes the checks out.

1. `suggest.blood` reads the source of the functions you named. For a loop over `a..b`, it works out what the last index needs, and says that. An item of a list of lists has a length of its own, so that one is read before the loop first.
2. It only looks at a loop with no other loop in it, where every turn reaches the index and nothing leaves early. The line then fails when the loop would have, only sooner.
3. `suggest_try.blood` compiles a private copy with the lines in it, and keeps the ones whose checks are gone. If some don't help, it tries the rest again without them. In a function that no longer compiles, it tries them one by one.

**Before you add a line, look at a loop that may have no turns.** Such a loop reads nothing, but everything written before it still runs, the rows too. `for i in k..n { a[i] }` is fine with `k = n` and an empty `a`, and `assert n <= a.len()` isn't. Where that can happen, put the lines and the loop in an `if k < n`. The prover can't use `assert k >= n || n <= a.len()`.

Two rarer cases it doesn't see:

- The sum in a line goes one past the last index, so it can overflow where the loop didn't. With `u8` numbers, `for i in 0..n { a[k + i] }` can read `a[255]`, and `k + n` is then 256.
- A call in the loop may end the program before the index is reached.

In an `@overflow(wrap)` function, the sum in a line wraps just as the index does, so it's still one past the last index.

`suggest_random_tests.blood` looks for other cases. It runs random loops by hand, wrapping ones too, and fails when a line would have stopped a loop that gets to its end. `blood test --seeds 300 "blood.drive.no line is too strict for a random loop"` tries 30,000 of them.

If the loop is the first thing in the function, a `requires` does the same as the `assert` and tells callers too.

### Where proofs live

The stated facts live in the source. The detailed proof, called a certificate, lives in Blood's store and is never committed. A certificate names BIR instructions, and any compiler release can change those. In git they'd go stale at every upgrade and fill diffs nobody can review, and the checker verifies each one again anyway. Stated facts survive upgrades, and the compiler rebuilds certificates from them.

| Command | Finds proofs | Checks proofs |
|---|---|---|
| `blood check --proof` | Yes, where the store has none | Yes |
| `blood build --proof` | Never. A missing certificate means the check stays | Yes, all of them |

A fresh clone therefore runs the finder once. CI keeps its store between runs, so it skips even that.

## Certificates and the checker

**The checker numbers values.** Every result an operation produces gets a number of its own, and writing a slot gives the slot another number. A value never changes, so a fact about one never goes stale, and there's nothing to erase when a variable is assigned. Loads, stores and copies cost nothing. Sums fold: after `i += 1`, `i` is "value 7 plus 1", not a new unknown.

A fact is one of three statements about a sum of values, each taken a whole number of times. A slice, string or buffer stands for its length.

| Fact | Example |
|---|---|
| The sum is zero or more | `dst.len() - 4*at - 4` |
| The sum isn't zero | `op - 64` |
| A number divides the sum | 4 divides `b` |

What is only true for one value of a flag or status is kept with that value, and comes out when a branch settles it.

A certificate has three parts:

1. **The signature**: what the function needs, and what it gives back.
2. **For each block with more than one way in**, such as a loop: the earlier block it goes on from, the slots that may have changed since, and claims about them. A claim names slots and parameters, not values, so every way in can be held to it.
3. **Answers**: for each goal, in the order the walk comes to them, the facts that add up to it.

The tail loop of `qoi_sync_index` reads four bytes at `b` while `b < at_b`:

```text
known before the loop 4 divides at_b,  at_b <= dst.len()
claimed at the loop   4 divides b
the loop's condition  at_b - b - 1 >= 0
rounded to a multiple at_b - b - 4 >= 0
added up              dst.len() - b - 4 >= 0, which is the goal
going around          4 divides b + 4
```

The checker walks each function once. A block with one way in continues with everything known before it. Any other block goes on from an earlier one that every way in has come through, with all that was known there. Values never change, so those facts still hold. Only the slots written since then hold something new, and the claims say what. Each way in must have come through that earlier block, have written no other slot, and show the claims. When a branch ends, the checker takes back everything it learned there before it walks the next one. It never searches, guesses or repeats. Arithmetic is 64-bit and checked, and a step that overflows is refused. A `u64` can be larger than those numbers reach, so its upper end is left unsaid.

### Trusted core

| File in `compiler/vial/check/` | Job |
|---|---|
| `sites` | List every promise |
| `terms` | Facts, and the only rules that make new ones: add up, divide, round |
| `values` | Numbered values and what their types allow |
| `state` | Which value each register and slot holds. What can change unseen is never tracked |
| `effects`, `arith` | What each operation and ownership row does to values, and what it makes true |
| `goals` | What has to be shown for each promise |
| `claims`, `derivation` | Read a claim or an answer, and check it |
| `walk` | Blocks, branches, calls and returns |
| `program` | Which functions are settled, from its own scan of every call |

A test fails if these pass 3,000 lines together. A little code outside them is trusted too, because it says what the core is looking at: `callers.blood` (which functions unseen code can call), `find_cells` in `sizes.blood` (which types change behind a view), `link`, `add_outside` and `constant_size` in `check_proof.blood` (what each number in a body stands for), and `proof_report` in `report.blood` (which functions are never walked, and which promises the proofs are for). That's about 250 lines more.

The core imports BIR's definitions and nothing from `compiler/prove`. For scale, `compiler/prove` is 31,783 lines without tests, 12,668 of them the range prover. The core is compiled with all its own checks kept.

`effects` names every operation and every ownership row, with no `_` arm, so a new one from upstream doesn't compile until someone says what it writes. An operation that writes memory the checker can't place makes it forget every slot. Saying too little loses a fact. Only a missing write could make a false one, so that is what reviewers should look for.

### Easy to get wrong

- **A trap never returns.** After a checked `a + b`, the sum fits. That holds whether the check stays or was proven away.
- **It's only true after the check.** On a branch that never ran it, `a + b` may not fit. So the range of a type is known for a plain value, never for a sum.
- **A register holds something new each time round a loop.** What a claim said about the last one doesn't carry over.
- **Where ways meet, a register holds what it did before.** That's only true if one instruction sets it, and every way to a read has gone through that one. Blood's verifier refuses anything else, but the core checks both instead of counting on that.
- **A function that never returns could promise anything.** So it promises nothing. The linker puts such bodies in place of code that a target doesn't have, and the one that ships may be another.
- **Calls that are wired to something else** can write slots that no operation names. BIR has fields for that, which nothing fills today. The core refuses a function that has any.
- **Wrapping operations** promise nothing about overflow, but `MIN / -1` traps even under `@overflow(wrap)`.
- **Atomics and shared cells** are unknown at every read, even twice in a row. A struct that std marks `@interior_mut` changes behind a view with no sign of it, so the core refuses a function that holds one, or anything with one inside.
- **A copy keeps the number only if the type can hold it.** An `i64` of -1 read as a `u64` is past every length. Blood's verifier refuses a copy, load or cast like that. In the core, the value starts over.
- **C can call a private function** that's marked `@export` or `@c_fn`. The calls in this program say nothing about those.
- **A wrong proof is worse than a missing check.** Proven arithmetic becomes LLVM's `nuw` or `nsw`, so a wrong one is undefined behavior in the whole function around it.

### What you still trust

- Blood's ownership checker. The core assumes two mutable places never overlap.
- Blood's range prover, for every claim it makes. The report says how many rest on it.
- The rest of the compiler, LLVM and `std/rt`.
- C code, and Blood code that needs `std.Unsafe`. One bad `MutPtr.write` can break any fact about memory. The report names the functions that use either.
- The query store, its digests and the object cache, as every Blood build does.

### How the core is tested

- Each rule in `terms` runs on every pair of small numbers. Whenever its inputs are true, its result must be.
- Each rule in `arith`, and the range of each type, is checked against what the operation does: on every pair of 8-bit numbers, and at 16, 32 and 64 bits on the numbers around each end, where results wrap around. Blood's interpreter says what's real.
- Each kind of check has two versions of one function, a safe one and one that is off by a single number or comparison. The first must be proven and the second must not.
- Certificates of the safe version are corrupted at random, thousands of times, and given to the unsafe one. None may be accepted.
- Certificates made up by hand try to carry what one branch learned into another, or from one time round a loop to the next. The random ones never hit on these.
- Each write and each ownership row that can change a slot runs between a check and the index it guards. The index must stay open.
- `program` gets the `f(100, false)` case above, a function nothing calls, one that's also passed as a value, and one that something outside can start. Blood lists every function in its own reference table, so "someone refers to it" must never pass for a call.
- Random programs run in Blood's own interpreter, with loops, switches, calls both ways, a buffer, pairs, enums, text and vectors. A check that fires there can fail, so nothing may prove it: not the finder, not a corrupted certificate, and not one that lies. A proven check that no run gets to would say nothing, so a test asks that at least a third of them are reached. Today it's 71 of 115. Liars make claims at random, hide a write, swap certificates between functions, or invent the answers the finder can't give. The red team wrote them.
- A plain run tries 8 seeds. `blood test --seeds 2000 "blood.vial.no lie gets a check that fires proven"` looks further. The last long run was 2,000 seeds, one program each.
- What a function may believe about one it calls is also tried on five fixed programs, because random ones rarely get there.
- Kept proofs come from a file, so runs also start from proofs of another program and from ones that lie. A file that was cut short or changed reads as nothing.
- Not covered yet: a function that returns a pair or an enum, and a file with a good seal around bytes that aren't certificates.
- What each operation does to slots is compared with the compiler's own table of what it writes. Ownership rows aren't in that table. They have tests of their own.
- `tools/vial-plants` holds the bugs that were planted in this code, one at a time, to see that a test notices each.

Before any check is removed, one more: **audit builds** keep every proven check and report any that fires. They run on the image package's fuzz tests.

## Finding proofs

The finder can be wrong or slow without harm, because the core checks what it returns.

1. **Blood's prover.** Its claims already cover 79% of QOI.
2. **Search.** For each open goal, look for known facts that add up to it, short sums first.
3. **Ask backward.** Where nothing adds up, work out what would have been enough, and claim it at the loop, the callee's return or the callers. A few things nobody asks for are claimed from the start: the steps a loop takes, lengths that stay the same, and that a start and a length stay inside a list together, as in a binary search.
4. **Guess and drop.** Walk again. Drop every claim that some way in can't show, until the rest hold together, and then every claim that no proof uses. Repeat while new ones turn up. A claim that fell twice isn't tried again: until it falls, others take it as true and don't ask for what they need.
5. **The agent.** Whatever is left.

The finder stops after a fixed number of steps, never after a time, so every machine gets the same answer. It searches each group of functions that call each other by itself, in an order that goes by their code and not by where they were found. So what's proven in a function depends on nothing that no call links it to.

## Caching and speed

Proofs run on a closed program: the functions you name and everything they reach, after generics and service calls are resolved. `blood profile --prove` builds one for each named function, leaving out generics and functions that wait for a service. Vial joins those into one. Each generic instance is then a function of its own, with its own signature, and the query engine needs no new product. Extending it would mean teaching its cycle solver, its reachability walk and its version digests about proofs.

- **Certificates** are kept in one sealed file per set of targets, next to the store's object receipts, and pruned with them. The file is named after the compiler and the targets, and each certificate has a digest of its function's code. Nothing trusts them, so a bad file only costs a search.
- **`check --proof` starts from them.** It checks every kept certificate again, then searches only around what was edited or no longer holds. When an edit leaves no more open than before, only the edited functions look for new claims, and the ones around them for their own `requires`. A search from scratch may find more, so the report says when it started this way, and `--fresh` starts over. It never removes a check.
- **`build --proof` is the only thing that removes checks.** It checks every certificate and signature in the program again, in that same build. Today an unchanged `blood build` skips all work and returns the saved executable, before any of this could run. So `--proof` and audit builds neither read nor write saved executables. The cost is that an unchanged one plans, checks and links again. Cached objects still spare it LLVM.

So a wrong certificate on disk can make a report slower, or a little low until the next `--fresh`. It can't make one count something unproven, and it can't make a program unsafe.

| | Today | Target |
|---|---|---|
| Cold check of `qoi.blood` and what it uses | 373 ms, 17 ms of it ownership, lowering and proving | At most 5 ms more |
| Checking all of QOI's certificates again | 2 to 4 ms | Under 5 ms |
| Checking the whole compiler's again, at QOI's rate per line | About 2 s on one core (estimate) | Under 1 s on all cores |
| Building the closed program, nothing changed | 0.44 to 0.57 s, against 0.01 to 0.02 s for a plain check | Reuse or avoid it |
| Nothing changed | 10 to 20 ms with no proofs | At most 5 ms more |
| One-line edit | See the next table | At most 10 ms more than without proofs |
| Finding all of QOI's proofs | About 8 s of processor time | Under 10 s, once |

Starting from kept proofs, measured on a server with 8 cores and an optimized compiler:

| `check --proof` | First run | Nothing changed | One line changed | Without any proofs |
|---|---|---|---|---|
| QOI | 10.9 s | 3.7 s | 3.6 s | 4.0 s |
| All of `image` | 2 min 32 s | 38 s | 40 s | 40 s |

So what's left is the time Blood takes to close the program. Of QOI's first 10.9 s, the search takes 7.0 s. When nothing changed it only has to check what was kept, which takes 21 ms. After an edit to one function it takes under 60 ms for 26 of the 30, and 1.3 s for the slowest.

The two rows about QOI's proofs were measured with optimized code on a busy machine. Its certificates take 15 KB on disk. The compiler's row multiplies QOI's 2.4 ms for 965 lines by the compiler's 764,000, and functions can be checked side by side. The targets are goals, not measurements. The targets for "nothing changed" and "one-line edit" can't be met while every check builds the closed program again, so that step comes first. (Its time is from a busy machine: trust the ratio.) For comparison, the Linux work in [Prior work](#prior-work) averages 49 microseconds per proof.

## Dropping a check

Blood's gate stays as it is: `verify_direct_unit` checks the function with its remaining checks in place. Vial adds two steps.

1. **Once the program is final**, `program` checks every certificate, settles the functions and writes down the decision for each site: keep or remove. That's after Blood makes its `$own` copies of functions, and before it swaps in the precompiled `std`. Any later and `program` would miss bodies that can call a settled function.
2. **At the gate**, the core checks the function again and turns `Checked` into `Proved` only at sites the decision removes. A function that `program` never saw keeps every check. After the gate, a release build only cuts blocks meant for other platforms before it writes LLVM IR.

The decisions for a shard's functions, and for each inlined copy of a function from another shard, join its `spec_digest`. `emit_shard_digest_with_buf_facts` already does this for another whole-program fact. So a new unproven caller anywhere changes the decision, the digest and the object, even though the function itself didn't change.

- With no certificate, a stale one or a refused one, the check stays. There's no flag to skip this.
- Development builds keep their checks. Their rewrite passes run Blood's prover again, which would refuse Vial's claims.

## Counting

```text
proof: 250 of 256 promises proven (97.6%), 6 left in 4 functions
       249 of 255 in the code you named, 1 of 1 in what it calls
       210 by Blood's prover, 40 by Vial's checker
```

(QOI. Blood's prover alone leaves 78 of 288 open, or proves 72.9%. The total is smaller here because 32 of those 78 are checks nobody wrote, which only count while they're open.)

- **The total** is every promise of every function reached, most of `std` included, plus the conditions a person wrote: each `assert`, `ensures` and `where` constructor, and each `requires` at each call. A crash in `std.bytes.load_u32_be` is a crash in QOI, so its promise counts. Inferred facts never add to the total, so a better finder can't change it.
- **`std/rt` is left out of the total.** It's trusted already, and its out-of-memory traps and C calls would hold every program that allocates below 100%. Some of its functions stop the program on purpose, say for text that isn't UTF-8. A call to one of those is an open promise.
- **A generic function counts once per instance**, because each instance is its own code and its own proof.
- **A method counts like any function.** If its `impl` or layer has no type or service left to fill in, it's compiled and counted even when nothing calls it. So are the methods it inherits, wherever they're written.
- **Code outside function bodies counts too:** the default of a field or a parameter, a type's `where` rule, and the `let` and `defer` of a layer. Nothing compiles it by itself, so the report lists the calls and operators it's made of. Each function it calls counts, a `requires` it owes is open, and so is a call to a generic that nothing here compiled.
- **A body nothing compiled is named as not counted**, and then no goal is met, because nobody knows what it hides. That's a generic or a trait's own method that nothing named uses, or code waiting for a service that nothing provides. Test files are left out too, helpers and all, but don't fail a goal, since they don't ship.
- **An update such as `xs[i] ^= 1` makes one promise.** Blood checks the index twice, and the second check only counts while it's open.
- **A `defer` makes its promises once**, though it's compiled again for each way out, closures and all. One is open if any copy of it is.
- **A proven check is only a promise if someone wrote it:** an operator such as `a + b`, or an index or a range. Blood adds others, to step a loop, to end `a..=b`, to pass an array on as a slice, or in what it expands a call to. Counting those would raise the share with every loop and every `map`. One that can't be proven is still listed, because it can fail.
- **Proven** means the checker or Blood's prover accepted it, and it either relied on no before or its function is settled.
- **Removed** is a separate number, printed by `build --proof` and counted from the code that was written out. It's lower: some kinds keep their check, and precompiled `std` functions keep every check that Blood's own prover didn't already remove.
- The share is rounded down, and it prints 100% only for "can't crash" as defined above. While C code, unsafe code, recursion, too much stack, memory without a limit or a body that isn't counted is left, it stops at 99.9% and lists them. With no promises at all it says "nothing to count", gives no share and meets no goal: a goal on a file with only types or tests is a mistake in the setup.
- Ownership and `needs` don't add to it. Breaking either already fails the build, so counting them would only inflate the number.
- Wrapping operations aren't promises, even when Blood's prover tightens them. After that BIR can't tell a proven `wrapping_add` from a proven `+`, but the source can.
- `blood check --proof=100` fails below 100, which is all CI needs. Without `--proof`, nothing changes.

`blood profile --prove` can't be this number. It counts only the functions you name. It skips text boundaries, `requires` at calls, asserts, `where` constructors, unary minus, SIMD arithmetic and crypto blocks, and it counts the wrapping additions.

## Later promises

| Promise | Plan |
|---|---|
| Stays inside `needs` | Check it a second time on BIR: every callee's list is inside the caller's, minus what it provides |
| Memory limit | Add up proven allocation sizes. QOI makes one, of at most 248 times the input's size |
| Always finishes | A value that goes down each time around the loop |
| Correct output | `ensures` clauses about contents. Needs facts beyond linear ones, so not in this core |

## Hooks in Anomaly's files

In the week to December 28, `compiler/prove` had 68 commits and `compiler/bir` 61. Vial's code stays in `compiler/vial/` (namespace `blood.vial`), and these are the only edits elsewhere. The first six are made.

| File | Edit | Why it has to be there |
|---|---|---|
| `compiler/drive/cli_parse.blood` | `--proof[=N]` and `--fresh` on `check`, later `--proof` on `build` | Every flag is declared in its one table |
| `compiler/drive/profile/types_prove.blood` | One field on the request, to say Vial's report is wanted | The request is how a flag reaches the code below |
| `compiler/drive/profile/query_prove.blood` | Hand each closed program to Vial instead of the old report | It already turns names and files into a closed program |
| `compiler/drive/session/prepare_readonly.blood` | Check functions on a private copy without linking them | A private function can't be linked by itself |
| `compiler/drive/cache/roots.blood` | One file ending, `.k2p` | A cache file that isn't listed is never pruned |
| `compiler/emit/object_receipt.blood` | One constant that marks these files' digests | Digest domains are only declared where the store is |
| `compiler/drive/build/product/model.blood` | `build_product_base` answers "none" for `--proof` and audit builds | Looking up and saving a finished executable both start there |
| `compiler/emit/build.blood` | Run `program` | Only here are the `$own` copies made and the precompiled `std` not yet swapped in |
| `compiler/emit/direct.blood` | Add the decisions to `spec_digest` | It folds the other whole-program facts for each shard |
| `compiler/codegen/unit_input.blood` | One optional field for a function's certificate and decisions | It's all the gate gets to see of a function |
| `compiler/prove/verify_bir.blood` | `verify_direct_unit` calls the core before it wraps the unit | Only this file can make the token code generation asks for |

The first three are for counting, the fourth for trying a suggested line, the next two for storing certificates, the last five for removing checks.

Removing the "not yet" kinds would add a proved flag to `StrSlice` and `BufStrView`, a proved form of the trap branch, and the matching edits in `compiler/llvm/llvm_rt_views.blood` and `compiler/llvm/body/terminators.blood`.

New operations from upstream will break `sites` and `effects` at merge time. That's on purpose, and costs a line or two each.

## First target: QOI

| Decoder, with its encoder where they share files | Proved | Counted | Share |
|---|---|---|---|
| **QOI, decoder only** | **297** | **366** | **81.1%** |
| VP8 | 2,106 | 2,336 | 90.1% |
| WebP | 1,614 | 1,901 | 84.9% |
| PNG | 3,241 | 3,926 | 82.5% |
| JPEG, without `jpeg.blood` | 2,570 | 3,164 | 81.2% |
| BMP | 189 | 273 | 69.2% |
| GIF | 223 | 338 | 65.9% |
| TGA | 94 | 144 | 65.2% |
| PPM | 58 | 91 | 63.7% |
| TIFF | 192 | 342 | 56.1% |

The other rows still include wrapping additions, so read them as slightly high.

QOI is a real decoder: SIMD kernels, six modes picked by sampling the input, and bytes from anyone. It has no recursion, C code or decoding tables built from the input, and one allocation. It needs every kind of fact in this design, at a size one person can check by hand. I read all 69 checks this table leaves open and expect each to hold. PNG is next, since it adds tables whose contents matter.

The table counts what `blood profile --prove` does. `blood check --proof` counts what a person wrote, in QOI and in what it calls, plus anything still open, such as the length checks of QOI's 8 array fills. By that count Blood's prover leaves 78 of 288 open, and with Vial's checker 6 of 256 are left.

The claim, exactly: *for every byte slice, `Header` and `Caps`, `image.qoi_header` and `image.qoi_decode` return a value or fail with `image.Error`. They never reach a trap, assuming memory and stack don't run out.* It covers the 29 functions and what they call: `new_header`, `be32`, `std.bytes.load_u32_be`, `Vec.filled` and `Vec.slice_mut`.

Order of work, each step reporting the number and both times:

1. `sites`, compared with today's 366.
2. The core for code without loops, "after" facts for the four small helpers, and folded constants. That should prove 23 more.
3. "Before" and "keeps" facts. Another 36.
4. Loops, status codes and the last 10.
5. An audit build over the fuzz tests, then the hooks, then remove checks.

## Risks

| Risk | What we do |
|---|---|
| A wrong rule in the core removes a check that was needed | The tests above, audit builds first, and one line per rule in a list short enough to review |
| Ownership is wrong somewhere, so a "can't change" fact is false | Don't remove checks until the borrow fix in `compiler/own` lands. Keep audit builds after that |
| The core outgrows 3,000 lines. It has about 2,100 now | The size test. Drop precision before adding lines |
| Upstream changes BIR faster than Vial can follow | Few hooks. A new operation stops the build until it's listed |
| Inferred conditions pile up through deep call chains | A limit per function. Past it, the promise stays unproven and the author writes a `requires` |
| Rebuilding certificates after a compiler upgrade is slow or fails | Fixed step limit, and a nightly run that reports proofs lost |
| Agents add `assert`s that never get proven | They're counted, so the number goes down |
| LLVM already removes most of these checks, so proofs add little speed | Measure it first |

## Measure first

1. **What Vial's removals buy.** Compare three release builds: every check kept, Blood today, and Blood plus Vial. Only the last difference is Vial's. Count the traps left after LLVM with `blood profile --static`, since LLVM removes many on its own. The case for safety doesn't depend on any of this.
2. **What a removed `assert` costs.** LLVM may have been using its fact, so taking it out can make code slower.
3. **Certificate size and check time** for `qoi_sync_index` and `qoi_decode_delta`, the two hardest shapes.
4. **The full re-check in a release build**, cold: measured for QOI, then estimated for the whole compiler. If the compiler takes seconds, this page will say seconds. Only the fast path has to be milliseconds.
5. **Building the closed program**, which today costs far more than the whole check it follows.
6. **How many of the 69 need an agent.** I expect at most three.
7. **Merge cost.** Replay a week of upstream commits against the core and count the breaks.

## Choices

| Instead of | We chose | Because |
|---|---|---|
| Growing `compiler/prove` | A separate small checker | It's 12,668 lines of search, and all of it would have to be trusted |
| An SMT solver such as Z3 in the build | Certificates | Solvers are slow, change between versions and must be trusted. `compiler/prove` bans them too |
| Proofs in Lean or Coq | Stated facts in Blood | Every programmer and agent would need a second language |
| New syntax for loop facts | `assert` | It exists, and an unproven one still protects you |
| Two bodies per function, checked and unchecked | One, decided for the whole program | Less code, and no new kind of instance |
| A proof product in the query engine | A pass over the closed program | Instances and services are already resolved, and nothing stored has to be trusted |

## Prior work

- [Wuffs](https://github.com/google/wuffs/blob/main/doc/note/assertions.md): image and compression decoders with stated facts, checked at compile time without a solver.
- [Prove It to the Kernel](https://dl.acm.org/doi/10.1145/3731569.3764796) (SOSP 2025): Linux checks proofs that user programs supply, in about 49 microseconds each on average.
- [Cranelift](https://bytecodealliance.org/articles/wasmtime-and-cranelift-in-2023): checks facts about memory accesses on generated machine code, for as little as 1% of compile time.
