# Vial against other languages

Vial has to be measurably faster than Blood, and never slower than C, C++, Rust, Zig or Go because of the language. The scoreboard shows where it stands: it builds the same programs in every language, runs them in turn, and gives Vial's ratio to each rival on every row. Below 1.00, Vial used less.

It's a mode of the [benchmark gate](benchmarks.md), which answers a different question: whether a change made Vial slower than it was.

## What it runs

[`workloads.tsv`](../../tools/vial/bench-vs-blood/workloads.tsv) lists every row. There are three groups:

| Rows | Programs | The other languages' code |
| --- | --- | --- |
| no prefix | Small loops over numbers, text, lists and maps, sorting, buffered input and output, and a few command-line tools from `apps/` | Ours, in the folder of each language, with nothing but its standard library |
| `game_` | The ten programs of the [Benchmarks Game](https://benchmarksgame-team.pages.debian.net/benchmarksgame/), at the sizes its site uses | What people sent in to the site. Zig has no entries there, so those are ours |
| `arena_` | The 50 tasks of [LangArena](https://github.com/kostya/LangArena), on its own inputs and checksums | LangArena's own programs, unchanged |

A pull request that claims a speedup reports its row, and adds one if none covers it. Never remove a row because Vial loses it.

### Which Benchmarks Game entry

The site has several entries per language. The one that counts is the fastest that prints the right answer on one core and has no hand-written SIMD. Every program in these rows gets one core, because some use all there are.

### Which Blood

To say that Vial is faster than Blood, compare it with the exact Anomaly commit it's based on. A release won't do. Vial's main has about 1,600 Anomaly commits that 0.0.25 doesn't, and against 0.0.25 it came out ahead on 17 of 84 rows. The biggest leads, `blake3` at 0.71 and `map_read` at 0.79, were Anomaly's work: against the commit Vial is based on, both are level.

`--build-toolchains` finds that commit and builds both sides the same way. The table names the commits, and starts with a warning when Blood's isn't the one Vial is based on.

## How the others are built

[`builds.tsv`](../../tools/vial/bench-vs-blood/builds.tsv) has the exact command for every program.

- **LLVM:** clang, Rust, Blood and Vial all use 23.1.8. Zig brings its own, 22.1.8. The run stops without `BLOOD_LIBLLVM`, because Blood and Vial would silently take the newest LLVM on the system. That was 20.1 on our machine, and it cost Vial some rows. The results name the version.
- **Processor:** Vial and Blood build for x86-64-v3 by default. The others would build for any x86-64 and do without AVX2, so they get the same level.
- **Rounding:** at that level, C and C++ fuse a multiplication and an addition into one instruction, which rounds differently. They build with `-ffp-contract=off`, or they'd print other answers.
- **Overflow:** Vial stops when a number overflows. The others don't check in a release build, so Vial does more work on some rows, and the verdict counts that against Vial. "Cycles with checks" compares with the same program built with overflow checks, to show how much of a gap they explain.
- **Zig:** 0.16 and 0.17 [turn off LLVM's loop vectorizer](https://ziglang.org/download/0.17.0/release-notes.html) to work around a bug in it. Some of its rows are slower for that reason alone.

## Run it

It needs Linux with `perf`, or Apple silicon, because it reads the processor's counters. On Linux, let it: `sudo sysctl kernel.perf_event_paranoid=1`. The other languages' commands are for x86-64 only, apart from Rust's.

From the repository root, with a `blood` on `PATH` to build with:

```sh
(cd tools/vial/bench && blood build vial_bench.main -o ../../../target/vial-bench)

# The other compilers and the published programs, about 5 GB, pinned by version and hash
PATH="$(tools/vial/bench/install-rivals.sh ~/rivals):$PATH"

# Blood and Vial, from the commit you're on, with the same LLVM as clang and Rust
export BLOOD_LIBLLVM=~/rivals/libLLVM.so
target/vial-bench --build-toolchains target/toolchains

target/vial-bench --versus target/toolchains/blood --vial target/toolchains/vial \
  --rivals c,cpp,rust,zig,go --rivals-dir ~/rivals \
  --markdown-out target/scoreboard.md --json-out target/scoreboard.json
target/vial-bench --chart target/scoreboard.html --from target/scoreboard.json
```

Uncommitted changes aren't in the compilers. To build another commit, add `--commit REV` and use a new folder.

- Leave out `--rivals` to compare with Blood alone.
- `--rows fib,sort_u64` runs only those rows. All of them take most of a night.
- `--runs N` changes the number of rounds. Ten is the default and the fewest allowed.
- `--chart` takes several files after `--from`, separated by commas, so the groups can run apart.

### Quiet machine

The run stops with exit code `3` if the 1-minute load average is above 0.5. `--max-load LOAD` raises that and `--no-check-quiet` drops it, for a quick look while other work is running. The table then says it isn't for publishing. Only publish results from a quiet machine.

## Read it

"Where Vial is behind" lists every row where some rival is faster, biggest gap first. Then each rival has its own table:

- **Time** and **Cycles** are Vial's median over the rival's. A program that uses several cores can take less time and more cycles.
- **Instructions** is the same ratio for instructions, which a busy machine disturbs far less. If it says 1.00 and the cycles don't, suspect noise or memory layout before the change.
- **Peak memory** is the ratio of the most memory each used at once.
- **Vial is** `ahead` only when it's ahead on time and on cycles, and `behind` when it's behind on either. To lead, a median has to be more than 3% lower, and nine rounds in ten have to agree. A lead under 10% has to hold after a second set of rounds. Everything else is `level`.

"Binaries" has every program's size and how long it took to build. For `workloads` and `hello` the time is the fastest of three builds, each from empty caches but with the language's own library already compiled. "After a change" is the time to build again with one constant changed.

Each round runs every program, starting with the next one each time. A build is left out of a row when its numbers would mean nothing, and the run then exits with `1`:

- It fails.
- It prints a different answer than Vial's. LangArena's programs check their own, and have to say `OK`.
- Twice the repeats take less than 1.7 times the instructions, three times in a row. The compiler skipped the loop, so the row only measures its setup.

In a few rows the programs don't all do the same thing, and the chart says so next to them:

- **`Json::ParseDom`:** Vial and Blood use `std.json.Doc`, C uses yyjson and C++ simdjson. All four parse into a flat document that can only be read. Rust, Zig and Go build a tree they could change, which is more work, so part of Vial's lead over them comes from that. yyjson and simdjson also check that the text is valid UTF-8. Vial, Blood and Rust start from a string that already is.
- **`Calculator::Interpreter`:** Rust's program copies the parsed tree before it runs, which puts the nodes in memory in the order it visits them. The others don't. Without the copy, Rust is slower than Vial.
- **`Maze::Generator`, `Maze::BFS` and `Maze::AStar`:** Vial keeps all cells in one list, and each holds its neighbors' places in it, 4 bytes each. C, C++, Zig and Go keep them in rows, with 8-byte pointers. Rust keeps them in rows too, and each holds its neighbors' coordinates, 16 bytes each. So a lead here comes from the layout. [A Rust version of Vial's search](../../tools/vial/bench-vs-blood/arena/ports/maze.rs) is about as fast as Vial.
- **`game_fasta`:** Vial, Zig, C and C++ pick a letter by counting every share below the random number, which never branches on it. Rust and Go stop at the first share at or above it, which the processor can't predict, so part of a lead over them comes from that. C's third program looks letters up in a table of every random number instead, and it is faster than C's fifth: the Benchmarks Game lists it at 0.79 s against 1.24 s. [The rules](https://benchmarksgame-team.pages.debian.net/benchmarksgame/description/fasta.html) ask for a search, so the chart compares with the fifth, which does the same search as Vial. A lead over C in this row is a lead over that program, not over C's fastest.

Read the verdict, not a single ratio. To see how noisy a machine is, compare one toolchain with itself: on the rented virtual machine we use, Vial came out level with itself on all 85 rows of our own, though its median time still moved by up to 21% and its cycles by up to 6%. Rows that jump around in megabytes of memory are worse, because other machines on the same host share the cache: the same binary took between 0.9 and 3 billion cycles for `sort_by`. Rerun a row like that before you believe it.
