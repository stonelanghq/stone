# Vial against Blood and Rust

Vial has to be measurably faster than Blood, and no slower than Rust because of the language. The scoreboard shows where it stands: it builds the same programs with all three, runs them in turn, and gives Vial's ratio to each rival on every row. Below 1.00, Vial used fewer processor cycles.

It's a mode of the [benchmark gate](benchmarks.md), which answers a different question: whether a change made Vial slower than it was.

## Which Blood to compare with

To say that Vial is faster than Blood, compare it with the exact Anomaly commit it's based on. A release won't do. Vial's main has about 1,600 Anomaly commits that 0.0.25 doesn't, and against 0.0.25 it came out ahead on 17 of 84 rows. The biggest leads, `blake3` at 0.71 and `map_read` at 0.79, were Anomaly's work: against the commit Vial is based on, both are level.

`--build-toolchains` finds that commit and builds both sides the same way. The table names the commits, and starts with a warning when Blood's isn't the one Vial is based on.

## The Rust versions

They're in [`rust/`](../../tools/vial/bench-vs-blood/rust), one for each small program that Rust can write with its standard library alone. Each uses the same algorithm and data as the Vial one, written the way Rust usually is, and has to print the same answer.

- **Build:** a plain `cargo build --release`, with Rust 1.101.0, which `rust-toolchain.toml` pins.
- **Overflow:** Vial stops when a number overflows. A Rust release build doesn't check, so Vial does more work on some rows, and the verdict counts that against Vial. "Cycles with checks" compares with the same Rust built with overflow checks, to show how much of a gap they explain.
- **Rows without Rust:** its standard library has no CRC-32, wyhash or BLAKE3, and the command-line tools have no Rust twin of the same design. `rg` or `jq` would compare designs, not languages.

[rustup](https://rustup.rs) installs Rust and picks the pinned version by itself.

## Run it

It needs macOS on Apple silicon, because it reads cycles from `/usr/bin/time -l`, and a `blood` on `PATH` to build with. From the repository root:

```sh
(cd tools/vial/bench && blood build vial_bench.main -o ../../../target/vial-bench)

# Blood and Vial, from the commit you're on
target/vial-bench --build-toolchains target/toolchains

target/vial-bench --versus target/toolchains/blood --vial target/toolchains/vial --rust cargo \
  --markdown-out target/scoreboard.md
```

Uncommitted changes aren't in the build. To build another commit, add `--commit REV` and use a new folder.

- Leave out `--rust` to compare with Blood alone.
- `--rows fib,sort_u64` runs only those rows.
- `--runs N` changes the number of rounds. Ten is the default and the fewest allowed.
- `--markdown` also prints the table that `--markdown-out` saves.

### Quiet machine

The run stops with exit code `3` if the 1-minute load average is above 0.5. `--max-load LOAD` raises that and `--no-check-quiet` drops it, for a quick look while other work is running. The table then says it isn't for publishing. Only publish tables from a quiet machine.

## Read it

"Where Vial is behind" lists every row where some rival is faster, biggest gap first. Then each rival has its own table:

- **Vial / rival** is Vial's median cycles over the rival's.
- **Instructions** is the same ratio for instructions, which a busy machine disturbs far less. If it says 1.00 and the cycles don't, suspect noise or memory layout before the change.
- **Peak memory** is the ratio of the most memory each run used at once.
- **Vial is** `ahead` or `behind` only when the medians of the cycles differ by more than 3% and nine rounds in ten agree, and that still holds after a second set of rounds. Everything else is `level`.

"Binaries" has the size of every program and how long each compiler took to build it from nothing, the fastest of three builds. The small workloads are one program, so they share a size.

Each round runs every program, starting with the next one each time. Two kinds of rows are left out, listed above the table with the reason, and make the run exit with `1`:

- The builds print different answers.
- Twice the repeats take less than 1.7 times the instructions. The compiler skipped the loop, so the row only measures its setup. The command-line tools read their input once and aren't checked.

Read the verdict, not a single ratio. On a busy machine, two copies of the same compiler were 37% apart on a `level` row with the same number of instructions. To see how noisy yours is, compare one toolchain with itself.

## Workloads

[`workloads.tsv`](../../tools/vial/bench-vs-blood/workloads.tsv) lists them. Most are small programs in the folder beside it: arithmetic, text, collections, sorting, hashing and buffered input and output. The rest are command-line tools from `apps/`, on generated files.

Blood and Vial build the same source, so a row can only use packages both can read. `bgrep` is missing so that the scoreboard also runs against the 0.0.25 release: on main it uses parts of std that 0.0.25 doesn't have.

A pull request that claims a speedup reports its row, and adds one if none covers it.
