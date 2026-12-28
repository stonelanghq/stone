# Vial against Blood

Vial has to be measurably faster than Blood. The scoreboard shows whether it is: it builds the same programs with a Blood release and with Vial, runs them in turn, and puts a Vial / Blood ratio on every row. Below 1.00, Vial used fewer processor cycles.

It's a mode of the [benchmark gate](benchmarks.md), which answers a different question: whether a change made Vial slower than it was.

## Run it

It needs macOS on Apple silicon, because it reads cycles from `/usr/bin/time -l`. Build the gate, then give it two folders laid out as a release is, with `blood` beside its `std-store`. From the repository root:

```sh
(cd tools/vial/bench && blood build vial_bench.main -o ../../../target/vial-bench)

# A Vial toolchain from this checkout
sh tools/stage-bootstrap-ws.sh target/vial/ws
(cd target/vial/ws && blood build --dev blood.drive.main -o ../blood)
target/vial/blood build --std-store target/vial/std-store

target/vial-bench --versus /path/to/blood-release --vial target/vial --markdown-out target/scoreboard.md
```

`--rows fib,sort_u64` runs only those rows, and `--runs N` changes the number of rounds. Ten is the default and the fewest allowed.

## Read it

- **Vial / Blood** is Vial's median cycles over Blood's. The worst rows for Vial come first.
- **Instructions** is the same ratio for instructions, which a busy machine disturbs far less. If it says 1.00 and the cycles don't, suspect noise or memory layout before the change.
- **Vial is** `ahead` or `behind` only when the medians differ by more than 3% and nine rounds in ten agree. Everything else is `level`.

Each round runs both programs, and the order swaps every round. Before any timing, both must print the same output. A row where they don't is left out, and the run exits with `1`.

To see how noisy a machine is, compare a Blood release with itself. Every row should be `level`.

## Workloads

[`workloads.tsv`](../../tools/vial/bench-vs-blood/workloads.tsv) lists them. Most are small programs in the folder beside it: arithmetic, text, collections, sorting, hashing and buffered input and output. The rest are command-line tools from `apps/`, on generated files.

Both compilers build the same source, so a row can only use packages the Blood release can still read. `bgrep` is missing for that reason: on main it uses parts of std that 0.0.25 doesn't have.

A pull request that claims a speedup reports its row, and adds one if none covers it.
