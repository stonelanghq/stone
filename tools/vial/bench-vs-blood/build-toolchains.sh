#!/bin/sh
# build-toolchains.sh FOLDER [COMMIT] -- builds the two compilers a scoreboard compares:
#   FOLDER/vial   from COMMIT (default: HEAD)
#   FOLDER/blood  from the newest commit COMMIT shares with Anomaly's Blood
# Both are built the same way, by the `blood` on PATH, from committed files only. Each holds
# `blood`, its `std-store` and the commits it came from in `source.json`; one that already matches
# is kept.
set -eu

ANOMALY=https://github.com/anomalyco/blood.git

die() {
    printf 'build-toolchains.sh: %s\n' "$*" >&2
    exit 1
}

# build NAME COMMIT -- into a new folder that only gets its name once it's complete.
build() {
    source_json=$(printf '{"commit":"%s","anomaly_commit":"%s"}' "$2" "$base")
    if [ "$(cat "$folder/$1/source.json" 2>/dev/null)" = "$source_json" ]; then
        printf '%s: already built from %s\n' "$1" "$2"
        return
    fi
    [ ! -e "$folder/$1" ] || die "$folder/$1 is from another commit: remove it, or use another folder"
    mkdir "$work/$1" "$work/$1/src"
    git -C "$repo" archive "$2" | tar -x -C "$work/$1/src"
    sh "$work/$1/src/tools/stage-bootstrap-ws.sh" "$work/$1/compiler" "$work/$1/src"
    mkdir "$work/$1/out"
    (cd "$work/$1/compiler" && "$seed" --db "$work/$1/db" build --dev blood.drive.main -o "$work/$1/out/blood")
    (cd "$work/$1/compiler" && BLOOD_CACHE_DIR="$work/$1/cache" "$work/$1/out/blood" build --std-store "$work/$1/out/std-store")
    printf '%s\n' "$source_json" > "$work/$1/out/source.json"
    mv "$work/$1/out" "$folder/$1"
    printf '%s: built from %s\n' "$1" "$2"
}

[ $# -ge 1 ] && [ $# -le 2 ] || die "usage: build-toolchains.sh FOLDER [COMMIT]"
seed=$(command -v blood) || die "needs a blood on PATH to build with"
repo=$(cd "$(dirname "$0")/../../.." && pwd -P)
commit=$(git -C "$repo" rev-parse --verify --quiet "${2:-HEAD}^{commit}") || die "no such commit: $2"
git -C "$repo" fetch --quiet "$ANOMALY" dev
base=$(git -C "$repo" merge-base "$commit" FETCH_HEAD) || die "$commit shares no commit with Anomaly's Blood; a shallow clone needs 'git fetch --unshallow'"

mkdir -p "$1"
folder=$(cd "$1" && pwd -P)
work=$(mktemp -d "$folder/build.XXXXXX")
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

build blood "$base"
build vial "$commit"
