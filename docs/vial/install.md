# Install Vial

Build Vial from source on Ubuntu or macOS and run your first program.

There's no release to download yet. Tagged releases are coming. Until then, building takes about 6 minutes on 8 cores, and the compiler build needs 12 GB of memory, so use a machine with 16 GB.

## Ubuntu 24.04, x86-64

The compiler builds for x86-64-v3 by default, which means an Intel Haswell or AMD Zen CPU or newer.

```sh
sudo apt-get update
sudo apt-get install -y --no-install-recommends git curl jq clang build-essential ca-certificates
platform=linux-x86_64
```

Then [build Vial](#build-vial).

## macOS 15 or later, Apple silicon

Install Apple's command line tools and wait for the installer to finish. macOS 15 already has `jq` and `curl`.

```sh
xcode-select --install
platform=macos-arm64
```

## Build Vial

Vial is written in Blood, so you build it with Blood 0.0.25. `seed.sh` downloads that compiler from [Anomaly's release](https://github.com/anomalyco/blood/releases/tag/v0.0.25) and checks it against the SHA-256 in [`seed.json`](../../.github/release/seed.json). It prints `SHA-256 OK` when they match.

```sh
git clone --depth 1 https://github.com/vial-lang/vial.git
cd vial
export BLOOD_SEED_DIR="$(mktemp -d)"
bash .github/release/seed.sh "$platform"
```

This builds the compiler and its standard library into `~/.local/vial`. The compiler line is the long one.

```sh
install_dir="$HOME/.local/vial"
mkdir -p "$install_dir"
work="$(mktemp -d)"
sh tools/stage-bootstrap-ws.sh "$work/source"
(cd "$work/source" && "$BLOOD_SEED_DIR/blood" build blood.drive.main -o "$install_dir/blood")
"$install_dir/blood" build --std-store "$install_dir/std-store"
ln -s blood "$install_dir/vial"
```

The compiler loads the standard library from `std-store` beside it, so if you move `blood`, move `std-store` with it.

## Check the install

```sh
export PATH="$HOME/.local/vial:$PATH"
vial --version
```

It prints a line starting `vial dev`. `vial` and `blood` are the same binary, and [the name you type picks the mode](names-and-modes.md). Add the `export` line to `~/.bashrc` or `~/.zshrc` to keep it in new terminals. It puts this `blood` ahead of any other Blood you have installed.

## Run hello world

Make the project outside the `vial` checkout.

```sh
cd ..
vial new hello
cd hello
vial test
vial run
```

`vial test` runs one test and it passes. `vial run` prints:

```text
hello from hello
```

## Time and memory

Each step from a clean machine. Peak memory is the most the step held at once.

| Step | Ubuntu time | Ubuntu peak memory | macOS time | macOS peak memory |
|---|---|---|---|---|
| `apt-get update` and `apt-get install` | 53 s | 96 MB | | |
| `xcode-select --install` | | | Pending | Pending |
| `git clone` | 16 s | 65 MB | Pending | Pending |
| `seed.sh` | 3 s | 20 MB | Pending | Pending |
| `stage-bootstrap-ws.sh` | 1 s | 2 MB | Pending | Pending |
| Compiler build | 5 min 9 s | 11.6 GB | Pending | Pending |
| `--std-store` build | 32 s | 1.4 GB | Pending | Pending |
| `vial new`, `vial test`, `vial run` | 2 s | 197 MB | Pending | Pending |

Ubuntu ran in a fresh `ubuntu:24.04` container on 8 AMD EPYC cores with 16 GB, at commit `b474921`. Times are wall clock. The build uses 2.6 GB of disk: 1.5 GB of Blood's build cache in `~/.cache/blood`, 391 MB for the seed, 316 MB for the checkout, 255 MB for the install in `~/.local/vial` and 134 MB of temporary files. On Ubuntu the packages add 620 MB.
