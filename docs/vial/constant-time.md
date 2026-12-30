# Constant-time functions (`@ct`)

`@ct` asks the compiler to check that a function's running time and memory accesses don't depend on its secrets.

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
- be a float (`secret_float`)
- reach a parameter the callee doesn't list as secret, a function that isn't `@ct`, a closure, a `return` without `return` listed, or a `fail` (`secret_escape`)

Wrapping arithmetic, casts, rotates, multiply-high, carry chains, little-endian loads and stores at public offsets, `black_box` and `volatile_zero` take secrets. Calling a function whose result is secret is only allowed inside `@ct`.

What it doesn't cover: the machine code LLVM produces (ctgrind and BINSEC/Rel check that), speculative execution, and power or frequency side channels. Constant time is claimed for release builds only: `--dev` builds lower `black_box` as a plain copy.
