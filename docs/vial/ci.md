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
| `vial-ci compiler-key` | Prints a hash of everything the compiler build reads, so CI can reuse a build of the same sources. |
| `vial-ci verdict KNOWN REPORT...` | Fails on any test problem that [`known-gaps.tsv`](../../tools/vial/ci/known-gaps.tsv) doesn't list. |
| `vial-ci jobs WORKFLOW RESULTS [JOB...]` | Fails unless every job of the workflow succeeded, or was skipped and is one of `JOB`. It decides `vial-ci ok`, the one check a pull request has to pass. |

Build and try it from the repository root:

```sh
(cd tools/vial/ci && blood test && blood build -o /tmp/vial-ci)
/tmp/vial-ci upstream origin/main HEAD
```

## Known gaps

`blood test` refuses to run a test whose native library is missing. A line in `known-gaps.tsv` excuses
a refusal only if the test's name starts with the first column and the message contains the second.
Use the linker's or C compiler's whole message, so a misspelled call into the library isn't excused.
A test that runs and fails is never excused. Problems also show as annotations on the pull request.
