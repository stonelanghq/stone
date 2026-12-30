# Trusted claims

How std can drop a check it knows can't fail, and what stops that from going wrong.

Status: built, with one use. `Vec.binary_search` drops its bounds check for each step.

## Why it exists

A binary search reads `s[mid]`, and `mid` is always inside the list. LLVM can't see why, so it kept a check on every step. Copied into C on an Apple M-series Mac, the loop took 17 to 32% longer with the check than without it.

Vial's prover will be able to show this fact later. Until then, std states it:

```blood
std.rt.trust_claim(mid < s.len)
let item = s[mid]
```

## What each build does with it

| Build | A claim is |
|---|---|
| `blood build --release`, `blood test --release` | Believed. The checks that follow from it are gone |
| Either of those with a sanitizer | Checked |
| The prebuilt std that dev and test builds link | Checked |
| `blood build --dev`, `blood test`, the interpreter | Checked. A false one traps with `assertion_failed` |

## The risk

In a release build, a false claim is undefined behavior: the program could read memory outside the list. Rust's `assert_unchecked` works the same way.

So this is a new place where Vial trusts what std says instead of checking it. What keeps it small:

- **Programs and packages can't use it.** `std.rt` is open only to std and to the compiler's own source. The compiler knows the function by its symbol, which no other package can produce.
- **It's off by default.** Only a release build turns it on, and code that believes claims never shares a cache entry with code that checks them.
- **It's tested both ways.** The search is compared with a walk over the list, for every number type, at every length to 70 and at 1,000. `blood test` checks each claim on the way, and `blood test --release` runs the code that ships.
- **There's one use.** Each call has a comment saying why the claim always holds. A new use has to be agreed first.

## When it goes away

Once the prover can show a claim, delete the call. The code around it doesn't change.
