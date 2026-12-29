#!/bin/sh
# tools/vial/bench/install-rivals.sh DIR: puts the compilers the scoreboard compares with into DIR, the
# exact versions its published results name, and prints the PATH to use. For Linux on x86-64. Rust comes
# from rustup, which has to be there already.
set -eu

[ $# -eq 1 ] || { echo "usage: install-rivals.sh DIR" >&2; exit 2; }
mkdir -p "$1"
dir=$(cd "$1" && pwd)

# fetch FILE SHA256 URL
fetch() {
    [ -f "$dir/$1" ] || curl -fsSL --retry 3 -o "$dir/$1" "$3"
    echo "$2  $dir/$1" | sha256sum --check --quiet
}

fetch zig.tar.xz 3581863e3cbcfd0fce0efc682ce7e9e93da96668a977791d356a26d2a7e9b17a \
    https://ziglang.org/download/0.17.1/zig-x86_64-linux-0.17.1.tar.xz
fetch go.tar.gz 174b28eaedab04ef98bf14ee72d24122d14f66fcde618c76028b61d9f88fff91 \
    https://go.dev/dl/go1.27.5.linux-amd64.tar.gz
fetch llvm.tar.zst d14d3b1a4aa77813d489e79ea27c9dd8f9d560f6be416ece307dffaf8e3a4c0b \
    https://github.com/llvm/llvm-project/releases/download/llvmorg-23.1.8/LLVM-23.1.8-Linux-X64.tar.zst

mkdir -p "$dir/zig" "$dir/go" "$dir/llvm"
tar -xf "$dir/zig.tar.xz" -C "$dir/zig" --strip-components=1
tar -xf "$dir/go.tar.gz" -C "$dir/go" --strip-components=1
# The rest of LLVM is gigabytes nobody here runs.
tar --use-compress-program='unzstd --long=30' -xf "$dir/llvm.tar.zst" -C "$dir/llvm" --strip-components=1 --wildcards \
    '*/bin/clang' '*/bin/clang++' '*/bin/clang-23' '*/lib/clang/*'
rm "$dir/zig.tar.xz" "$dir/go.tar.gz" "$dir/llvm.tar.zst"
rustup toolchain install 1.101.0 --profile minimal --no-self-update >&2

echo "$dir/llvm/bin:$dir/zig:$dir/go/bin"
