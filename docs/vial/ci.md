# CI

`vial-ci` holds the parts of Vial's CI that need logic. Its source is in
[`tools/vial/ci/`](../../tools/vial/ci/).

| Command | What it does |
| --- | --- |
| `vial-ci upstream BASE HEAD` | Counts the lines a change edits in Anomaly's files. Vial's own paths are listed in `VIAL_PATHS` ([`upstream.blood`](../../tools/vial/ci/src/upstream.blood)). |
| `vial-ci test FOLDER... --index I --total N --times FILE --reports DIR` | Runs one of `N` equal shares of the tests, going by the seconds in [`test-times.tsv`](../../tools/vial/ci/test-times.tsv). A folder it doesn't list counts 3 seconds per test file. |
| `vial-ci commits BASE HEAD --blood BIN --seed BIN` | Type-checks each commit by itself: the packages and Vial tools it changes, plus `compiler/` if the compiler is built from any of them. It checks out each commit in turn. |
| `vial-ci scope BASE HEAD` | Prints how much of CI a change needs: `docs` or `tools` for changes only to Vial's own, which skip the compiler and the test suite, or `everything`. `vial-ci` itself needs everything, because it decides which failures count. |
| `vial-ci names --blood BIN --dir DIR --upstream REF` | Starts the compiler as `blood`, `blood vial` and `vial`, and checks the version, a type-check, `update` and a pinned project under each. Fails if `compiler/vial/pins.blood` is wrong about whether the Blood underneath is a release, going by Anomaly's tags and their branch `REF`. |
| `vial-ci plan --times FILE [--base COMMIT --head COMMIT]` | Prints the test jobs as a GitHub matrix: the ones near a change, or all 18 without `--base`. The suites and what they cover are in [`plan.blood`](../../tools/vial/ci/src/plan.blood). |
| `vial-ci compiler-key` | Prints a hash of everything the compiler build reads, so CI can reuse a build of the same sources. |
| `vial-ci verdict KNOWN REPORT...` | Fails on any test problem that [`known-gaps.tsv`](../../tools/vial/ci/known-gaps.tsv) doesn't list. |
| `vial-ci jobs WORKFLOW RESULTS [JOB...]` | Fails unless every job of the workflow succeeded, or was skipped and is one of `JOB`. It decides `vial-ci ok`, the one check a pull request has to pass. |
| `vial-ci nightly-title WORKFLOW JOBS` | Prints the title of the issue for a nightly run that didn't succeed: that it's failing, or that it got no runner. |
| `vial-ci nightly-bench --bench BIN --report FILE [--patience MINUTES]` | Builds main as last compared and main now, waits for a quiet machine, and compares their speed. Exits with 1 if main got slower, 2 if it couldn't compare, and 3 if the machine never got quiet. |

Build and try it from the repository root:

```sh
(cd tools/vial/ci && blood test && blood build -o /tmp/vial-ci)
/tmp/vial-ci upstream origin/main HEAD
```

## How a change lands

1. Each push to a pull request type-checks its commits, builds the compiler, runs lint and the repo's
   hygiene checks, and runs the tests near the change:

   | Changed | Tests |
   | --- | --- |
   | Only `*_tests.blood` files | The folders they're in |
   | `std/` | std, packages and apps |
   | `pkg/` | Packages and apps |
   | `compiler/` | The compiler's |
   | `apps/`, `bench/`, `docs/` | Apps, benchmarks and docs |
   | CI itself | std's, to try the change out |
   | Only `docs/vial/` or Vial's other tools | None |
   | Anything else | All |

2. Once `vial-ci ok` passes, the pull request can join the merge queue. The queue merges it with main and
   whatever is ahead of it, then runs all tests and the compiler's self-build on that commit. This is
   where a std change that breaks the compiler's tests shows up.
3. If everything passes, that commit becomes main, and the push builds the compiler from nothing and has it
   build itself. If something fails, the pull request leaves the queue.
4. Every night at 07:17 UTC the full suite runs on main. If it fails, an issue opens. A run
   that never got a runner is noted in a standing issue of its own.

`vial-macos` runs std's tests, and those of the packages that talk to the system, on Apple silicon every
night at 08:47 UTC. It doesn't run on pull requests, because GitHub rarely has such a machine free and drops
the jobs untested, so start it by hand for a change to macOS code.

To run the full suite on a branch, start `vial-ci` by hand from the repository's Actions page.

## The nightly runs on our Mac

GitHub's machines can't count cycles, and it rarely has Apple silicon free, so a Mac of ours checks main at
night. [`nightly-mac.sh`](../../tools/vial/ci/nightly-mac.sh) starts at 4:00, takes the `heavy` slot in dibs
and does two things in it:

1. **The benchmark** compares main's speed with the night before. It builds both compilers, waits up to 90
   minutes for a load of 0.5 or less, and runs `vial-bench` for 10 rounds.
2. **The macOS tests** are those `vial-macos` runs, judged the same way.

Each opens an issue of its own, or comments on the one it has, when the night didn't go well:

- **"… is failing"**: a row got slower, a test failed, or it couldn't run.
- **"… got no quiet window"**: the Mac was busy, or the slot came too late: 6:00 for the benchmark, 7:00
  for the tests. The next benchmark covers both days.
- **"… got no disk space"**: less than 5 GB was free, so it didn't start.

The last two are standing issues, opened again if someone closed them.

To install it on an Apple silicon Mac that has Apple's command line tools, dibs, `gh`, and a program at
`~/.config/vial/vialhq-token` that prints a GitHub token:

```sh
mkdir -p ~/vial-nightly/toolchain
git clone https://github.com/vial-lang/vial.git ~/vial-nightly/vial
cp ~/vial-nightly/vial/tools/vial/ci/nightly-mac.plist ~/Library/LaunchAgents/org.vial-lang.nightly-mac.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/org.vial-lang.nightly-mac.plist
```

It keeps everything in `~/vial-nightly`, and downloads the Blood it builds with. The logs of the last night
are `last-run.log` and `results/`. To remove it, run `launchctl bootout gui/$(id -u)/org.vial-lang.nightly-mac`
and delete the plist and `~/vial-nightly`.

## Known gaps

`blood test` refuses to run a test whose native library is missing. A line in `known-gaps.tsv` excuses
a refusal only if the test's name starts with the first column and the message contains the second.
Use the linker's or C compiler's whole message, so a misspelled call into the library isn't excused.
A test that runs and fails is never excused. Problems also show as annotations on the pull request.
