#!/bin/sh
# tools/stone/release/linux.sh TARGET OUT: builds the release file for linux-x86_64 or linux-arm64 from this checkout.
#
# The recipe is Anomaly's: tools/build-linux-compiler-release.sh in the container that their compiler-release.yml pins,
# linked against glibc 2.28 and, for x86-64, trained with PGO. Only the number of jobs differs, for a 16 GB machine.
# The file and its SHA256SUMS.txt end up in OUT/dist. Needs Docker on x86-64, and qemu-user-static for linux-arm64.
set -eu

builder=ubuntu:24.04@sha256:168a88cc61bdd95c8f871e3903d4e0a525e340c2b28a70dadd6d1503ecc7c391

target=${1:?usage: linux.sh TARGET OUT}
out=${2:?usage: linux.sh TARGET OUT}
case $target in
    linux-x86_64) arch=x86_64 pgo=1 ;;
    linux-arm64) arch=aarch64 pgo=0 ;;
    *) echo "linux.sh: there's no recipe for $target" >&2; exit 2 ;;
esac
cd "$(dirname "$0")/../../.."
mkdir -p "$out/logs" "$out/tmp" "$out/prev-sigs"
out=$(cd "$out" && pwd)
# Anomaly's notes compare with their last release. Ours don't.
: > "$out/prev-sigs/none"

tools/prepare-almalinux8-sysroot.sh --arch "$arch" "$out/sysroot"
BLOOD_SEED_DIR="$out/seed" .github/release/seed.sh linux-x86_64

docker run --rm --platform linux/amd64 -v "$PWD:/workspace:ro" -v "$out:/scratch" \
    -e OWNER="$(id -u):$(id -g)" -e TARGET="$target" -e PGO="$pgo" "$builder" sh -eu -c '
    trap "chown -R $OWNER /scratch" EXIT
    export DEBIAN_FRONTEND=noninteractive TMPDIR=/scratch/tmp
    apt-get update -qq
    apt-get install -yqq --no-install-recommends git clang lld llvm libclang-rt-dev binutils libc6-dev file gzip tar \
        coreutils ca-certificates qemu-user libc6-arm64-cross > /scratch/logs/apt.log 2>&1
    # The checkout belongs to another user, and the compiler records which commit its packages are at.
    git config --global --add safe.directory /workspace
    export BLOOD_JOBS=4 BLOOD_RELEASE_LTO=thin BLOOD_RELEASE_PGO=$PGO BLOOD_PREV_SIGS_DIR=/scratch/prev-sigs
    compiler=/scratch/seed/blood
    if [ "$TARGET" = linux-arm64 ]; then
        # Cross-building starts from this commit'"'"'s own compiler.
        sh /workspace/tools/stage-bootstrap-ws.sh /scratch/host-ws /workspace
        (cd /scratch/host-ws && BLOOD_STD_STORE=0 BLOOD_OBJ_CACHE=0 BLOOD_CC=clang \
            "$compiler" --db /scratch/host-db build blood.drive.main -o /scratch/host-blood)
        chmod -R u+rwX /scratch/host-ws /scratch/host-db
        rm -rf /scratch/host-ws /scratch/host-db
        compiler=/scratch/host-blood
        export BLOOD_HOST_BLOOD=$compiler
    fi
    sh /workspace/tools/build-linux-compiler-release.sh --target "$TARGET" "$compiler" /scratch/sysroot /scratch/dist
'
