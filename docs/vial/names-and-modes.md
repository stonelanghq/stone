# Names and modes

What `blood`, `vial` and `blood vial` each do, and where the two names can stand in for each other.

Status: design, nothing built yet. "Today" means `main` on December 28, 2026. Counts leave out tests and comments.

## The short version

| You type | You get |
|---|---|
| `blood` | Blood's commands, flags and rules, with Vial's bug fixes and speedups |
| `vial` | All of that, plus Vial's features |
| `blood vial` | The same as `vial` |

**`vial` and `blood vial` are identical.** The request was for `blood vial` to be the best of both: Blood's behavior plus Vial's features. If Vial never changes what a working Blood program does, plain `vial` is already that, and there's nothing left for a third mode to do. So I propose two modes with three spellings, and one rule that keeps it true:

> A Vial feature may add something. It may not change what a program that Blood accepts does.

`blood vial` is still worth having. It works wherever only a program called `blood` is installed, and in tools that let you change the arguments but not the program.

If Vial ever wants to break that rule, the spellings split: `vial` gets the new behavior and `blood vial` keeps Blood's. That would cost a third mode and a second run of every test it affects. If the change reached `std`, it would also need a second prebuilt `std`. I'd avoid it for as long as we can.

## What `blood` leaves out

Every bug fix, crash fix and speedup applies in both modes. Only features are left out of `blood`.

| Change | Pull requests | In `blood`? |
|---|---|---|
| Speedups | #13, #20, #28, #29 | Yes |
| Signals, sockets, timeouts, terminal and core dump fixes | #7, #15 to #19, #23 | Yes |
| Safe saving | #11 | Yes, with one problem below |
| Wrong result for `-0.0` in Apple release builds | #14 | Yes |
| Clearer JSON errors | #9, #10 | Yes |
| JSON objects built to collide are refused | #8 | Yes |
| Ownership holes closed | #12, `ownership/fresh-field-read` | Yes |
| `check --proof` | #30 | **No** |
| `build --proof` | Planned in #21 | **No** |

So the whole difference today is one flag.

### Where "exactly like Blood" isn't exact

- **Some programs Blood accepts are refused.** The ownership fixes refuse code that could use freed memory or never close a file. The JSON limit refuses an object once 2,048 of its keys hash alike. I'd keep both in `blood`: those programs were already broken or open to attack.
- **Some error text differs.** A program that compares the text of a JSON error will notice.
- **`std` has a few extra functions**, such as `Semaphore.acquire_cancel` in #16. Code that uses them won't build with Anomaly's Blood.
- **#11 breaks correct code.** It adds a `Replace` case to `std.sim.SimOp`, so a `match` that listed every case stops compiling. Modes can't fix that without two copies of `std`. #11 should find a way without the new case, or we accept the break and say so in its release notes.

**`std` never depends on the mode.** It ships prebuilt, so a second version would mean a second prebuilt copy, and a second run of its tests and of every package's. If a change to `std` would alter a correct program, it gets a new function instead.

### Features still to come

| Planned | How it fits |
|---|---|
| A proof count on every build | `vial build` prints it, `blood build` doesn't |
| Data layout from a profile | A flag, because a program can see the size of its own types |
| `where` ranges picking smaller integers | Same |
| Running effect-free functions in parallel | A speedup if nobody can tell. Until that's shown, a flag |
| Memory limits in signatures | New syntax, so only in `.vial` files |

For new syntax, the file's ending should decide, not the command. The same file then always means the same thing, and saved results don't need to know the mode.

## Choosing the mode

The command you type is the only thing that sets it.

1. If the program was started under the name `vial` (`vial.exe` on Windows), the mode is Vial.
2. If the first word after `blood` is `vial`, the mode is Vial, and that word is dropped.
3. Anything else is Blood, including renamed copies such as `blood-new`.

`vial` is a link to the same program, or a copy on Windows. `std.os.argv0_bytes` already gives us the name it was started under.

- `blood vial` is an error in Blood today (`unknown command 'vial'`, exit code 2), so nobody's working command changes.
- The word has to come first. `blood --json vial check` is refused, with a line that says to move it.
- `vial vial` and `vial blood` are unknown commands.
- Scripts work as they do now: `#!/usr/bin/env vial` runs in Vial mode, `#!/usr/bin/env blood` in Blood mode.

### No project setting

A project can't pick the mode, for two reasons. Plain `blood` has to behave like Blood everywhere, so a setting could never change it. And Blood refuses fields it doesn't know (`Package has no field 'mode'`), so adding one to `package.blood` would stop the project building with Anomaly's Blood. A project that wants proofs in CI writes `vial check --proof` there.

### Projects that pin a Blood version

This one would go wrong without anyone noticing. When a project says `toolchain: "0.0.26"`, Blood downloads that release from `anomalyco/blood` and hands the command over. After that, `vial check` would be running Anomaly's compiler under the name `blood`.

| Mode | Pin | What happens |
|---|---|---|
| Blood | Any | What Blood does today, download included |
| Vial | The Blood version this Vial is built on, or older | Vial runs |
| Vial | Newer | Refused: `this project needs Blood 0.0.26, and this Vial is built on 0.0.25` |

`BLOOD_TOOLCHAIN=X.Y.Z` follows the same table. `vial update` and `vial toolchain` would fetch Anomaly's releases too, so both refuse until Vial has its own.

The `vial` link must point at Vial's own folder. Blood's installer links `bin/blood` to `default/blood`, and `blood update` moves `default` to Anomaly's newest release. A `vial` link through `default` would turn into plain Blood after an update.

## Which names are interchangeable

These work in both modes, so the command you use never changes which files are found.

| Name | Vial spelling | If both exist |
|---|---|---|
| Source files, `foo.blood` | `foo.vial` | Refused: keep one |
| Settings, `BLOOD_JOBS` | `VIAL_JOBS` | Fine if equal, refused if they differ |
| Commands, `blood check` | `vial check` | No conflict |
| `package.blood`, `workspace.blood`, `package.lock` | None | `package.vial` is refused: rename it |
| `.blood/`, `~/.cache/blood` | None | Shared |
| `blood.` and `std.` in code | None | `vial` stays an ordinary package name |

A Blood project has nothing to rename and builds with Vial as it is.

There's no `blood.toml`. Blood's project files are `package.blood` and `workspace.blood`, written as Blood values.

### Source files

Blood already accepts a second ending, a blood drop character (U+1FA78), on Anomaly's current branch. The list is in `compiler/host/source_ext.blood`, and having `foo` under both endings is already refused. `.vial` becomes the third entry.

Anomaly's Blood skips `.vial` files, so a package meant for both should use `.blood`. The reverse is a small risk: a Blood project that keeps unrelated `.vial` files beside its source would now have them read as code.

### Settings

The first thing `main` does is copy each `VIAL_X` to `BLOOD_X`. Everything after that uses `BLOOD_X` as it does now, so the 95 files that name one stay as they are, and programs the compiler starts inherit it.

- Only names the compiler knows are copied: the table in `compiler/drive/env_knobs.blood`, plus `BLOOD_RT_*`. Someone's own `VIAL_TOKEN` is left alone.
- An empty value counts as set, because Blood gives some empty settings a meaning.
- When the two differ, the command stops with exit code 2: `BLOOD_JOBS is 1 and VIAL_JOBS is 2. Unset one.`
- A finished program started by itself reads only `BLOOD_RT_*`. Supporting both there would add work to the start of every program.

### Why the rest keeps one name

**Project files.** Their names are written out on 185 lines in 50 files, 34 of them in the compiler. Each would be a conflict waiting for the next merge from Anomaly, and the project would stop building with Blood. The message for `package.vial` reuses the one the drop ending already gets.

**Caches.** Sharing them means switching commands rebuilds nothing. Saved test results, builds, lint results and the prebuilt `std` already carry the exact compiler that made them, so Anomaly's Blood and Vial shouldn't mix theirs up. I haven't traced every key, so a test covers it (see [CI](#ci)).

**Code.** `blood.` names the compiler's own modules, and ordinary programs rarely use it. A second spelling would need support in name lookup, `show`, lint and the editor server. Reserving `vial` would also break a Blood project that has a package called `vial`, which is allowed today. Vial's compiler code lives in `blood.vial`, under `compiler/vial/`.

## What you see

| Command | Prints |
|---|---|
| `blood --version` | `blood 0.0.25 (vial dev, #1a2b3c4d, store vintage #e480e909)` |
| `vial --version` | `vial dev (blood 0.0.25, #1a2b3c4d, store vintage #e480e909)` |

`blood X.Y.Z` stays at the front because scripts look for it, Anomaly's own CI included. The part in parentheses tells us which compiler a bug report came from. `dev` becomes a number at Vial's first release. `--json` gains two fields, `vial` and `mode`.

A Vial flag in Blood mode gives Blood's own error and exit code, plus one line:

```text
unknown flag '--proof'
`--proof` is a Vial feature: run `vial check --proof`
```

In Vial mode, the usage text says `vial` and lists Vial's flags. Hints inside other messages keep saying `blood check`. They're on 101 lines in 40 of Anomaly's files, and the commands they name work.

## In the code

The mode is worked out once, in `compiler/vial/names.blood`, and only the command line sees it. The parser turns it into ordinary options such as `proof: 90`. Checking, code generation and saved results get the options and never the mode.

| Anomaly's file | Edit |
|---|---|
| `compiler/drive/cli.blood` | `main` asks `names.blood` for the mode, copies the settings and checks the pin. `--version` prints both names |
| `compiler/drive/cli_parse.blood` | A `vial_flags` column in the verb table, beside `hidden_flags`. Blood mode refuses what's in it |
| `compiler/drive/env_knobs.blood` | Let `names.blood` ask whether a setting is known |
| `compiler/host/source_ext.blood` | Add `.vial` to the list |
| `compiler/drive_core/workspace/manifest.blood` | Two messages assume there's only one extra ending |

A new Vial flag is then one word in a table. A test fails if any file besides `names.blood`, `cli.blood` and `cli_parse.blood` mentions the mode, so an `if vial` can't creep in further down.

### What each mode costs

| | Code | Tests |
|---|---|---|
| `blood` | None. It's the default, and Anomaly's tests already cover it | The existing suite |
| `vial` | The five edits above and one new file | One test per Vial flag, plus the checks below |
| `blood vial` | One comparison that drops a word | One test |

## CI

The full suite runs once, in Blood mode. Code below the parser can't see the mode, so running it again would test the same thing twice. Vial mode adds:

1. **Parser tests.** For every verb, Vial mode accepts each flag Blood mode does and produces the same request. Each Vial flag works in Vial mode and is refused in Blood mode.
2. **Name tests.** Every rule in [Choosing the mode](#choosing-the-mode), the pin table, and each "both exist" row.
3. **One check on the real program,** `vial-ci names`. It builds a small project as `blood`, `vial` and `blood vial`, each with an empty cache so none can return another's saved build, and fails unless the three outputs are byte for byte the same.
4. **One check against Anomaly's release,** in the same command. It runs a few projects through released Blood and through ours, and compares exit codes and what the built programs print. One of them is a program that only released Blood accepts, checked there first with a shared cache. Ours must still refuse it.

The last two fit in the `commits` job, which already downloads both compilers. My target is under a minute for the pair; I haven't measured it.

Anomaly's tests are the main guard on Blood mode. A pull request that changes what one of them expects is changing Blood's behavior, and has to say why. #30 edits one today, because `--proof` shows up in `blood check --help`. With `vial_flags`, that edit goes away.

## Order of work

1. The mode, `blood vial`, `--version` and the test that keeps the mode in three files.
2. `vial_flags`, with `--proof` moved into it. It needs #30 first.
3. The pin rule.
4. `VIAL_*` settings.
5. `.vial` files.
6. `vial-ci names`.

Installing the `vial` link waits for Vial's first release.

## To decide

- **Are `vial` and `blood vial` the same?** I say yes, with the rule at the top.
- **Do project files keep one name?** I say yes. Accepting `package.vial` is possible, but it's the most expensive name here to support.
- **Does #11 keep its new `SimOp` case?** I'd look for a way without it.
