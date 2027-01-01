# Benchmarks

Every speed claim in Stone needs a benchmark run anyone can repeat, and no pull request may slow a gated suite past its limit. `tools/stone/bench/` checks that. It runs Stone's gated suites through Blood's own `blood-dev bench-run`, compares them with a saved baseline, and writes the result as Markdown for the pull request.

To compare Stone with Blood instead, see [Stone against Blood](performance.md).

## Gated suites

The gate has seven suites. They're meant for macOS and Linux. One covers the compiler and six cover the runtime:

| Suite | Kind | Subsystem | Rivals | Parity gate |
| --- | --- | --- | --- | --- |
| `blood-test` | `blood-test` | Compiler (`check`, `emit`, `link`, `test_run`, cold/warm/edit-1) | Optional (`--rivals`: `cargo`, `go`, `zig`, `bun`) | Exact pass/exec/cache counts |
| `ui` | `blood-pkg` | Multi-shard (`k > 1`) headless UI engine (`pkg/ui`) | None (`self-only`) | Layout `size_of` pins, node/quad/run counts, `digest`, `sink`, `warm_allocs == 0` |
| `compress` | `blood-pkg` | Codecs (`std.compress.{zstd,gzip}`, `pkg/brotli`) | `zstd`, `gzip` (interop + separate CLI reference) | Byte-exact round-trip + `zstd -t/-dc` / `gzip -t/-dc` + `crc32` |
| `hash` | `blood-pkg` | One-shot `std.hash.blake3` at 64 B, 1 KiB, 8 KiB and 16 KiB (`bench/hash`) | None (`self-only`) | `crc32` of every digest |
| `bsqlite` | `bsqlite` | 23-family SQL/storage engine (`pkg/bsqlite` C ABI) | `libsqlite3` (`sq_stock`, `sq_tuned`, `sq_mmap`) | 4-layer result digest + `PRAGMA integrity_check` |
| `cli-bgrep` | `cli-suite` | Literal/regex search, 1T + MT (`apps/bgrep`) | `rg` | SHA-256 pre-gate + `bbench` BLAKE3 parity |
| `cli-bjq` | `cli-suite` | NDJSON / 15 MB JSON array queries (`apps/bjq`) | `jq` (optional `jaq`) | SHA-256 pre-gate + `bbench` BLAKE3 parity |

### Compiler coverage

`blood-test` runs its `quick` profile by default: 8 cases across `pkg/toml` (pure) and `apps/bwc` (with host effects). They cover cold compile, link and run (`toml-cold-load`, `bwc-cold-noload`), the split between phases (`phases_ms.check`, `phases_ms.emit`, `phases_ms.test_run`), cached replays (`executed == 0`), and one-line edits (`edit-1`, `edit-ws`). Phase times come from a separate untimed run. For more, pass `--blood-test-profile default` (adds `apps/bsed`) or `full` (adds `apps/bjq` and rivals), or set `BENCH_BLOOD_TEST_CASES=self-edit-build` to time rebuilding the compiler.

### Why the other 8 active suites are not in the cross-platform gate

- `cli-bwc`, `bsed`, `bsort`, `bdu` require GNU coreutils / GNU `sed` (`--version`, `sort --parallel=1`, GNU `du >= 9.2 -sb`); macOS ships BSD tools that fail parity or reject GNU flags.
- `cli-bfd`, `cli-bawk` depend on third-party `fd` and `mawk`/`gawk` not installed by default on macOS hosts.
- `cli-bdiff` is a single-workload non-`pr-eligible` suite where Apple/FreeBSD `diff` and GNU `diff` can diverge on unified-diff hunk tie-breaking.
- `bhash` overlaps byte-throughput coverage with `compress` and requires `sha256sum` (absent on older macOS).

## Metrics recorded

| Suite | Time | Peak memory | Allocations / copies / hardware counters |
| --- | --- | --- | --- |
| `blood-test` | `median_ms`, `min_ms`, `max_ms`, `phases_ms.{check,emit,link,test_run,select,dispatch}` | `peak_rss_mib` (separate untimed probe) | Cache-hit counts (`passed`, `executed`, `cached`) |
| `ui` | `median_ns`, `p95_ns`, `min_ns` (AB/BA loops) | `peak_rss_mib` | `warm_allocs` and `projection_allocs` (`std.perf.heap_allocs()`, hard-gated via `@budget(max_heap_allocs: 0)`); `insts_per_iter` (Linux PMU) |
| `compress` | `ns` (median of 9 after 3 warmups), `mb_per_s` | `peak_rss_mib` | `plain`, `coded`, `crc32`; `retired_insns` (Linux PMU) |
| `hash` | `ns` (median of 9 after 3 warmups), `mb_per_s` | `peak_rss_mib` | `crc32`; `retired_insns` (Linux PMU) |
| `bsqlite` | `median_ns`, `min_ns`, per-family `bsqlite_geomean_ns`, `geomean_ratio` | — | Per-cell 64-bit result digest (`sqlite.mutex` mode recorded) |
| `cli-bgrep`, `cli-bjq` | `median_ms`, `mean_ms`, `speedup.ratio` (`bbench` ABBA, `>= 6` runs) | `peak_rss_mib` (`wait4`) | Linux `--collect-counters`: 1-shot untimed `libcnt.so` (`malloc`, `calloc`, `realloc`, `free`, `allocB`, `memcpy`, `memcpyB`, `memmove`, `memmoveB`, `memset`, `memsetB`) |

Every report also records the commit and whether it had uncommitted changes (`git`), the host (`machine`: OS, CPU, core count, governor and the 1-minute load before and after the run), the compiler, and the quiet-host settings (`runner`).

## Regression limits

`bench-run --compare --fail-on-regression` decides, using each suite's `gates` in `bench/manifest.json`:

| What is compared | Suites | Limit |
| --- | --- | --- |
| Retired instructions (Linux with hardware counters) | `ui`, `compress`, `hash` | +3% |
| Wall time | `cli-bgrep`, `cli-bjq`, `bsqlite` | +5% |
| Wall time | `blood-test` | +10%, and more than 5 ms |
| Wall time when there are no hardware counters, as on macOS | `ui`, `compress`, `hash` | +10%, +15%, +15% |
| Coded output size | `compress` | +1% |
| Output digests, cache hits, warm allocations, layout sizes | All | No change for the worse |

A row the baseline has and the new report lacks also fails. `bench-run` skips a whole suite that either report lacks, so the wrapper fails unless every gated suite the baseline has was compared. A gated suite listed in `NEW_SUITES` (`tools/stone/bench/src/plan.blood`) that the baseline doesn't have is new: the wrapper names it on stderr and in the Markdown, doesn't compare it, fails unless it ran cleanly in the new report, and gates it from the first baseline that has it, so adding a gated suite doesn't fail every older baseline. Any other gated suite the baseline lacks is refused before anything runs.

### Quiet machines and sample counts

- A run stops with exit code `3` when the 1-minute load average is above `--max-load` (default `0.5`). On a shared machine, raise it or pass `--no-check-quiet`, but never for a baseline.
- Each suite picks its own number of timed runs: 10 pairs for `cli-bgrep` and `cli-bjq`, 3 rounds for `bsqlite`, 3 repeats for `blood-test`. `--runs N` overrides all of those; `ui` and `compress` have fixed counts. The CLI suites need at least 6 for a verdict and `bsqlite` takes at most 15.

## Comparing with the same design in Rust

`rg`, `jq`, `zstd` and SQLite are different designs, so they show how fast Stone's tools are, not what the language costs. That takes the same algorithm, data structures and thread count in both languages, Rust built with overflow checks as Blood's release builds are, the same target CPU, and identical output before any time counts.

The gate has no such comparison. [`AGENTS.md`](../../AGENTS.md) limits Rust sources to three places under `bench/`, and none belongs to a gated suite.

## Running the gate

The gate needs `blood-dev` from this checkout, because released builds don't have `bench-run --redact` yet. From the repository root:

```sh
sh tools/build-bdev.sh "$(command -v blood)" "$PWD/target/bdev-src" "$PWD/target/bdev-db" "$PWD/target/blood-dev"
(cd tools/stone/bench && blood build stone_bench.main -o ../../../target/stone-bench)
```

```sh
# Show what would run
target/stone-bench --blood-dev target/blood-dev --dry-run

# Record a baseline, on a quiet machine
target/stone-bench --blood-dev target/blood-dev --blood /path/to/blood \
  --out tools/stone/bench/baseline/macbook.json

# Check a change against it and write the pull request comment
target/stone-bench --blood-dev target/blood-dev --blood /path/to/blood \
  --compare tools/stone/bench/baseline/macbook.json --markdown-out bench/out/pr-comment.md

# Compare two saved reports
target/stone-bench --blood-dev target/blood-dev --compare base.json --candidate new.json --markdown
```

Paths are relative to the current directory. `--compare` can't name the same file as `--out`, or a failed run would replace the baseline with its own slower numbers and the next one would pass. The exit code is `0` when every gated suite is within its limits, `1` when one isn't, failed or wasn't compared, `2` for a mistake in the command or a file, and `3` when the machine is too busy or can't pin cores. The Markdown says PASS only when the exit code is `0`.

Reports are written with `--redact`: home directories become `~`, and this machine's user and host names become `<user>` and `<host>`, in `suites[]` too. The fields comparisons match by, such as suite and row names, are never rewritten. Someone else's home directory with a space in its name is only partly hidden, so read a report before committing it.

The tool is its own workspace. To test it: `(cd tools/stone/bench && blood check && blood lint && blood test)`.
