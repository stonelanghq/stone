# Stability

No program may crash, hang, give a wrong answer or use up the machine's memory because of the
language. This page covers the tools that look for programs that do.

## Fuzzing the compiler

`stone-fuzz` changes programs that work and gives the results to `blood check`. If one passes and has
a test in it, `blood test` builds and runs it too. The source is in
[`tools/stone/fuzz/`](../../tools/stone/fuzz/).

From the repository root:

```sh
(cd tools/stone/fuzz && blood test && blood build -o /tmp/stone-fuzz)
/tmp/stone-fuzz compiler/check/*_tests.blood compiler/own/*_tests.blood --blood "$(which blood)" --out /tmp/found
```

It takes its programs from the string literals in the files it's given, because the compiler's own
tests hold thousands of small ones. A file with none counts as a program itself. Programs the compiler
refuses as they are get skipped.

**The changed tests really run**, with your permissions and no sandbox. Only give it files whose code you'd
run yourself. Both limits below also stop what a run starts, and Ctrl-C cleans up before it ends. One
thing can stay behind: a process that a test puts in a group of its own, when the test then ends by itself.

These count as problems:

| Problem | What happened |
| --- | --- |
| `Crash` | A signal ended the compiler or a program it built, or it left with an exit code above 2. |
| `Hang` | It was still running after `--seconds` (60). |
| `Memory` | The compiler's own processes went over `--megabytes` (4096). |
| `Output` | `blood check` printed more than 128 MB. |
| `Internal` | It ended by itself but reported a fault of its own, such as `internal_error`. |

Refusing a bad program isn't a problem. Neither is a changed test that fails, never ends, prints or grows
without end, or calls itself until the stack is full: that's the program's own doing. A run that does is
stopped at the same limits. So if the compiler turns a good program into one that loops or calls itself
without end, this tool doesn't see it.

Each find is saved as `PROBLEM-SEED.blood` in `--out`, and the first of its kind is then cut down to the
part that causes it. Crashes of the compiler are told apart by the top of their stack, and other crashes
and internal errors by their message. Later ones that look the same are only listed. Hangs and memory
finds say nothing about their cause, so each one is saved.

A seed always makes the same program from the same files, so `--from SEED --count 1` repeats one. To use
more cores, run several with different `--from` values. The last lines say how many programs each stage
of the compiler refused. About 60% stop at `load` when it starts from the compiler's own tests. If nearly
all do, start from other files.

The memory limit is checked five times a second, so a run can go past it for a moment.
