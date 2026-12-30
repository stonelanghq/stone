#!/bin/sh
# tools/vial/bench/install-rivals.sh DIR: puts the compilers the scoreboard compares with into DIR, the
# exact versions its published results name, and the programs other people published in those languages,
# pinned the same way. Prints the PATH to use. For Ubuntu 24.04 on x86-64. It needs rustup and these packages:
#   apt install libapr1-dev libboost-regex-dev libboost-thread-dev libgmp-dev libgomp1 libpcre2-dev libre2-dev nlohmann-json3-dev uthash-dev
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
# The same LLVM as a library, for Blood and Vial. LLVM's own archive doesn't have it.
fetch libllvm23.deb db429d708795d37738dfce574217e2d63714bc57c99380fc8ef30a86dc0f6d8b \
    "https://apt.llvm.org/noble/pool/main/l/llvm-toolchain-23/libllvm23_23.1.8~++20261215074230+8bd1f7f0e771-1~exp1~20261215074251.108_amd64.deb"
dpkg-deb -x "$dir/libllvm23.deb" "$dir/libllvm23"
rm "$dir/libllvm23.deb"
ln -sf libllvm23/usr/lib/x86_64-linux-gnu/libLLVM.so.23.1 "$dir/libLLVM.so"
rustup toolchain install 1.101.0 --profile minimal --no-self-update >&2

# clone FOLDER COMMIT URL
clone() {
    [ -d "$dir/$1" ] || git clone --quiet "$3" "$dir/$1"
    git -C "$dir/$1" checkout --quiet "$2"
}

# The Benchmarks Game's entries, and the hash table one of them uses.
fetch benchmarksgame.zip aabcf6726cdc14f0f45b99e5daba48584f94bbb48883fd3711a1d040474d1cb4 \
    https://benchmarksgame-team.pages.debian.net/benchmarksgame/download/benchmarksgame-sourcecode.zip
unzip -q -o "$dir/benchmarksgame.zip" -d "$dir/benchmarksgame"
clone klib 97a0fcb790b43b9e5da8994f4671021fec036f19 https://github.com/attractivechaos/klib

# LangArena, with the libraries its makefiles would fetch without a version.
clone LangArena 644f21748789036a9b8fd11322396fffa8b86d93 https://github.com/kostya/LangArena
for language in c cpp; do
    clone LangArena/$language/deps/base64 096abd8427f802643a700abd0c578b682d8c64b2 https://github.com/aklomp/base64
done
clone LangArena/c/deps/yyjson 2c91a2b5061a0572d5fe8c36e7072aa401e0c9da https://github.com/ibireme/yyjson
fetch LangArena/cpp/deps/lazycsv.hpp 36ab2d3b92c425f25181df6c2b5232869c3c34adb6a1a26c701d67ec41ddb797 \
    https://raw.githubusercontent.com/ashtum/lazycsv/refs/heads/master/include/lazycsv.hpp
mkdir -p "$dir/LangArena/cpp/deps/simdjson"
for file in "simdjson.h 32ace8e818e47a9202539fbd7768c93ca9228f84c64ce0e6e7983f831181de4a" \
    "simdjson.cpp cbc8e29213bcc634a137667cdb1b50cf51ce4708334a6db9aec5e69f92f007fe"; do
    fetch "LangArena/cpp/deps/simdjson/${file% *}" "${file#* }" \
        "https://github.com/simdjson/simdjson/releases/download/v5.5.0/${file% *}"
done

# The DNA the Benchmarks Game's programs read, written by one of them.
"$dir/llvm/bin/clang" -x c -O2 -w -o "$dir/fasta" "$dir/benchmarksgame/fasta/fasta.gcc-3.gcc" -lm
for n in 5000000 25000000; do "$dir/fasta" "$n" > "$dir/fasta-$n.txt"; done

echo "$dir/llvm/bin:$dir/zig:$dir/go/bin"
