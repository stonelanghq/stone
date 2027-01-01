# Type checks in generic code

How a generic function can treat some types specially without every program paying for it.

Status: built. Nothing in the language changed. `std.mem.same_type` was already in std, and Stone's compiler now settles it earlier.

## What it does

`std.mem.same_type<A, B>()` says whether two types are the same one. Std's sorts use it to pick a faster method for numbers:

```blood
if std.mem.same_type<T, u64>() || std.mem.same_type<T, i64>() { sort_as_integers(mut xs) }
else { sort_by_comparing(mut xs) }
```

The compiler makes a separate copy of a generic function for each type it's used with, and in each copy the answer is known. Blood leaves the choice to LLVM, which runs after every function the copy mentions has been compiled. So a program that only sorts text still compiled the integer sorts, and some of them stayed in the program.

Stone answers the question when it makes the copy, and removes the side that can't run. Nothing asks for the functions only that side calls, so they're never compiled. This holds for dev and release builds.

## What it saves

Measured on an Apple M-series Mac, with the float sorts from `perf/sort-floats` in std:

| Program | Without | With |
|---|---|---|
| Sorts lists of floats, and little else | 313 KB | 209 KB |
| `bjq` | 2,946 KB | 2,945 KB |

So it's worth a lot to a small program that sorts, and nothing to a large one that already uses most of std. Build time didn't change: a one-line edit to `bjq` costs 7.3 s of processor time, against 7.4 s without.

It costs one walk over each generic copy, plus a rewrite of the few that call `same_type`.

## Using it

Put the check in the function that makes the choice. The compiler looks at one function at a time, so it can't see through a helper that returns the answer:

| Written as | Other side removed? |
|---|---|
| `if same_type<T, u64>()` | Yes |
| `if !same_type<T, u64>()` | Yes |
| `if same_type<T, u64>() \|\| same_type<T, i64>()` | Yes |
| `if same_type<T, u64>() && ready` | When the types differ |
| `if is_integer<T>()`, with the check inside `is_integer` | No |
| `let wide = same_type<T, u64>()`, then `if wide` | No |

A "No" is still correct. It only leaves the choice to LLVM, as before.

Two structs with the same fields are still different types.

## How it works

`fold_type_tests` in [`compiler/link/same_type.blood`](../../compiler/link/same_type.blood) runs on each generic copy, after its types are filled in and before the compiler collects the functions it calls:

1. Replace each `same_type` call with its answer.
2. Follow the answers through `!`, `&&`, `||` and `if`, until nothing new is known.
3. Turn each settled branch into a jump, and drop the blocks nothing reaches.

Only std's own `same_type` is recognised, by its definition. A function of yours with that name is called like any other.
