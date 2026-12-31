# Keeping up with Anomaly

Every hour, [`vial-sync`](../../.github/workflows/vial-sync.yml) moves Anomaly's new commits towards Vial's `main`:

1. It copies `dev` from anomalyco/blood to `refs/mirror/dev` here. That isn't a branch, because pushing a branch starts the workflows in it.
2. It merges the new commits into a branch from `main` and opens a pull request labelled `sync`. There's only ever one.
3. A machine without our token [measures its speed](#the-speed-gate).
4. When no benchmark got slower and `vial-ci ok` has passed, the next run puts the pull request at the front of the merge queue. The queue runs every test and [looks for the benchmark itself](#the-speed-gate).

Syncs land as merge commits, so Anomaly's commits keep their IDs. Nothing is added to a pull request that can still land, because a push would start its checks and benchmarks over. The next sync starts as soon as it lands.

A red run means somebody has to act. It's one of the cases below, or an error in the run's log.

## Stops

The sync stops just before a commit that needs a person, so everything older still lands. An issue labelled `sync-stop` names the commit, the files and one of two reasons:

- **It conflicts with ours.** Keep what both sides meant. Find the Vial pull request behind our side of each conflict before you choose.
- **It changes files that need reading first:** `.github/workflows`, `.github/actions`, `.github/release` or `tools/vial`. They run with access to our repository, or decide what does.
  - For a new workflow, delete the file in the merge, so it never gets here. Later changes to it then conflict, and stop the sync again.
  - To keep a new one, make its `on:` just `workflow_dispatch:` in the merge, because GitHub runs a new file as soon as it's pushed. Add it to `THEIRS` in `vial-sync.yml`, which lists the workflows the hourly run turns off. Once `gh workflow list --all` shows it as disabled, a pull request can give it back its own `on:`.
  - For a changed one, check that it's off: `gh workflow list --all`.
  - For `seed.json`, check that the version and the sums are the ones on [Anomaly's release page](https://github.com/anomalyco/blood/releases).

Then merge the commit by hand and push. If a sync is open, use its branch:

```sh
git fetch https://github.com/anomalyco/blood.git dev
gh pr checkout NUMBER
git merge COMMIT
```

Only when none is open, start a branch called `sync/...` from `main`, and open the pull request as signpost with the label `sync`. The hourly run looks after a sync that it opened itself or that signpost did, and nobody else's: it pushes to the sync and puts it first in the queue, and anybody who may label could label their own. It would open another beside yours. Two open syncs are an error. The issue closes by itself.

`git merge` only sees lines that both sides changed. Anomaly may also have removed a function that ours still calls, so type-check with `blood check` before you push.

## The speed gate

Tests don't notice slow code. The first sync passed almost all of them with BLAKE3 at 2.1 times the instructions.

A sync can't land until stonelangbot has posted a benchmark of its last commit that found every row level. The hourly run doesn't queue it before that. If somebody else does, the queue's `speed` job fails `vial-ci ok`, which `main` requires. That goes for any pull request with commits from Anomaly's `dev` or our mirror of it, whatever its label. The mirror still has a commit after they rewrite it away. A commit it doesn't have yet counts too if GitHub made it, which is how Anomaly lands everything today. If they ever push one to `dev` straight from a machine, a pull request can bring it here without a benchmark until the next hourly run copies it. A comment that was edited doesn't count, so post a new one instead.

This posts one, from any machine that's signed in as stonelangbot and has a checkout:

```sh
git fetch origin
vial-ci gate origin/main --on "ssh bench"
```

`--on` names the machine that measures, as a command that takes a shell line as its last word. For a boat VM that's `boat ssh ID`; `boat exec` wraps what it prints in JSON. It compares the sync with `main` on 84 programs and fails a row that takes more than 3% more instructions. When every row is level, that exact commit may merge. A sync that waits over three hours turns the hourly run red.

The hourly run puts a level sync at the front of the queue, but only once its checks have passed, and only the exact commit it looked at. If they're still running, a later run does it. To not wait an hour, start one: `gh workflow run vial-sync.yml`. When GitHub refuses, the run is red.

You can also queue a sync by hand:

- **Straight into the queue,** and the run leaves it alone. If the queue drops it, the next run reports the failed job and adds Anomaly's new commits, unless [somebody is repairing it](#failed-checks). A sync that signpost opened by hand counts as under repair from the start. With new commits, the sync needs a new benchmark.
- **Not with auto-merge.** That puts it at the back of the queue, so the run turns it off again.

If a row is slower, find the commit to blame and [hold it back](#failed-checks), or fix it on the sync's branch.

**The machine that measures runs Anomaly's code,** so our token and the app's key can't be on it, or have to belong to another user there. `gate` starts it without the token. GitHub's runners won't do: they can't count instructions. It needs:

- `blood` and `clang-23` on `PATH`, about 12 GB of memory and 5 GB of disk. The checkout it makes, `vial-gate`, keeps one compiler for each commit it compared, so empty `vial-gate/target/toolchains` now and then.
- Cycles it can count: see [Run it](performance.md#run-it).

To post a benchmark you ran yourself, use `vial-ci speed HEAD_COMMIT speed.md --exit-code CODE`.

## Failed checks

A comment on the pull request names the failed jobs and lists the commits it brings. Find the one to blame by testing merges of older ones:

```sh
git switch --detach origin/main && git merge COMMIT
```

Then do one of these:

- **Fix it on our side.** Push the fix to the sync's branch as signpost. While the last commit there is signpost's, the hourly run reports a failed or slower sync but adds nothing to it. To keep the run out before the fix is ready, merge `main` into the branch and push that first.
- **Hold it back.** Open an issue labelled `sync-hold` whose title ends with the commit's ID, such as `Slows down sorting: 1a2b3c4d5e6f`. The next run closes a pull request that already has the commit, even one in the queue, and the run after that opens one that ends just before it. Close the issue to let it in.

A hold only works through the hourly run. Until the next one, a sync that already has the commit can still land, so take it out of the queue yourself if it's in there.

A hold has to name a commit on the first-parent line of Anomaly's `dev`. They squash every pull request, so that's all of them today.

## Rewritten history

If Anomaly ever rewrites `dev`, GitHub refuses the push to `refs/mirror/dev` and nothing else runs. Find out why they did it before anything else. If it's fine, move the mirror by hand:

```sh
git fetch https://github.com/anomalyco/blood.git dev
git push --force origin FETCH_HEAD:refs/mirror/dev
```

The next sync then brings the rewritten commits again under new IDs. Expect conflicts, and close any open sync first.

## Releases

Vial is built with the Blood release in [`seed.json`](../../.github/release/seed.json). Anomaly moves it to each new release on `dev`, two hours after 0.0.26 came out, and that commit [stops the sync](#stops) until somebody has read it. If a release still isn't ours after 12 hours, an issue labelled `blood-release` opens.

Sometimes `main` needs a feature that only our own compiler has. Then the seed is a [seed release](releases.md) of ours, and `seed.json` has `"repo": "stonelanghq/stone"`. Without a `repo`, it's Anomaly's. When Anomaly releases again:

- If their release has everything `main` uses, take their `seed.json`.
- If it doesn't, merge the sync with our `seed.json` kept, then make a new seed release from `main` and move the seed to that. The issue closes once the seed is built on their release.

`vial-sync.yml` has a pin of its own, `SEED_VERSION` and `SEED_SHA256`, because that compiler builds the tool that holds our token. Move it in the same pull request as `seed.json`, so that `vial-ci` is built with the same Blood everywhere.

`compiler/vial/pins.blood` says whether Vial is built on exactly a release. `vial-ci names` fails when that's wrong, but it only asks Anomaly for a pull request that brings their commits or edits the version or that file. If they tag a commit we already have, nothing notices until the next one of those.

## Numbers

Each Monday a run adds a row to `upstream/pace.md` in vial-notes. GitHub doesn't run schedules in a fork, so start it: `gh workflow run vial-sync.yml -f week=true`. Each such run adds a row, so once a week is enough.

| Column | What it counts |
| --- | --- |
| Anomaly commits, Vial commits | Commits that landed on each side that week. Merges don't count as Vial's. |
| Median lag, Longest lag | Time from an Anomaly commit landing on their `dev` to it landing on our `main` |
| Behind now | Age of the oldest commit of theirs that we don't have |
| Clean hours | Hours in which no run failed, of those that had one |

To see it now, with `gh` signed in:

```sh
git fetch origin && git fetch https://github.com/anomalyco/blood.git dev:refs/remotes/anomaly/dev
vial-ci pace origin/main anomaly/dev --now "$(date +%s)" --day today --header
```

## Commits we leave out

Each of these came with a sync, and a commit of ours takes it out again. Git counts it as merged, so later syncs don't bring it back. If Anomaly changes the same lines again, expect a conflict, and leave the old commit out there too. Take it off this list when a pull request brings it back without a slower benchmark.

| Commit | What it does | Why we leave it out |
| --- | --- | --- |
| `5ecad1c0b` | Groups functions into object files for release builds by how they call each other | Six benchmarks take more instructions, `sort_unstable_by_1000` 2.32 times as many. A version that keeps whole groups together loses most of the gain and still costs 2% on `nbody`, `map_insert` and `bsed_regex` |

## Access

The workflow acts as the stonelangbot app, because GitHub's own token can't push changes to workflow files, and pull requests it opens start no checks. The app has a [workload federation](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/making-authenticated-api-requests-with-a-github-app-in-a-github-actions-workflow) policy for one `job_workflow_ref`, `stonelanghq/vial/.github/workflows/vial-sync.yml@refs/heads/main`, in this repository's ID. Only the job that syncs can use it, not the one that builds `vial-ci`.

So GitHub's secrets hold no key. The app's private key is on the owner's Mac mini, and a token made with it can do everything the app can, including posting a benchmark. Whoever has that key can get a slow sync past the gate.
