# CI

`vial-ci` holds the parts of Vial's CI that need logic. Its source is in
[`tools/vial/ci/`](../../tools/vial/ci/).

| Command | What it does |
| --- | --- |
| `vial-ci upstream BASE HEAD` | Counts the lines a change edits in Anomaly's files. Vial's own paths are listed in `VIAL_PATHS` ([`upstream.blood`](../../tools/vial/ci/src/upstream.blood)). |
| `vial-ci test FOLDER... --index I --total N --times FILE --reports DIR` | Runs one of `N` equal shares of the tests, going by the seconds in [`test-times.tsv`](../../tools/vial/ci/test-times.tsv). A folder it doesn't list counts 3 seconds per test file. |
| `vial-ci commits BASE HEAD --blood BIN --seed BIN` | Type-checks each commit by itself, or with `BASE` merged into it if it fails and is older: the packages and Vial tools it changes, plus `compiler/` if the compiler is built from any of them. It checks out each commit in turn. |
| `vial-ci scope BASE HEAD` | Prints how much of CI a change needs: `docs` or `tools` for changes only to Vial's own, which skip the compiler and the test suite, or `everything`. `vial-ci` itself needs everything, because it decides which failures count. |
| `vial-ci names --blood BIN --dir DIR --mirror REF --live URL` | Starts the compiler as `blood`, `blood vial` and `vial`, and checks the version, a type-check, `update` and a pinned project under each. If `HEAD`, a merge of one pull request, may bring Anomaly's commits or changes the version or `compiler/vial/pins.blood`, it also asks `URL` for their tags, and fails if `pins.blood` is wrong about whether the Blood underneath is a release. For any other change, the compiler only has to say what `pins.blood` does. |
| `vial-ci lint-range MIRROR --live URL --blood BIN` | Prints the two commits whose lint findings to compare. The older one is the last of Anomaly's commits that `HEAD` brings, or else what it's merged into. If `HEAD` changes `blood-lint.json`, it prints copies of the two that both have the new one, or both have none if `HEAD` deletes it. It fails if `BIN` doesn't accept a changed `blood-lint.json` anywhere in the repository, or if one turns a rule off. To do that on purpose, end a commit message with `Lint-off: RULE REASON`. It prints each reason it accepted after the two commits, and `lint` puts those in its summary. It knows theirs by our `MIRROR` of their branch, or by the branch at `URL` instead if GitHub made a commit that the mirror lacks. |
| `vial-ci packages --blood BIN --dir DIR` | Adds `http` to a new project with `vial pkg add`, then builds a server with it and has it answer a request. Fails if a package isn't ours, at the commit the compiler was built beside. |
| `vial-ci plan --times FILE [--base COMMIT --head COMMIT]` | Prints the test jobs as a GitHub matrix: the ones near a change, or all 15 without `--base`. The suites and what they cover are in [`plan.blood`](../../tools/vial/ci/src/plan.blood). |
| `vial-ci compiler-key` | Prints a hash of everything the compiler build reads, so CI can reuse a build of the same sources. |
| `vial-ci verdict KNOWN REPORT...` | Fails on any test problem that [`known-gaps.tsv`](../../tools/vial/ci/known-gaps.tsv) doesn't list. |
| `vial-ci jobs WORKFLOW RESULTS [JOB...]` | Fails unless every job of the workflow succeeded, or was skipped and is one of `JOB`. It decides `vial-ci ok`, the one check a pull request has to pass. |
| `vial-ci nightly-title WORKFLOW JOBS` | Prints the title of the issue for a nightly run that didn't succeed: that it's failing, or that it got no runner. |
| `vial-ci sync MAIN UPSTREAM --branch NAME --now SECONDS` | Merges Anomaly's new commits towards `main` through one pull request. This and the next five are described in [Keeping up with Anomaly](sync.md). |
| `vial-ci gate MAIN --on COMMAND` | Has another machine benchmark the open sync against `main`, and posts the result as `speed` does. |
| `vial-ci speed HEAD TABLE --exit-code CODE` | Posts a benchmark of the open sync. If no row got slower and its checks have passed, it puts that commit at the front of the merge queue. |
| `vial-ci landing REF MIRROR --live URL` | Fails if `HEAD`, which the merge queue built on the branch `REF`, brings commits of Anomaly's without a benchmark that stonelangbot posted and that found them level. It knows them by our `MIRROR` of their branch, and asks `URL` only about commits GitHub made that the mirror lacks. |
| `vial-ci readme` | Commits the newest Blood release that `HEAD` contains to the [README](../../.github/README.md), if that names another one. |
| `vial-ci release --now SECONDS` | Opens an issue when Anomaly's newest release is over 12 hours old and doesn't build Vial yet. |
| `vial-ci release-plan MAIN COMMIT` | Prints the tag for a [seed release](releases.md) of `COMMIT`. Fails unless it's on `MAIN` and passed the merge queue. |
| `vial-ci release-notes COMMIT UPSTREAM --adds TEXT --run URL` | Prints the notes for that release. |
| `vial-ci release-publish TAG --macos FOLDER` | Adds the macOS file to that release, publishes it and prints the `seed.json` that uses it. |
| `vial-ci pace MAIN UPSTREAM --now SECONDS --day DAY [--header]` | Prints the week's commits on both sides and how long theirs took to reach `main`, as a Markdown table row. |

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
   | `std/` | All of std's |
   | `compiler/drive/` | All of the compiler driver's |
   | Another folder of `compiler/`, `pkg/`, `apps/`, `bench/` or `docs/` | That folder's |
   | Only `*_tests.blood` files | The folders they're in |
   | CI itself | std's, to try the change out |
   | Only `docs/vial/` or Vial's other tools | None |
   | Anything else | All |

   A [sync](sync.md) runs none here. It needs all of them, and the queue runs those anyway.

2. Once `vial-ci ok` passes, the pull request can join the merge queue. The queue merges it with main and
   whatever is ahead of it, then runs all tests and the compiler's self-build on that commit. This is
   where a change that breaks the tests of code using it shows up. When the queue builds a pull request
   again, because one ahead of it left, the new build cancels the old one.
3. If everything passes, that commit becomes main, and the push builds the compiler from nothing and has it
   build itself. If something fails, the pull request leaves the queue.
4. Every night at 07:17 UTC the full suite runs on main. If it fails, an issue opens. A run
   that never got a runner is noted in a standing issue of its own.

`vial-macos` runs std's tests, and those of the packages that talk to the system, on Apple silicon every
night at 08:47 UTC. It doesn't run on pull requests, because GitHub rarely has such a machine free and drops
the jobs untested, so start it by hand for a change to macOS code.

To run the full suite on a branch, start `vial-ci` by hand from the repository's Actions page.

## Known gaps

`blood test` refuses to run a test whose native library is missing. A line in `known-gaps.tsv` excuses
a refusal only if the test's name starts with the first column and the message contains the second.
Use the linker's or C compiler's whole message, so a misspelled call into the library isn't excused.
A test that runs and fails is never excused. Problems also show as annotations on the pull request.
