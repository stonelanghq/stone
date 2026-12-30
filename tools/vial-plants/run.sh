#!/bin/sh
# Plants the bugs in plants.patch one at a time and says whether a test notices each.
# usage: tools/vial-plants/run.sh [TEXT]   only the plants whose name has TEXT in it
set -eu

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
only=${1:-}
work=$(mktemp -d)
tree=$work/tree
# A tree of its own, so that a plant never ends up in anyone's checkout.
git -C "$here" worktree add --quiet --detach "$tree" HEAD
trap 'git -C "$here" worktree remove --force "$tree"; rm -rf "$work"' EXIT

awk -v dir="$work" '
    /^plant: / { n++; print substr($0, 8) > (dir "/" n ".name"); next }
    { print > (dir "/" n ".patch") }
' "$here/plants.patch"

# The rest of Vial's tests build whole programs or the whole backend, which takes far longer, and no plant needs them.
tests=$(cd "$tree" && ls compiler/vial/check/*_tests.blood compiler/vial/find/*_tests.blood compiler/vial/report_tests.blood | grep -v sites_needs)
run_tests() { (cd "$tree" && blood --db "$work/db" test $tests 2>&1 | grep 'picked=' | tail -1); }

# With no plant they have to pass, or a failure would say nothing. This first run is the one that needs 6 GB of memory.
clean=$(run_tests) || clean=
case $clean in
    *failed=0*refused=0*) ;;
    *) echo "the tests don't pass as they are: ${clean:-they never finished}"; exit 1 ;;
esac

missed=0
n=0
while n=$((n + 1)); [ -f "$work/$n.name" ]; do
    name=$(cat "$work/$n.name")
    case $name in *"$only"*) ;; *) continue ;; esac
    git -C "$tree" apply --recount "$work/$n.patch"
    result=$(run_tests) || result=
    git -C "$tree" apply --recount -R "$work/$n.patch"
    case $result in
        *refused=0*failed=[1-9]* | *failed=[1-9]*refused=0*) echo "noticed  $name" ;;
        *failed=0*refused=0*) echo "MISSED   $name"; missed=$((missed + 1)) ;;
        *) echo "BROKEN   $name: $result"; missed=$((missed + 1)) ;;
    esac
done
[ "$missed" -eq 0 ]
