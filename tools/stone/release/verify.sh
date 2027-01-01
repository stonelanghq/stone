#!/bin/sh
# tools/stone/release/verify.sh FILE DIR: a smoke test for a Linux release file, on a machine of its own kind, using
# the new folder DIR. It doesn't look at digests or attestations.
#
# The file has to start on the oldest systems that Anomaly supports, and to build the compiler in this checkout, which is
# what a seed is for. The compiler that comes out builds, tests and runs a new program.
set -eu

file=${1:?usage: verify.sh FILE DIR}
dir=${2:?usage: verify.sh FILE DIR}
cd "$(dirname "$0")/../../.."
root=$PWD
mkdir -p "$dir/release" "$dir/built"
dir=$(cd "$dir" && pwd)
file=$(cd "$(dirname "$file")" && pwd)/$(basename "$file")

# The images that compiler-release.yml pins.
case $(uname -m) in
    x86_64) images='
        debian:12@sha256:1d04200c2ece1d4d75a2a6f8e11ebce7d86a2ae28b34bb2c9cbb3ee9f4953e75
        ubuntu:22.04@sha256:b000e69a50ff940390233025e7a337fb8469b509e2334fa4d018ac30f3e18cdb
        almalinux:9@sha256:02df05719ef287ebd0df0a1eedb9172a00bd70703aed7b25660e426b8e0d6047
        almalinux:8@sha256:768bedc30fe0a536adb0a65d2eddb7caad364e514fbddd0ae9e026975f590342' ;;
    aarch64) images='
        debian:12@sha256:4184f9eb21de4caff3f5437c44cabdd00732da98610ea65135159cba2d9d31dc
        ubuntu:22.04@sha256:2926e8e6ef0b816e19849e33ccc728c72b921a428286e6595d52fa92c5716626
        almalinux:9@sha256:bdf7eb2a14ecc124e9266dce40c2dcbb6aab8da0e4ef5eaa0f99b580d63b2f38
        almalinux:8@sha256:34a85f19e05e28243249d45dd3842621741a43b110865ca80575c9b4e083cc29' ;;
    *) echo "verify.sh: there are no images for $(uname -m)" >&2; exit 2 ;;
esac
for image in $images; do
    echo "== starts on ${image%@*}"
    docker run --rm --network none -e TMPDIR=/tmp -v "$file:/dist/${file##*/}:ro" -v "$root:/workspace:ro" "$image" \
        sh /workspace/tools/smoke-linux-compiler-release.sh "/dist/${file##*/}"
done

echo "== builds the compiler"
command -v clang > /dev/null || { sudo apt-get update -qq; sudo apt-get install -yqq --no-install-recommends clang lld; }
tar -xzf "$file" -C "$dir/release"
sh tools/stage-bootstrap-ws.sh "$dir/source"
cd "$dir/source"
BLOOD_STD_STORE=0 "$dir/release/blood" build --db "$dir/db" blood.drive.main -o "$dir/built/blood"
"$dir/built/blood" --version
"$dir/built/blood" build --std-store "$dir/built/std-store"

echo "== and that compiler builds a program"
cd "$dir"
built/blood new hello
cd hello
../built/blood test
../built/blood build hello.main -o hello
[ "$(./hello)" = 'hello from hello' ]
