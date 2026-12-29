# Keeping up with Anomaly

Every hour, [`vial-sync`](../../.github/workflows/vial-sync.yml) moves Anomaly's new commits towards Vial's `main`:

1. It copies `dev` from anomalyco/blood to `refs/mirror/dev` here. That isn't a branch, because pushing a branch starts the workflows in it.
2. It merges the new commits into a branch from `main` and opens a pull request labelled `sync`. There's only ever one.
3. A machine without our token [measures its speed](#the-speed-gate).
4. When no benchmark got slower, the pull request joins the merge queue once `vial-ci ok` passes. The queue runs every test.

Syncs land as merge commits, so Anomaly's commits keep their IDs. Nothing is added to a pull request that can still land, because a push would start its checks and benchmarks over. The next sync starts as soon as it lands.

A red run means somebody has to act. It's one of the cases below, or an error in the run's log.

## Stops

The sync stops just before a commit that needs a person, so everything older still lands. An issue labelled `sync-stop` names the commit, the files and one of two reasons:

- **It conflicts with ours.** Keep what both sides meant. Find the Vial pull request behind our side of each conflict before you choose.
- **It changes files that need reading first:** `.github/workflows`, `.github/actions`, `.github/release` or `tools/vial`. They run with access to our repository, or decide what does.
  - For a new workflow, delete the file in the merge, so it never gets here. Later changes to it then conflict, and stop the sync again.
  - For a changed one, check that it's off: `gh workflow list --all`.
  - For `seed.json`, check that the version and the sums are the ones on [Anomaly's release page](https://github.com/anomalyco/blood/releases).

Then merge the commit by hand and push. If a sync is open, use its branch:

```sh
git fetch https://github.com/anomalyco/blood.git dev
gh pr checkout NUMBER
git merge COMMIT
```

Only when none is open, start a branch called `sync/...` from `main` and open the pull request with the label `sync`. Two open syncs are an error. The issue closes by itself.

`git merge` only sees lines that both sides changed. Anomaly may also have removed a function that ours still calls, so type-check with `blood check` before you push.

## The speed gate

Tests don't notice slow code. The first sync passed almost all of them with BLAKE3 at 2.1 times the instructions.

Benchmarks run Anomaly's code, so they run where our token isn't. GitHub's runners won't do: they can't count instructions. On a machine that can, from a checkout of the sync's head:

```sh
vial-bench --before origin/main --after HEAD --runs 3 --markdown-out speed.md; echo $?
```

Copy `speed.md` to a machine that's signed in as vialhq, and post it with that exit code:

```sh
vial-ci speed HEAD_COMMIT speed.md --exit-code CODE
```

`0` lets that exact commit merge. `1` keeps it out: find the commit to blame and [hold it back](#failed-checks), or fix it on the sync's branch. Any other code is no verdict. A sync that waits over three hours for one turns the run red.

## Failed checks

A comment on the pull request names the failed jobs and lists the commits it brings. Find the one to blame by testing merges of older ones:

```sh
git switch --detach origin/main && git merge COMMIT
```

Then do one of these:

- **Fix it on our side.** Push the fix to the sync's branch.
- **Hold it back.** Open an issue labelled `sync-hold` whose title ends with the commit's ID, such as `Slows down sorting: 1a2b3c4d5e6f`. The next run closes a pull request that already has the commit, even one in the queue, and the run after that opens one that ends just before it. Close the issue to let it in.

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

`vial-sync.yml` has a pin of its own, `SEED_VERSION` and `SEED_SHA256`, because that compiler builds the tool that holds our token. Move it in a pull request of its own when `vial-ci` needs a newer Blood.

`compiler/vial/pins.blood` says whether Vial is built on exactly a release. `vial-ci names` fails when that's wrong.

## Numbers

Each Monday the run adds a row to `upstream/pace.md` in vial-notes:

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

## Access

The workflow acts as the vialhq app, because GitHub's own token can't push changes to workflow files, and pull requests it opens start no checks. No key is stored. The app has a [workload federation](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/making-authenticated-api-requests-with-a-github-app-in-a-github-actions-workflow) policy for one `job_workflow_ref`, `vial-lang/vial/.github/workflows/vial-sync.yml@refs/heads/main`, in this repository's ID.
