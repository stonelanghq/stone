#!/bin/bash
# tools/stone/release/macos.sh OUT: builds the release file for macos-arm64 from this checkout, into the new folder OUT.
#
# The steps are those of the macOS job in Anomaly's compiler-release.yml: PGO, ThinLTO, an ad-hoc signature and their
# own checks. It needs about 18 GB of memory and Apple's command line tools. The file ends up in OUT/dist, and the
# rest of OUT is about 6 GB that can go.
set -euo pipefail

out=${1:?usage: macos.sh OUT}
cd "$(dirname "$0")/../../.."
root=$PWD
[ "$(uname -sm)" = 'Darwin arm64' ] || { echo "macos.sh: needs a Mac with Apple silicon" >&2; exit 2; }
[ -z "$(git status --porcelain)" ] || { echo "macos.sh: the checkout has changes" >&2; exit 2; }
mkdir "$out" "$out/stage" "$out/dist" "$out/profraw" "$out/prev-sigs" "$out/tmp"
out=$(cd "$out" && pwd)
# Anomaly's notes compare with their last release. Ours don't.
: > "$out/prev-sigs/none"

unset BLOOD_DB BLOOD_CACHE_DIR BLOOD_LTO BLOOD_NO_LTO BLOOD_PGO_GENERATE BLOOD_PGO_USE BLOOD_LIBLLVM LLVM_PROFILE_FILE
export BLOOD_STD_STORE=0 BLOOD_JOBS=4 BLOOD_THREADS=4 COPYFILE_DISABLE=1 TMPDIR="$out/tmp"

# macOS 27 writes the new signature over the linker's longer one and keeps the end of that. `release-check` wants
# zeros there, so the old one goes first.
sign() {
    codesign --remove-signature "$1"
    codesign --force --sign - --timestamp=none "$1"
    codesign --verify --strict "$1"
}

BLOOD_SEED_DIR="$out/seed" .github/release/seed.sh macos-arm64
seed=$out/seed/blood stage=$out/stage ws=$out/source
sh tools/stage-bootstrap-ws.sh "$ws"

echo "== an instrumented compiler, which checks its own source"
(cd "$ws" && BLOOD_LTO=thin BLOOD_PGO_GENERATE="$out/profraw" "$seed" --db "$out/db" build blood.drive.main -o "$out/instrumented")
codesign --force --sign - --timestamp=none "$out/instrumented"
(cd "$ws" && BLOOD_JOBS=2 BLOOD_THREADS=2 BLOOD_CALLS=off BLOOD_CACHE_DIR="$out/train" \
    LLVM_PROFILE_FILE="$out/profraw/blood-%p-%m.profraw" "$out/instrumented" check .)
xcrun llvm-profdata merge -o "$out/blood.profdata" "$out"/profraw/*.profraw
[ -s "$out/blood.profdata" ]

echo "== the compiler"
(cd "$ws" && BLOOD_LTO=thin BLOOD_PGO_USE="$out/blood.profdata" "$seed" --db "$out/db" build blood.drive.main -o "$stage/blood")
symbols=$(nm "$stage/blood")
[[ $symbols != *__llvm_profile_* ]] || { echo "macos.sh: the compiler still has the training code" >&2; exit 1; }
strip -x "$stage/blood"
sign "$stage/blood"
version=$("$stage/blood" --json --version | jq -er .version)
(cd "$ws" && "$stage/blood" build --std-store "$stage/std-store")

echo "== blood-dev"
mkdir -p "$out/bdev/pkg" "$out/bdev/apps"
cp -R std "$out/bdev/std"
cp -R pkg/binfmt pkg/tar "$out/bdev/pkg/"
cp -R apps/bdev "$out/bdev/apps/bdev"
printf 'Workspace { members: ["std", "pkg/binfmt", "pkg/tar", "apps/bdev"] }\n' > "$out/bdev/workspace.blood"
(cd "$out/bdev" && BLOOD_CACHE_DIR="$out/bdev-cache" "$stage/blood" build bdev.main -o "$stage/blood-dev")
chmod 0755 "$stage/blood-dev"
strip -x "$stage/blood-dev"
sign "$stage/blood-dev"

echo "== the file"
cp LICENSE UNICODE-LICENSE.txt THIRD-PARTY-NOTICES.md "$stage/"
chmod 0644 "$stage/THIRD-PARTY-NOTICES.md"
sh tools/stage-compiler-share.sh --stage --root "$root" --version "$version" --bdev "$stage/blood-dev" \
    --share-out "$stage/share" --readme-out "$stage/README.md" --prev-dir "$out/prev-sigs"
file=$out/dist/blood-$version-macos-arm64.tar.gz
tar --format=pax --owner=0 --group=0 --numeric-owner --no-xattrs -czf "$file" \
    -C "$stage" blood blood-dev std-store share LICENSE README.md THIRD-PARTY-NOTICES.md UNICODE-LICENSE.txt
"$stage/blood-dev" release-check --strict --name blood --target macos-arm64 "$file"

echo "== what's in it builds the compiler again, and a program"
mkdir "$out/unpacked" "$out/built"
tar -xzf "$file" -C "$out/unpacked"
(cd "$ws" && "$out/unpacked/blood" build --db "$out/again-db" blood.drive.main -o "$out/built/blood")
"$out/built/blood" --version
(cd "$ws" && "$out/built/blood" build --std-store "$out/built/std-store")
(
    unset BLOOD_STD_STORE
    cd "$out"
    built/blood new hello
    cd hello
    ../built/blood test
    ../built/blood build hello.main -o hello
    [ "$(./hello)" = 'hello from hello' ]
)
# `stone-ci release-publish` only takes the file if this is the commit that the draft was built from.
git rev-parse HEAD > "$out/dist/commit"
shasum -a 256 "$file"
