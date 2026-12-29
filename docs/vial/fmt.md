# Formatting

`vial fmt` lays out Blood source at four spaces and 80 columns. It only changes whitespace: tokens, comments and the program stay byte for byte as written. `blood vial fmt` is the same command; plain `blood fmt` is refused, as in Anomaly's Blood.

```sh
vial fmt                    # every .blood file under the current directory
vial fmt src/main.blood lib # these files, and the files under these directories
vial fmt --check .          # list the files that would change, write nothing
```

Directories are walked for `.blood` files. Hidden entries and the `target/` next to a `package.blood` or `workspace.blood` are skipped, and links are never followed. A file named on the command line is formatted whatever its extension; a link named there is refused. A file reached twice, as in `vial fmt src $PWD/src`, is formatted once.

| Exit code | Meaning |
|---|---|
| 0 | Every file is formatted |
| 1 | `--check` found files to change (listed on stdout, sorted) |
| 2 | A path was refused: it doesn't parse, it or its name isn't UTF-8, it can't be replaced, or it changed while being formatted. Reasons go to stderr as `path: line:col: message`. A refusal wins over changes |

With `--format json`, changed files and refusals come back as separate `changed` and `refused` lists.

## What it won't do

Before it writes a file, `vial fmt` parses its own output and refuses to save it unless the output has the same tokens, the same comment bytes between the same tokens, the same syntax tree, and formats to itself again. Unchanged files are never written. A changed file is replaced in one step, keeping its owner and permissions, and only if nobody edited it in the meantime. Extended attributes and ACLs aren't kept. A read-only file is refused. So is a file with more than one hard link, since a new file would leave its other names with the old text.

Line endings follow the file: the first line break between two tokens sets them for the whole file, and one inside a string literal doesn't count.

It never adds or removes a comma. A list that already ends in a comma stays one item per line:

```blood
let ports = [
    8080,
    8443,
]
```

## In an editor

`vial lsp` and `blood vial lsp` format the open buffer, unsaved edits included, on the editor's format command. The editor's tab settings are ignored. A buffer that doesn't parse, or is over 1 MiB, is left as it is, and the reason goes to the editor's log. Plain `blood lsp` doesn't offer formatting.

## Speed

On 8 Linux cores, the 2,396 files of `compiler/` (104 MB), median of 7 runs on a shared machine:

| Run | Time |
|---|---|
| `--check`, nothing to change | 0.6 s |
| `--check`, 2,371 files to change | 1.2 s |
| Format all 2,371 in place | 2.2 s |

Writing in place takes about a second longer than checking because each replaced file is flushed to disk before it replaces the old one, so a crash never leaves a half-written file. A single file of 50 KB formats in under 10 ms.
