# Vial against Blood and Rust

Vial has to be measurably faster than Blood. The scoreboard shows whether it is: it builds the same programs with Blood and with Vial, runs them in turn, and puts a Vial / Blood ratio on every row. Below 1.00, Vial used fewer processor cycles.

It's a mode of the [benchmark gate](benchmarks.md), which answers a different question: whether a change made Vial slower than it was.

## Which Blood to compare with

To say that Vial is faster than Blood, compare it with the exact Anomaly commit it's based on. A release won't do. Vial's main has about 1,600 Anomaly commits that 0.0.25 doesn't, and against 0.0.25 it came out ahead on 17 of 84 rows. The biggest leads, `blake3` at 0.71 and `map_read` at 0.79, were Anomaly's work: against the commit Vial is based on, both are level.

`--build-toolchains` finds that commit and builds both sides the same way. The table names the commits, and starts with a warning when Blood's isn't the one Vial is based on.

## Run it

It needs a processor whose cycles it can count, and a `blood` on `PATH` to build with. That's macOS on Apple silicon, through `/usr/bin/time -l`, or Linux where `perf stat -e cycles:u true` prints a number. Most Linux systems first need `sudo sysctl kernel.perf_event_paranoid=2`, and many virtual machines never can, GitHub's runners included.

On Ubuntu:

- `perf` refuses to start without tools for the running kernel. Another version works too: put the folder of a `perf` from `/usr/lib/linux-tools` first on `PATH`.
- Set `BLOOD_LIBLLVM` to the path of LLVM 23's `libLLVM.so.23.1`, or the compiler may load an older one.

From the repository root:

```sh
(cd tools/vial/bench && blood build vial_bench.main -o ../../../target/vial-bench)

# Blood and Vial, from the commit you're on
target/vial-bench --build-toolchains target/toolchains

target/vial-bench --versus target/toolchains/blood --vial target/toolchains/vial --markdown-out target/scoreboard.md
```

Uncommitted changes aren't in the build. To build another commit, add `--commit REV` and use a new folder. It only empties folders it made, and stops at any other that has files in it, or that was moved or copied since. In the checkout's own `target/`, which moves with it, its mark is enough. Keep the compilers out of `target/versus`, which every comparison empties.

The programs do come from your working folder. The table names its commit, and says so if anything there has changed.

- `--rows fib,sort_u64` runs only those rows.
- `--runs N` changes the number of rounds. Ten is the default and the fewest allowed.
- `--markdown` also prints the table that `--markdown-out` saves.
- `--fail-on-regression` fails when Vial is slower on a row, by the [rules below](#before-and-after-a-change). Without it, the table only reports, and a row that's behind doesn't change the exit code.

### Quiet machine

The run stops with exit code `4` if the 1-minute load average is above 0.5. It looks before it builds. A run that can fail on a slower row looks again right before the first round: its own builds raise the load, so it waits up to 5 minutes for that to pass. `--max-load LOAD` raises that and `--no-check-quiet` drops it, for a quick look while other work is running. The table then says it isn't for publishing. Only publish tables from a quiet machine.

## Against Rust

```sh
target/vial-bench --versus-rust cargo --vial target/toolchains/vial --markdown-out target/rust.md
```

It compares Vial with the same programs in Rust, by the same rules, and takes the same options. They're in [`rust/`](../../tools/vial/bench-vs-blood/rust), and only use Rust's standard library. Each has the algorithm and data of the Vial one, is written the way Rust usually is, and has to print the same answer.

- **Build:** a plain `cargo build --release` with the version that `rust-toolchain.toml` pins. [rustup](https://rustup.rs) installs Rust and picks that version by itself.
- **Overflow:** Vial stops when a number overflows. A Rust release build doesn't check, so Vial does more work on some rows, and the ratio counts that against it.
- **Rows without Rust:** `rust/missing.txt` lists them. The command-line tools have no Rust twin either: `rg` or `jq` would compare designs, not languages.

A new row needs a Rust version or a line in `missing.txt`. Without either, the run ends with exit code `3`.

## Before and after a change

`--before` compares two commits of this repository instead, and fails when a row got slower. It's for pull requests that change speed, and for merging Anomaly's work:

```sh
target/vial-bench --before origin/main --after HEAD --markdown-out target/before-after.md
```

It builds each commit's compiler and `std` the same way, into `target/toolchains/<commit>`, and keeps them for the next comparison. Each one takes about 300 MB, so delete the ones you're done with.

Nothing comes from your working folder, so commit first. Each side builds the programs of its own commit, and the rows are the later commit's:

- A row both commits have runs with the arguments it had before, so a change can't shorten the row it slowed down.
- A new row runs the later commit's program on both sides, and reads the files that commit writes for it.
- A row the later commit dropped is left out, unless `--rows` or `--allow` says it doesn't matter.

A change to a program itself counts too, for better or worse. The table names the packages that differ between the two commits.

A row fails when either is true:

- It takes more than 3% more instructions. Two builds of one compiler stay within 1%, on a busy machine too.
- It's `behind` in cycles.

Cycles only count from a machine that stays quiet: a load of at most 0.5 right before the first round and 1.5 at the end, and 10 rounds or more. Then a row that's clearly `ahead` in cycles also passes with more instructions. On a busier machine the table shows the cycles, and they may be noise.

Code can get slower without running more instructions. So a busy machine can't clear every slowdown, and the table says when only instructions decided.

- `--allow fib,sum` accepts slower rows. The table still lists them, marked as allowed.
- `--runs 3` is the fewest rounds, and enough for instructions.
- `--max-load LOAD` stops with exit code `4` on a busier machine. It doesn't make cycles count above 0.5.

| Exit code | Meaning |
| --- | --- |
| `0` | No row is slower, or only allowed ones |
| `1` | A row got slower. The message and the table name it |
| `2` | A mistake in the command, or something it needs is missing or in use |
| `3` | A build failed, which stops the run before anything is timed. Or a row was left out because a program failed or gave no useful numbers. The table then has the other rows, and slower ones are named too |
| `4` | The machine is busier than the load limit |

`--versus` and `--versus-rust` have the same exit codes, and only end with `1` if you add `--fail-on-regression`. The benchmark gate has its own: there `3` means the machine is busy.

## Read it

- **Vial / Blood** is Vial's median cycles over Blood's, or over Rust's in its own table. The worst rows for Vial come first.
- **Instructions** is the same ratio for instructions, which a busy machine disturbs far less. If it says 1.00 and the cycles don't, suspect noise or memory layout before the change.
- **Vial is** `ahead` or `behind` only when the medians differ by more than 3% and nine rounds in ten agree, and that still holds after a second set of rounds. Everything else is `level`.

Each round runs both programs, and the order swaps every round. Three kinds of rows are left out, listed above the table with the reason, and end the run with exit code `3`:

- One of the two programs failed. The error is printed as it happens.
- The two builds print different answers. Against 0.0.25 that's `wyhash`: the hash itself has changed since.
- Twice the repeats take less than 1.7 times the instructions. The compiler skipped the loop, so the row only measures its setup. The command-line tools read their input once and aren't checked.

Read the verdict, not a single ratio. On a busy machine, two copies of the same compiler were 37% apart on a `level` row with the same number of instructions. To see how noisy yours is, compare one toolchain with itself.

## Workloads

[`workloads.tsv`](../../tools/vial/bench-vs-blood/workloads.tsv) lists them. Most are small programs in the folder beside it: arithmetic, text, collections, sorting, hashing and buffered input and output. The rest are command-line tools from `apps/`, on generated files.

Both compilers build the same source, so a row can only use packages both can read. `bgrep` is missing so that the scoreboard also runs against the 0.0.25 release: on main it uses parts of std that 0.0.25 doesn't have.

A pull request that claims a speedup reports its row from a `--before` run, and adds one if none covers it.
