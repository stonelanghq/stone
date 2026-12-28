# Stability

No program may crash, hang, give a wrong answer or use up the machine's memory because of the
language. This page covers the tools that look for programs that do.

## Fuzzing the compiler

`vial-fuzz` changes programs that work and gives the results to `blood check`. If one passes and has
a test in it, `blood test` builds and runs it too. The source is in
[`tools/vial/fuzz/`](../../tools/vial/fuzz/).

From the repository root:

```sh
(cd tools/vial/fuzz && blood test && blood build -o /tmp/vial-fuzz)
/tmp/vial-fuzz compiler/check/*_tests.blood compiler/own/*_tests.blood --blood "$(which blood)" --out /tmp/found
```

It takes its programs from the string literals in the files it's given, because the compiler's own
tests hold thousands of small ones. A file with none counts as a program itself. Programs the compiler
refuses as they are get skipped.

These count as problems:

| Problem | What happened |
| --- | --- |
| `Crash` | A signal ended the run, or an exit code above 2 did. |
| `Hang` | It was still running after `--seconds` (60). |
| `Memory` | It went over `--megabytes` (4096), counting every process it started. |
| `Internal` | It ended by itself but reported a fault of its own, such as `internal_error`. |

Refusing a bad program isn't a problem. Each different problem is cut down to the part that causes it
and saved as `PROBLEM-SEED.blood` in `--out`.

A seed always makes the same program from the same files, so `--from SEED --count 1` repeats one. To use
more cores, run several with different `--from` values. The last lines say how many programs each stage
of the compiler refused. If most stop at `load`, start from other files.

The memory limit is checked five times a second, so a run can go past it for a moment.
