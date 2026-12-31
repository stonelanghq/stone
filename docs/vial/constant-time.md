# Constant-time functions (`@ct`)

`@ct` asks the compiler to check that a function's running time and memory accesses don't depend on its secrets.

**The check reads your source, not the machine code.** A function that passes it can still end up with a branch or a secret-dependent address after LLVM optimizes it. Until the compiler inserts its own barriers (planned), treat `@ct` as a check on what you wrote, not a guarantee about what runs. `std.crypto` is checked separately on the compiled code by ctgrind and BINSEC/Rel.

```blood
@ct(secret: [key, return])
@overflow(wrap)
fn pick(key: u64, a: u64, b: u64) -> u64 {
    let m: u64 = 0 - (key & 1)
    (a & m) | (b & ~m)
}
```

`secret: [..]` lists the secret parameters, and `return` when the result is secret. Everything else is public, including slice lengths.

Inside an `@ct` function, a secret, or anything computed from one, may not:

- decide an `if`, `while`, `match`, `&&`, `||` or `assert` (`secret_branch`)
- index an array or slice, or give a load or store offset (`secret_index`)
- take part in `/` or `%` (`secret_divide`)
- feed checked arithmetic, whose overflow check is a branch: use `@overflow(wrap)` (`secret_trap`)
- be a float, or be converted to or from one (`secret_float`)
- reach a parameter the callee doesn't list as secret, a function that isn't `@ct`, a closure, a `return` without `return` listed, a `fail`, a `mut` parameter you don't list, or memory the check can't follow, such as an arena or a dereference (`secret_escape`)

Wrapping arithmetic, casts, rotates, multiply-high, carry chains, little-endian loads and stores at public offsets, `black_box` and `volatile_zero` take secrets. A `mut` parameter listed in `secret: [..]` comes back secret. Calling a function whose result or listed `mut` parameter is secret is only allowed inside `@ct`, and such a function can't be taken as a value, since a call through the value isn't checked.

What it doesn't cover: the machine code LLVM produces (see above), speculative execution, and power or frequency side channels. `--dev` builds lower `black_box` as a plain copy, so they're never constant-time, whatever the check says.
