# vial-plants

Bugs to plant in the proof checker, one at a time, to see that a test notices each. [`docs/vial/proofs.md`](../../docs/vial/proofs.md) explains the checker.

```sh
tools/vial-plants/run.sh            # all of them, about an hour
tools/vial-plants/run.sh register   # the ones with "register" in their name
```

It works in a git worktree of its own and exits 1 if a plant is missed or no longer compiles.

`plants.patch` has a `plant:` line and a small diff for each bug. When the checker changes, fix the diffs that no longer apply. When it gets a new rule, plant a bug in it.
