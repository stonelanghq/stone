#!/bin/sh
# tools/stone/rename-branch.sh [MAIN]: brings the checked-out branch past the rename of Vial to Stone,
# as one merge of MAIN (default origin/main). For a branch stacked on another, move that one first and
# pass it as MAIN.
#
# A plain `git merge` would conflict on every line the branch changed that also says vial. This one runs
# MAIN's tools/stone/rename.sh on the branch and on where it left MAIN, and merges as if both had been
# renamed all along. What conflicts is a real conflict. Needs Git 2.40 or later.
set -eu
LC_ALL=C
export LC_ALL

main=${1:-origin/main}
die() { printf 'rename-branch.sh: %s\n' "$1" >&2; exit 2; }

cd "$(git rev-parse --show-toplevel)"
git merge-tree -h 2>&1 | grep -q 'merge-base' || die "needs Git 2.40 or later"
git diff --quiet && git diff --cached --quiet || die "commit or stash your changes first"
[ ! -e "$(git rev-parse --git-path MERGE_HEAD)" ] || die "finish the merge in progress first"
branch=$(git symbolic-ref --short -q HEAD) || die "check out the branch first"
theirs=$(git rev-parse --verify -q "$main^{commit}") || die "no such commit: $main"
git cat-file -e "$theirs:tools/stone/rename.sh" 2>/dev/null || die "$main is from before the rename"

base=$(git merge-base HEAD "$theirs") || die "$branch and $main have no commit in common"
if git cat-file -e "$base:tools/stone/rename.sh" 2>/dev/null; then
    echo "$branch is past the rename already; merging $main the usual way"
    exec git merge --no-edit "$main"
fi

tmp=$(mktemp -d)
trap 'git worktree remove --force "$tmp/w" >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT
git show "$theirs:tools/stone/rename.sh" > "$tmp/rename.sh"

# The tree of COMMIT after rename.sh, as a commit whose parent is COMMIT.
renamed() {
    git worktree add -q --detach "$tmp/w" "$1"
    (cd "$tmp/w" && sh "$tmp/rename.sh" >/dev/null)
    tree=$(git -C "$tmp/w" write-tree)
    git worktree remove --force "$tmp/w"
    git commit-tree "$tree" -p "$1" -m "renamed"
}
renamed_base=$(renamed "$base")
renamed_ours=$(renamed HEAD)

message="Merge $main into $branch, past the rename to Stone

Made by tools/stone/rename-branch.sh."
set +e
out=$(git -c core.quotePath=false merge-tree --write-tree --merge-base="$renamed_base" "$renamed_ours" "$theirs")
code=$?
set -e
[ "$code" -le 1 ] || die "git merge-tree failed: $out"
tree=$(printf '%s\n' "$out" | head -n 1)
if [ "$code" -eq 0 ]; then
    git merge --ff-only -q "$(git commit-tree "$tree" -p HEAD -p "$theirs" -m "$message")"
    echo "$branch is past the rename: $(git rev-parse --short HEAD)"
    exit 0
fi

# Conflicts: leave them as `git merge` would, for `git commit` to finish.
git read-tree --reset -u "$tree"
stages=$(printf '%s\n' "$out" | sed -n '2,/^$/p' | sed '/^$/d')
printf '%s\n' "$stages" | cut -f 2- | sort -u | while IFS= read -r path; do
    git rm --cached -q --ignore-unmatch -- "$path"
done
printf '%s\n' "$stages" | git update-index --index-info
git update-ref MERGE_HEAD "$theirs"
printf '%s\n' "$message" > "$(git rev-parse --git-path MERGE_MSG)"
echo "Conflicts to resolve, then git commit:" >&2
printf '%s\n' "$stages" | cut -f 2- | sort -u | sed 's/^/  /' >&2
exit 1
