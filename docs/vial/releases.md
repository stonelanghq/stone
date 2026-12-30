# Releases

## Seed releases

Vial is built with a released Blood, its seed. As long as that's Anomaly's, `main` can't use a feature that only our compiler has. A seed release is `main`'s own compiler, and Vial's seed can use it instead. It's no version of Vial, and it's marked as a pre-release.

Make one when `main` needs a feature that Anomaly's newest release lacks, about once a week at most.

**The tag** is `seed-v0.0.28-1`: the Blood version that `main` calls itself, then a number that counts up. Tags that start with `vial-v` are for versions of Vial, because `vial pkg add` reads them.

**Start it** with what the release adds. It builds the commit that `main` is at:

```sh
gh workflow run vial-release.yml -f adds='`simd_madd` for bytes'
```

[`vial-release`](../../.github/workflows/vial-release.yml) then:

1. Checks that this commit passed the merge queue, picks the tag and writes the notes.
2. Builds the Linux files with Anomaly's own release script, in the container they pin. See [`linux.sh`](../../tools/vial/release/linux.sh).
3. Runs a smoke test on a machine of each kind: the file starts on old systems and builds the compiler again. See [`verify.sh`](../../tools/vial/release/verify.sh).
4. Checks that the tag is still free, attests both files and puts them in a draft, which only people who can write to this repository see.

No job has a secret. The only one that can write to the repository runs nothing that was built, and it checks each file against the digest from the job that built it.

**Publish it** from a Mac with 24 GB of memory or more, signed in to `gh` as signpost. GitHub's free Mac runner has too little memory, so the macOS file is built there, from the draft's commit:

```sh
git switch --detach "$(gh release view seed-v0.0.28-1 --json targetCommitish --jq .targetCommitish)"
tools/vial/release/macos.sh /tmp/seed-release
vial-ci release-publish seed-v0.0.28-1 --macos /tmp/seed-release/dist
```

`release-publish` checks GitHub's attestation of the Linux files, adds the macOS file to `SHA256SUMS.txt` and makes the release public. It refuses a tag that names another commit, and looks again afterwards. Then it prints the new [`seed.json`](../../.github/release/seed.json), which goes into a pull request of its own. `/tmp/seed-release` is about 6 GB and can go then. If you don't want the draft, `gh release delete` removes it.
