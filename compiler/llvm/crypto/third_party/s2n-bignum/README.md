# s2n-bignum (vendored)

Formally verified x86-64 routines from [s2n-bignum](https://github.com/awslabs/s2n-bignum), used by
`compiler/llvm/crypto/curve.blood` for X25519 on x86-64 Linux CPUs with BMI2 and ADX. Every other
target and CPU runs Vial's own code in `std/crypto/x25519.blood`.

Commit: `8426974d94b1d64539658dffcba70ae8eca135f0`

| File | SHA-256 |
| --- | --- |
| `include/_internal_s2n_bignum_x86_att.h` | `4071bcd6552e0bd6cb82163b82f11cba63c6aa731c32380c5e8bfd467e9bc91b` |
| `x86_att/curve25519/curve25519_x25519.S` | `ceb0e236702a1d76540a78c51814cc82128630568c88f7e7f242a9aa0b011831` |
| `x86_att/curve25519/curve25519_x25519base.S` | `c3afcf71c6f7e3171224991cd89ceece87cb7210296704bab07db308577b7914` |

The files are copied unchanged from that commit. `LICENSE` is upstream's: s2n-bignum is offered
under Apache-2.0, ISC or MIT-0, at the user's choice. Vial takes it under **MIT-0**.

`tools/s2n-bignum/gen.sh` turns these files into `compiler/llvm/crypto/s2n_x25519.blood`. To
update, copy the new upstream files here, change the commit above, rerun the script from the
repository root, and check that the X25519 tests in `std/crypto/x25519_tests.blood` and
`compiler/llvm/curve_tests.blood` still pass.
