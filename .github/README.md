<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="/docs/stone/brand/vial-logo-dark.svg">
  <img src="/docs/stone/brand/vial-logo.svg" alt="Stone" width="280">
</picture>

**Code nobody has to read.**

[Install Stone](/docs/stone/install.md)

</div>

AI agents write code faster than anyone can review it. Stone's answer: every function will carry a proof that it can't crash, can't touch freed memory and can't reach past its permissions, and a checker small enough to read in an afternoon will verify all of it, in milliseconds, on every build.

Stone is a fork of [Blood](https://github.com/anomalyco/blood), Anomaly's programming language. It's up to date with Blood 0.0.28, keeps merging Anomaly's work and builds this on top:

## The plan

- **100% proof coverage.** Every build shows one number: how much of your program is proven. Proven code drops its runtime checks, so safety makes it faster.
- **Proofs at the speed of a save.** Agents find a proof once, while they write. Every build after that only checks, and only what changed.
- **A checker you can read.** A few thousand lines verify the proofs for millions.
- **A compiler that learns your data.** Profile a program, and the next build packs data that's used together side by side: hot fields apart from cold ones, rows turned into columns where that's faster. Rust only reorders fields inside one struct.
- **Effects that buy speed.** A function that touches nothing and can't fail runs in parallel or reuses an earlier answer.
- **Every byte earns its place.** A `where` range picks the smallest integer that fits. Collections proven small enough use indexes in place of full pointers.
- **Memory limits in the signature.** Optional, and proven where possible.
- **Replay any crash.** Record a failing run and step through it on another machine.

## Proofs for safety, numbers for speed

Speed claims come with benchmarks anyone can rerun, raw data included. Every comparison with Rust gets three columns: Rust as it was, Stone, and Stone's design ported back to Rust. If Stone only wins because of a redesign, that table will say so. Once the benchmark gate is in place, a change that makes any of these numbers worse won't merge.

## Roadmap

| Step | State |
|---|---|
| Fork Blood 0.0.25 | Done |
| Build it and run Blood's full test suite | In progress |
| Fix bugs from our own review of Blood | In progress |
| Benchmark system | In progress |
| First proofs, on one real library | |

## Working with Blood

- Stone is an independent project built on Blood, which Anomaly releases under the MIT license. Stone keeps that license and its notices.
- Anomaly's branch is `dev`, kept as they publish it. Stone's work happens on `main`.
- The language will keep changing freely until 1.0.
- Pull requests are welcome.

## Security

Report security problems in Stone privately, through this repository's Security tab. Report problems in Blood itself to [Anomaly](https://github.com/anomalyco/blood/blob/dev/.github/SECURITY.md).

## License

MIT. See [LICENSE](/LICENSE).
