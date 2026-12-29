# Names and modes

What `blood`, `blood vial` and `vial` each do, and which names can stand in for each other.

Status: the modes, the pin rule and the refusals are built. `--proof` still has to move into Vial's flags, and the [later phase](#later-phase-settings-and-source-files) is design only. "Today" means `main` on December 28, 2026. Counts leave out tests and comments.

## Three modes

| You type | Vial's flags | Output and defaults |
|---|---|---|
| `blood` | Refused | Blood's |
| `blood vial` | Accepted | Blood's |
| `vial` | Accepted | Vial's |

Two yes/no answers cover it: are Vial's flags allowed, and is the output Vial's?

`blood vial` is the best of both. A script or editor that reads Blood's output keeps working, and it can use `--proof` too. `vial` is for people who want Vial's own help, version text and reports.

All three share one rule:

> No mode changes what a working program does.

A program built with `vial build` is the one `blood build` would have made. A flag can ask for something different, but the name you typed can't.

## What `blood` leaves out

Only features. Every bug fix, crash fix and speedup applies in all three modes, and one that changes behavior goes in the release notes.

| Change | Pull requests | In `blood`? |
|---|---|---|
| Speedups | #13, #20, #28, #29 | Yes |
| Signals, sockets, timeouts, terminal and core dump fixes | #7, #15 to #19, #23 | Yes |
| Saving a file through a link, and keeping its permissions | #11 | Yes |
| Wrong result for `-0.0` in Apple release builds | #14 | Yes |
| Clearer JSON errors | #9, #10 | Yes |
| JSON objects built to collide are refused | #8 | Yes |
| Ownership holes closed | #12, `ownership/fresh-field-read` | Yes |
| `check --proof` | #30 | **No** |
| `build --proof` | Planned in #21 | **No** |

### For the release notes

These differ from Anomaly's Blood in every mode:

- **#11 is a breaking change.** `Fs.write` to a link now saves to the file it leads to, where it used to replace the link. `std.sim.SimOp` also gains a `Replace` case, so a `match` that listed every case stops compiling.
- **Some programs are refused.** The ownership fixes refuse code that could use freed memory or never close a file. The JSON limit refuses an object once 2,048 of its keys hash alike.
- **Some error text changed.** A program that compares the text of a JSON error will notice.
- **Some refusals are worded differently**, in every mode. They no longer mention expression numbers such as `(moved at expr 5)`. A broken ownership rule now says what to change first. Blood's text still names the rule at the end. A few others use plainer words, and a type with the wrong number of type arguments is now named and pointed at. Rule names, exit codes and the fields in `--json` haven't changed.
- **`std` has a few extra functions**, such as `Semaphore.acquire_cancel` in #16. Code that uses them won't build with Anomaly's Blood.

`std` never depends on the mode. It ships prebuilt, so a second version would mean a second copy and a second run of every test that uses it.

### Planned features

| Feature | How it fits |
|---|---|
| A proof count on every build | Printed by `vial build`. The other two print it only with `--proof` |
| Data layout from a profile | A flag, because a program can see the size of its own types |
| `where` ranges picking smaller integers | A flag, for the same reason |
| Running effect-free functions in parallel | A speedup if nobody can tell. Until that's shown, a flag |

## Choosing the mode

The command you type is the only thing that sets it.

1. If the program was started under a name that begins with `vial`, the mode is `vial`. So `vial-0.1` counts. Case never matters, so `VIAL` counts too: disks on macOS and Windows usually ignore it, and a different mode with no warning would be worse than an odd spelling.
2. If the first word after `blood` is `vial`, the mode is `blood vial`, and that word is dropped.
3. Anything else is `blood`, including renamed copies such as `blood-new`.

- `blood vial` is an error in Blood today (`unknown command 'vial'`, exit code 2), so nobody's working command changes.
- The word has to come first. `blood --json vial check`, `vial vial` and `vial blood` stay unknown commands.
- Scripts work as they do now. `#!/usr/bin/env vial` runs in `vial` mode, `#!/usr/bin/env blood` in `blood` mode.

**Some tools resolve links.** `vial` is a link to a program called `blood` (a copy on Windows). A tool that follows the link and starts the real file gets `blood` mode. It should run `blood vial` instead. So should a wrapper that renames the program to something like `.vial-wrapped`, because that name doesn't begin with `vial`.

**Editors stay in `blood` mode until you change them.** Our Neovim guide starts `blood lsp`. Change that, and the command in any other editor's settings, to `blood vial lsp` or `vial lsp`. Our Zed extension only does highlighting, so there's nothing to change in it.

### No project setting

Plain `blood` has to behave like Blood everywhere, so a setting couldn't change it. Blood also refuses fields it doesn't know (`Package has no field 'mode'`), so adding one to `package.blood` would stop the project building with Anomaly's Blood. A project that wants proofs in CI writes `vial check --proof` there.

## Projects that pin a Blood version

A project can say `toolchain: "0.0.26"`. Blood then downloads that release from `anomalyco/blood` and hands the command over. Left alone, that would turn `vial check` into Anomaly's compiler without a word.

So in `vial` and `blood vial`, Vial never hands over:

| Pin | Most commands | Help, `--version` and `lsp` |
|---|---|---|
| Newer than the Blood that Vial is built on | Refused, exit code 2 | Run, and print the line below |
| The same version, or older | Run, and print the line below | Same |

Blood's parser decides which column a command is in, so `vial run app -- --help` is work, not a request for help. `toolchain` ignores the pin.

```text
blood: package.blood pins Blood 0.0.25; running Vial, built on Blood 0.0.25 plus unreleased changes
```

The line goes to stderr, so help, `lsp` and `--json` output stay clean. It's skipped only when the match is exact, which it isn't today even for a 0.0.25 pin. `main` still calls itself 0.0.25, but it's 1,665 commits past that release: 1,647 of Anomaly's and 18 of ours. A constant in `pins.blood` says whether the Blood underneath is a release. CI asks Git, and fails if the constant is wrong: it's a release only when the tag `v0.0.25` is in our history and none of Anomaly's commits we've merged came after it.

Plain `blood` hands over exactly as Blood does. The one pin it doesn't hand over is its own version, 0.0.25, and there it prints the same line.

`BLOOD_TOOLCHAIN=X.Y.Z` counts as a pin. `BLOOD_TOOLCHAIN=local` asks for the program you started, so it prints nothing.

### Commands that start other commands

Blood sets `BLOOD_TOOLCHAIN_ACTIVE=1` after handing over, and any `blood` started from there skips its pin check. That needs two rules:

- **`vial` and `blood vial` ignore it when they start.** Otherwise a `vial` inside a `blood test` would skip the table above.
- **They set it for whatever they start.** A `blood` inside `vial test` then can't hand over to Anomaly's compiler. It also skips the pin of any other project the test visits. I think that's right: the test should use one compiler throughout.

This stops a handover. It doesn't pick which `blood` is on `PATH`.

### Updates and installing

- **`update` is refused in all three modes** until Vial has releases. It would fetch Anomaly's newest Blood and make that the default.
- **`toolchain install` and `toolchain default` are refused in `vial` and `blood vial`**, for the same reason. In `blood` they manage Anomaly's releases, as they do today.
- **Vial never installs itself under `~/.blood`.** Blood's installer links `bin/blood` to `default/blood`, and an update moves `default`. A `vial` link through there would become plain Blood. Vial gets a folder of its own, designed with its first release.

## Packages

Anomaly's repository and ours hold the same packages under `pkg/`. A fix we make to one only reaches people who get it from ours, so the command decides where a new project's packages come from:

| Command | Repository | Version |
|---|---|---|
| `blood pkg` | `anomalyco/blood` | The tag of the Blood that Vial is built on, such as `v0.0.25` |
| `vial pkg`, `blood vial pkg` | `vial-lang/vial` | The packages this compiler was built beside |

Packages have to match their compiler. Vial has Anomaly's commits from after their last release, and refuses code in the 0.0.25 copy of `http` that Blood 0.0.25 accepts.

Vial has no releases yet, so a commit names our packages. `tools/stage-bootstrap-ws.sh` writes it into the compiler: the last one that changed `pkg/`, so two compilers with the same packages agree. A compiler built without that script doesn't know it. `vial pkg add` then refuses, but projects that already have a lock still build.

From the first release on it's the tag `vial-v` and Vial's version. It needs the prefix because our repository also has Anomaly's tags, up to `v0.0.25`. The release has to push that tag on the commit whose `VIAL_VERSION` it is, or `vial pkg add` fails.

**The commit has to be on our `main`.** GitHub serves the commits of forks and pull requests under our URL too, so a lock could name `vial-lang/vial` and bring anybody's code. Vial looks for the commit in our branch before it fetches it, and refuses it otherwise, whether or not it knows its own. So you can't add packages with a compiler whose `pkg/` changes haven't landed.

**A project keeps the source it has,** and with ours also the commit. `package.lock` records both, and `check`, `build`, `test`, `pkg add`, `pkg remove` and `pkg lock` go by that. So `vial build` and `blood build` still make the same program, and people with different Vials can share a lock. If the lock's packages are older than your Vial's, commands say so in one line and carry on.

`pkg update` without a name moves every package to the ones of the command you typed, and says when they now come from another repository. A lock with packages from both repositories is refused, because they're made for different versions of each other.

Anomaly's own Blood refuses a lock with our packages in it. `blood pkg update` moves the project back.

`BLOOD_PKG_OFFICIAL_REPO` names a mirror for both. It needs Anomaly's tags, or our `main` and tags.

## What you see

| Command | Prints |
|---|---|
| `blood --version`, `blood vial --version` | `blood 0.0.25 (#1a2b3c4d, store vintage #e480e909) vial dev` |
| `vial --version` | `vial dev (blood 0.0.25, #1a2b3c4d, store vintage #e480e909)` |

Vial goes last because scripts read the start: Anomaly's CI looks for `blood X.Y.Z`, and `bench/tui-stack/run.sh` takes the compiler's hash from right after the bracket. The ending tells us a bug report came from Vial. `--json` gains one field, `vial`. `dev` becomes a number at Vial's first release.

`blood vial check --help` prints Blood's help. `vial check --help` says `vial` and lists Vial's flags too. The title of `vial --help` has the same version as `vial --version`.

In `blood` mode a Vial flag gives Blood's own error and exit code, plus one line:

```text
unknown flag '--proof'
`--proof` is a Vial feature: run `vial check --proof` or `blood vial check --proof`
```

`vial` also prints refusals its own way. It starts with what's wrong and points at the code, and the rule's name goes last:

```text
error: expected `u64`, found `str` [type_mismatch]
 --> src/main.blood:4:18
  |
4 |     let n: u64 = "seven"
  |                  ^^^^^^^

1 definition refused
```

`blood` and `blood vial` print the same refusal as Blood does, starting with `[check] rejected type_mismatch:`, because tools and about 200 of Anomaly's own test lines read that. `--json` is the same in all three. In a color terminal all three draw the same frames, with `vial`'s own words in them. `vial` leaves out the names of the compiler's ownership rules, and never puts an em dash in a refusal. It writes a colon, or a semicolon if the sentence already has a colon.

Where Blood's messages say "Blood" for the language or the compiler, `vial` says "Vial": ``Vial has no macros: write `assert a == b` ``. That goes for `vial test` and one-line errors too. Code, names you typed, paths and versions such as "Blood 0.0.26" stay as they are. So does what a test or clang printed. The help, the guides and the `AGENTS.md` that `vial new` writes say Vial as well. The `packages` and `upgrading` guides say Blood, because they're about Anomaly's releases and the tags of its packages.

The Vial flag line, the version text, the pin line and the `update` refusal are all that `blood` itself says differently, apart from the reworded messages in the [release notes](#for-the-release-notes). Hints inside other messages keep saying `blood check`, even in `vial`. They're on 101 lines in 40 of Anomaly's files, and the commands they name work.

## Which names are interchangeable

A Blood project has nothing to rename, and builds with Vial as it is.

| Name | Vial spelling |
|---|---|
| Commands, `blood check` | `vial check` |
| Settings, `BLOOD_JOBS` | `VIAL_JOBS`, in a [later phase](#later-phase-settings-and-source-files) |
| Source files, `foo.blood` | `foo.vial`, in a [later phase](#later-phase-settings-and-source-files) |
| `package.blood`, `workspace.blood`, `package.lock` | None |
| `.blood/`, `~/.cache/blood` | None: shared |
| `blood.` and `std.` in code | None |

**Project files** keep one name. (There's no `blood.toml`: Blood's project files are `package.blood` and `workspace.blood`.) Those names are written out on 185 lines in 50 files, 34 of them in the compiler. Each would be a conflict waiting for the next merge from Anomaly, and a renamed project would stop building with Blood.

**Caches** are shared, so switching commands rebuilds nothing. Saved tests, builds, lint results and the prebuilt `std` already record the exact compiler that made them, so Anomaly's Blood and Vial shouldn't mix theirs up. I haven't traced every key. Once the ownership fixes are on `main`, we check a program that only released Blood accepts, first with that release and then with ours on the same cache. Ours has to refuse it.

**Code** has one spelling. `blood.` names the compiler's own modules, and ordinary programs rarely use it. Reserving `vial` would break a Blood project that has a package called `vial`, which is allowed today. Vial's compiler code is under `compiler/vial/`. This part of it is in the namespaces it extends, `blood.drive` and `blood.drive_core`.

## In the code

The mode, Vial's flags and the version text are in `compiler/vial/names.blood`. Beside it are the pin rule in `pins.blood`, the two package sources in `packages.blood`, and the layout of `vial`'s refusals in `refusals.blood`. That layout is built from the same data as Blood's terminal view, so a refusal Anomaly adds needs nothing from us.

**`command_line()`** reads the raw command line and returns the mode and the arguments with the extra `vial` removed. Four files read the arguments, and a test fails if any file in the driver goes around it. One that did would take `vial` for the verb: in `blood vial lsp`, the cache warning would no longer see `lsp` and would stop keeping quiet. (`rewrite.blood` also reads the raw bytes, but only to check that they're valid text, so an extra word does no harm.)

**`vial_parse_args()`** wraps Blood's `parse_args`. It takes out Vial's flags, lets Blood's parser handle the rest, then adds what the flags asked for to the request. In `blood` mode it takes nothing out, so Blood's parser refuses the flag itself.

- It stops at `--` and leaves a script's own arguments alone, so `blood vial run app -- --proof` passes `--proof` to the app.
- A Vial flag's value is always written with `=`, as in `--proof=90`. Taking one out never means guessing about the next word.

A new flag is one row in `VIAL_FLAGS` and one case in `apply_vial_flag`, which adds it to the request. A row with no case is refused, never ignored. The table is empty until `--proof` moves in. Vial's flags stay out of the verb table in `cli_parse.blood`, because Anomaly changed that file 33 times in the month to December 28.

| Anomaly's file | Edit |
|---|---|
| `compiler/drive/cli.blood` | `main` asks for the mode, the refusals and the pin. The driver's one `parse_args` call goes through Vial's |
| `compiler/drive/cache/prune.blood`, `compiler/drive/terminal.blood`, `compiler/drive/scalpel_cli.blood` | Take the arguments from `names.blood` |
| `compiler/drive/cli_parse.blood` | Help text takes the program's name as a value, and an unknown flag can name the Vial command that has it |
| `compiler/diag/render/human.blood`, `human_views.blood` | Help and version screens take the program's name as a value |
| `compiler/drive/packages/`, `compiler/drive_core/workspace/` | Resolving official packages takes the source as a value, and a lock may name either |

Everything below the command line gets ordinary options, such as "report proofs, fail under 90%", and never the mode. A test fails if any file besides `cli.blood` and those in `compiler/vial/` mentions it, so an `if vial` can't creep in further down.

### What each mode costs

| | Code | Tests |
|---|---|---|
| `blood` | The default. Refusing `update` and printing the pin line | The existing suite, plus those two |
| `blood vial` | Dropping one word. Taking out Vial's flags | One accept and one refuse test per flag |
| `vial` | Its own help, version and refusal text | One test per piece of text, and one for each common refusal |

## CI

The full suite runs once, in `blood` mode. Code below the command line can't see the mode, so running it again would test the same thing twice. We add:

1. **Parser tests.** For every verb, the same arguments give the same request in all three modes. Each Vial flag works in two and is refused in `blood`.
2. **Tests of the rules above.** How the mode is chosen, every row of the pin table, `BLOOD_TOOLCHAIN_ACTIVE` in both directions, and `update`.
3. **A quick run of each spelling,** through a real `vial` link: `vial-ci names` runs `--version`, a type-check, `update`, and projects that pin a newer Blood and our own.
4. **A comparison with Anomaly's release** on a few small programs whose behavior won't change: one that prints, one that reads its arguments, one that fails with an exit code. We compare what they print and how they exit, and never the compiler's own messages, since `main` is already far past the release.

The last two fit in the `commits` job, which already downloads both compilers. My target is under a minute for the pair. I haven't measured it.

Anomaly's tests are the main guard on `blood` mode. A pull request that changes what one of them expects is changing Blood's behavior, and has to say why. #30 edits one today, because `--proof` shows up in `blood check --help`. With the flag in `names.blood`, that edit goes away.

## Order of work

1. The three modes, Vial's flag parser, the pin rule, the refusals, the help and version text, and the quick run in CI. These ship together: a `vial` command without the pin rule could hand over to Anomaly's compiler.
2. `--proof`, moved into Vial's flags. It needs #30 first.
3. The comparison with Anomaly's release in CI.

## Later phase: settings and source files

Not part of the first version. The design is kept here so nothing above gets in its way. Both work the same in every mode, so the command you type never changes which files or settings are found.

### `VIAL_*` settings

The first thing `main` does is move each `VIAL_X` to `BLOOD_X`: it sets one and unsets the other. Everything after that uses `BLOOD_X` as it does now, so the 95 files that name one stay as they are.

- **Unsetting matters.** Say `VIAL_JOBS=2` stayed set, and a test started another `vial` with `BLOOD_JOBS=1`. That one would see two different values and refuse to run.
- Only names the compiler knows are moved: the table in `compiler/drive/env_knobs.blood`, which needs a small edit so `names.blood` can ask it. Someone's own `VIAL_TOKEN` is left alone.
- An empty value counts as set, because Blood gives some empty settings a meaning.
- When both are set and differ, the command stops with exit code 2: `BLOOD_JOBS is 1 and VIAL_JOBS is 2. Unset one.`
- **There's no `VIAL_RT_*`.** Finished programs read `BLOOD_RT_*` themselves. A move in the compiler would reach programs started by `vial run` or `vial test`, but not the same program started by hand, and a setting that works only sometimes is worse than none.

### `.vial` source files

Anomaly's branch already accepts a second ending, a blood drop character (U+1FA78). The list is in `compiler/host/source_ext.blood`, and having `foo` under both endings is refused. `.vial` becomes the third entry. Two messages in `compiler/drive_core/workspace/manifest.blood` assume there's only one extra ending.

- `package.vial` and `workspace.vial` are refused with "rename to `package.blood`", as the drop ending is today.
- Anomaly's Blood skips `.vial` files, so a package meant for both should use `.blood`.
- A Blood project that keeps unrelated `.vial` files beside its source would have them read as code. That's a small risk, but it's the one case where a Blood project could need a change.
