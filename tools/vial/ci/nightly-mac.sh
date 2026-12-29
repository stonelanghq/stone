#!/bin/bash
# nightly-mac.sh: checks main on this Mac at night, because GitHub has no machine for it. It compares the
# speed of last night's main with tonight's, then runs the tests of code that talks to macOS, and opens or
# adds to an issue for a part that found something or couldn't run. launchd starts it at 4:00;
# docs/vial/ci.md says how to install it.
#
# Settings, from the environment:
#   VIAL_NIGHTLY_HOME       everything this keeps or builds (default: ~/vial-nightly)
#   VIAL_NIGHTLY_TOKEN      a program that prints a GitHub token (default: ~/.config/vial/vialhq-token)
#   VIAL_NIGHTLY_LATEST     the hour from which it's too late to start a part (default: 6, and 7 for the tests)
#   VIAL_NIGHTLY_MIN_FREE   the free disk space a part needs, in GB (default: 5)
set -euo pipefail

# Read whole before it runs, because the job updates the checkout this file is in.
main() {
    export LC_ALL=C
    home=${VIAL_NIGHTLY_HOME:-$HOME/vial-nightly}
    repo=$home/vial
    results=$home/results
    log=$home/last-run.log
    export BLOOD_SEED_DIR=$home/toolchain BLOOD_CACHE_DIR=$home/cache BLOOD_RELEASE_REPO=anomalyco/blood
    export CURL_HOME=$repo/tools/vial/ci PATH=$home/toolchain:$HOME/.local/bin:$PATH

    case ${1:-night} in
        night) night ;;
        parts) parts ;;
        bench) bench ;;
        tests) tests ;;
        *) echo "nightly-mac.sh: no part called $1" >&2; exit 2 ;;
    esac
}

night() {
    rm -rf -- "${results:?}"
    mkdir -p "$results"
    remove_builds
    local slot=0 unstarted
    # On a full disk dibs would keep the job in line until its time is up.
    if ! has_space > "$log"; then
        slot=74
    else
        # Building a compiler can take 12 GB, so the builds need the slot as much as the measuring does. The
        # job waits in line until 7:00, when it's too late anyway, and the limit gives the Mac back if it hangs.
        dibs run heavy --max-wait 3h --time-limit 4h -m "compare last night's Vial with tonight's for speed, then run its macOS tests" -- \
            /bin/bash "$repo/tools/vial/ci/nightly-mac.sh" parts > "$log" 2>&1 || slot=$?
        remove_builds
    fi
    # What dibs exits with when it never got to a part: 75 is no turn, and 74 is no disk space.
    case $slot in 75) unstarted=3 ;; 74) unstarted=4 ;; *) unstarted=2 ;; esac
    report bench "$unstarted" "The nightly vial-bench run on main" "Main got slower."
    report tests "$unstarted" "The nightly macOS test run on our Mac" "Tests failed."
}

# Runs in the dibs slot. Each part is a process of its own, so one that breaks doesn't take the other along.
parts() {
    local part code
    for part in bench tests; do
        remove_builds
        code=0
        /bin/bash "$repo/tools/vial/ci/nightly-mac.sh" "$part" > "$results/$part.log" 2>&1 || code=$?
        echo "$code" > "$results/$part.code"
        echo "$part ended with $code"
    done
}

# They take gigabytes, and tomorrow builds another main.
remove_builds() {
    rm -rf -- "${BLOOD_CACHE_DIR:?}"
}

# Says what's missing, and fails, unless there's the disk space a part needs.
has_space() {
    local free needed=${VIAL_NIGHTLY_MIN_FREE:-5}
    free=$(df -g "$home" | awk 'NR == 2 { print $4 }')
    if [ "$free" -ge "$needed" ]; then return; fi
    echo "it needs $needed GB of free disk space, and $free GB is free"
    return 1
}

# A part exits with 0 if all is well, 1 if main has a problem, 2 if the part couldn't run, 3 if there was
# no quiet window for it and 4 if there was no disk space. All but the 4 are also `vial-ci nightly-bench`'s.
bench() {
    prepare 6
    (cd tools/vial/bench && blood build vial_bench.main -o "$repo/target/vial-bench")
    exec target/vial-ci nightly-bench --bench "$repo/target/vial-bench" --report "$results/bench.md"
}

tests() {
    prepare 7
    # The folders in vial-macos.yml.
    local folders=(std pkg/grpc pkg/http pkg/terminal pkg/tui pkg/walk pkg/watch)
    # Building vial-ci needs the released std, but these are to test main's.
    BLOOD_STD_STORE=0 BLOOD_DB=$BLOOD_CACHE_DIR/test-db BLOOD_TEST_TIMEOUT_MS=240000 \
        target/vial-ci test "${folders[@]}" --index 0 --total 1 --times tools/vial/ci/test-times.tsv --reports "$results/reports"
    exec target/vial-ci verdict tools/vial/ci/known-gaps.tsv "$results"/reports/*.json > "$results/tests.md"
}

# prepare HOUR: ends the part if it's HOUR or later or the disk is too full, and otherwise brings the
# checkout to main and builds vial-ci. A step that fails exits with 2, because git's 1 would read as a
# problem in main.
prepare() {
    set -E
    trap 'exit 2' ERR
    if [ "$(date +%-H)" -ge "${VIAL_NIGHTLY_LATEST:-$1}" ]; then
        echo "its turn only came at $(date +%H:%M)"
        exit 3
    fi
    if ! has_space; then exit 4; fi
    cd "$repo"
    git fetch --quiet origin main
    git checkout --quiet --detach origin/main
    if ! cmp -s .github/release/seed.json "$BLOOD_SEED_DIR/seed.json"; then
        /bin/bash .github/release/seed.sh macos-arm64
        cp .github/release/seed.json "$BLOOD_SEED_DIR/seed.json"
    fi
    mkdir -p target
    (cd tools/vial/ci && blood build -o "$repo/target/vial-ci")
}

# report PART UNSTARTED RUN PROBLEM: posts how PART ended, unless all is well. A part that left no exit code
# counts as UNSTARTED. RUN starts the issue's title, and PROBLEM says what an exit code of 1 means.
report() {
    local code=$2 part_log=$log
    if [ -e "$results/$1.code" ]; then code=$(cat "$results/$1.code") part_log=$results/$1.log; fi
    case $code in
        0) ;;
        1) post "$3 is failing" "$4"$'\n\n'"$(head -c 60000 "$results/$1.md" 2> /dev/null || quote "$part_log")" ;;
        3) post "$3 got no quiet window" "Nothing was checked tonight:"$'\n\n'"$(quote "$part_log")" ;;
        4) post "$3 got no disk space" "Nothing was checked tonight:"$'\n\n'"$(quote "$part_log")" ;;
        *) post "$3 is failing" "It couldn't run (exit $code). The end of its log:"$'\n\n'"$(quote "$part_log")" ;;
    esac
}

# The end of a log, as a Markdown code block.
quote() {
    tail -n 30 "$1" | sed 's/^/    /'
}

# post TITLE BODY: comments on the open issue called TITLE, or opens it. Nights that got no window or no
# space share a standing issue, opened again if someone closed it, as vial-nightly-alert.yml does for
# missing runners. The token stays in the environment, and an empty settings folder keeps gh from asking
# the keychain for another. Issues are public, so the home folder's path, which has the account's name in
# it, isn't in them.
post() {
    local issue was look=open body=${2//"$HOME"/\~}
    GH_TOKEN=$("${VIAL_NIGHTLY_TOKEN:-$HOME/.config/vial/vialhq-token}")
    export GH_TOKEN GH_CONFIG_DIR="$home/gh" GH_REPO=vial-lang/vial GH_PROMPT_DISABLED=1 TITLE=$1
    case $1 in *' got no '*) look=all ;; esac
    read -r issue was < <(gh issue list --state "$look" --limit 1000 --json number,state,title \
        --jq 'map(select(.title == env.TITLE))[0] | "\(.number) \(.state)"')
    if [ "$issue" != null ]; then
        if [ "$was" = CLOSED ]; then gh issue reopen "$issue"; fi
        gh issue comment "$issue" --body "$body"
    else
        gh issue create --title "$1" --body "$body"
    fi
}

main "$@"
exit
