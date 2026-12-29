#!/bin/bash
# nightly-bench.sh: compares last night's main with tonight's on this Mac, and opens or adds to an issue when
# main got slower, the comparison couldn't run, or the machine never got quiet. launchd starts it at 4:00;
# docs/vial/ci.md says how to install it. `vial-ci nightly-bench` holds the rules.
#
# Settings, from the environment:
#   VIAL_NIGHTLY_HOME       everything this keeps or builds (default: ~/vial-nightly)
#   VIAL_NIGHTLY_TOKEN      a program that prints a GitHub token (default: ~/.config/vial/vialhq-token)
#   VIAL_NIGHTLY_LATEST     the hour after which it's too late to start (default: 6)
#   VIAL_NIGHTLY_MIN_FREE   the free disk space it needs, in GB (default: 5)
set -euo pipefail

# Read whole before it runs, because the job updates the checkout this file is in.
main() {
    export LC_ALL=C
    home=${VIAL_NIGHTLY_HOME:-$HOME/vial-nightly}
    repo=$home/vial
    report=$home/report.md
    log=$home/last-run.log
    failing="The nightly vial-bench run on main is failing"
    export BLOOD_SEED_DIR=$home/toolchain BLOOD_CACHE_DIR=$home/cache BLOOD_RELEASE_REPO=anomalyco/blood
    export CURL_HOME=$repo/tools/vial/ci PATH=$home/toolchain:$HOME/.local/bin:$PATH

    if [ "${1:-}" = --measure ]; then measure; fi

    rm -f "$report"
    local code=0
    # Building a compiler can take 12 GB, so the builds need the slot as much as the measuring does. It
    # waits in line until 6:00, when it's too late anyway. By itself dibs gives up after 8 minutes, with 75.
    dibs run heavy --max-wait 2h -m "compare last night's Vial with tonight's, for speed" -- \
        /bin/bash "$repo/tools/vial/ci/nightly-bench.sh" --measure > "$log" 2>&1 || code=$?
    case $code in
        0) ;;
        1) post "$failing" "Main got slower."$'\n\n'"$(cat "$report" 2>/dev/null || tail -n 30 "$log")" ;;
        3 | 75) post "The nightly vial-bench run on main got no quiet window" "No quiet window tonight, so nothing was measured. The next night compares both days." ;;
        *) post "$failing" "The comparison couldn't run (exit $code). The end of its log:"$'\n\n'"$(tail -n 30 "$log" | sed 's/^/    /')" ;;
    esac
}

# The part that holds the dibs slot. Exits with the codes of `vial-ci nightly-bench`, so a step that fails
# before it has to exit with 2: a 1 from git would read as a slower main.
measure() {
    set -E
    trap 'exit 2' ERR
    if [ "$(date +%-H)" -ge "${VIAL_NIGHTLY_LATEST:-6}" ]; then
        echo "the heavy slot only came free at $(date +%H:%M)"
        exit 3
    fi
    local free
    free=$(df -g "$home" | awk 'NR == 2 { print $4 }')
    if [ "$free" -lt "${VIAL_NIGHTLY_MIN_FREE:-5}" ]; then
        echo "only $free GB of disk space is free"
        exit 2
    fi
    cd "$repo"
    git fetch --quiet origin main
    git checkout --quiet --detach origin/main
    if ! cmp -s .github/release/seed.json "$BLOOD_SEED_DIR/seed.json"; then
        /bin/bash .github/release/seed.sh macos-arm64
        cp .github/release/seed.json "$BLOOD_SEED_DIR/seed.json"
    fi
    mkdir -p target
    (cd tools/vial/bench && blood build vial_bench.main -o "$repo/target/vial-bench")
    (cd tools/vial/ci && blood build -o "$repo/target/vial-ci")
    local code=0
    trap - ERR
    target/vial-ci nightly-bench --bench "$repo/target/vial-bench" --report "$report" || code=$?
    # It grows with every compiler built, and tomorrow builds a different one.
    rm -rf -- "${BLOOD_CACHE_DIR:?}"
    exit "$code"
}

# post TITLE BODY: comments on the open issue called TITLE, or opens it. Nights without quiet share a
# standing issue, opened again if someone closed it, as vial-nightly-alert.yml does for missing runners.
# The token stays in the environment, and an empty settings folder keeps gh from asking the keychain for
# another. Issues are public, so the home folder's path, which has the account's name in it, isn't in them.
post() {
    local issue was look=open body=${2//"$HOME"/\~}
    GH_TOKEN=$("${VIAL_NIGHTLY_TOKEN:-$HOME/.config/vial/vialhq-token}")
    export GH_TOKEN GH_CONFIG_DIR="$home/gh" GH_REPO=vial-lang/vial GH_PROMPT_DISABLED=1 TITLE=$1
    case $1 in *'got no quiet window') look=all ;; esac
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
