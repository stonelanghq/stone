# Quality charter

What every change to Stone has to meet. Reviewers check against this page and can cite a rule by its number.

## What wins

| Priority | |
|---|---|
| 0 | Code quality |
| 1 | Maintainability and performance |
| 2 | Security |

When two of these conflict, the lower number wins.

## Changes

1. **Keep commits focused.** Each one does one thing, and builds and passes its tests without the commits after it.
2. **Open one pull request per task.**
3. **Leave nothing loose.** No duplicate or dead code or Markdown. Docs are one file per topic in `docs/stone/`. Tools go in `tools/stone/<tool>/`, without a README.

## Tests

4. **Every change has tests.** A bug fix starts with a test that fails because of the bug.
5. **A test has to prove something.** Revert the change and watch it fail. If a fix has several parts, break each one separately.
6. **Some tests don't count:** tautologies, duplicates, tests with no assertion, and tests that only exercise a mock.
7. **Write expected values by hand,** or get them from another source. Never build them with the code being tested.
8. **Test a helper where it's used,** as well as alone. A correct helper that nobody calls fixes nothing.
9. **Cover the edges.** Test every row of a table, and both sides of every limit.
10. **Make sure tests run.** One that returns early on some systems must run for real on another. A loop over generated cases asserts how many it ran.

## Speed

11. **Add no allocations or copies to a hot path.**
12. **Bring numbers.** A performance change shows measurements from before and after.
13. **Never be slower than Blood or Rust, on any shape of input.** If a change speeds up most shapes and slows one down, fix that one. Don't drop the gain.

## Code

14. **Write kernel-quality code,** the kind that would pass review in the Linux kernel:
    - Get the data structures right first. The code follows from them.
    - A function is small and does one thing.
    - Names say what things are.
    - Clever code needs a comment that says why it's there and what it costs.
    - Other comments explain why, never what.
    - Don't defend against cases that can't happen.
    - Don't build for needs nobody has yet.
    - Error paths are as clear as the path where everything works.
    - A hot path states its cost.
