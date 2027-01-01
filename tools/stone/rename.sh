#!/bin/sh
# tools/stone/rename.sh: renames Vial to Stone in the checkout it runs in, by the same rules every
# time, and stages the result. It made the rename's first commit on main; rename-branch.sh runs it
# again on the branches that were open then. Blood's names stay, and so do `trivial` and the like.
#
# Rules, in order, for text in tracked files and for paths:
#   vial-lang/vial-notes, vial-lang/vial-staging, vial-lang/vial, vial-lang, vialhq
#                                -> stonelanghq/stone-notes, ..., stonelanghq, stonelangbot
#   vial (not after tri or jo)   -> stone
#   VIAL (not after TRI)         -> STONE
#   Vial                         -> Stone
# The logo files keep their names (vial-logo*, vial-mark*), because they still draw the old name,
# and binary files keep their contents.
set -eu
LC_ALL=C
export LC_ALL

root=$(git rev-parse --show-toplevel)
cd "$root"
if [ -e tools/stone/rename.sh ]; then
    echo "rename.sh: this checkout is renamed already" >&2
    exit 2
fi

# shellcheck disable=SC2016
rules='
s{vial-lang/vial-notes}{stonelanghq/stone-notes}g;
s{vial-lang/vial-staging}{stonelanghq/stone-staging}g;
s{vial-lang/vial}{stonelanghq/stone}g;
s{vial-lang}{stonelanghq}g;
s{vialhq}{stonelangbot}g;
s{(?<![Tt][Rr][Ii])(?<![Jj][Oo])vial(?!-(?:logo|mark))}{stone}g;
s{(?<!TRI)VIAL}{STONE}g;
s{Vial}{Stone}g;
'
match='vial|VIAL|Vial'

# Logo art: the folder moves, the file and its contents stay.
is_art() {
    case $1 in
        docs/vial/brand/*/*) return 1 ;;
        docs/vial/brand/*) return 0 ;;
    esac
    return 1
}

# Text first, at the old paths. `git grep -I` skips binary files.
git -c core.quotePath=false grep -I -l -E "$match" -- . | while IFS= read -r f; do
    if is_art "$f"; then continue; fi
    perl -i -pe "$rules" -- "$f"
done

# Then paths.
git -c core.quotePath=false ls-files | grep -E "$match" | while IFS= read -r f; do
    if is_art "$f"; then
        to="docs/stone/brand/${f#docs/vial/brand/}"
    else
        to=$(printf '%s\n' "$f" | perl -pe "$rules")
    fi
    if [ "$to" != "$f" ]; then
        mkdir -p "$(dirname "$to")"
        git mv -- "$f" "$to"
    fi
done
git add -u
