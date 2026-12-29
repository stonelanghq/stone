#!/bin/sh
# tools/vial/smoke-packages.sh BLOOD WORK_DIR [REPOSITORY]: `vial pkg add http` brings a package that BLOOD
# can compile.
#
# A package that doesn't match its compiler fails inside code the user didn't write. So this takes `http` as a
# user would and builds a server on several cores with it, which 0.0.25's copy can't do in this compiler.
#
# BLOOD has to come from tools/stage-bootstrap-ws.sh, or it doesn't know its packages' commit. REPOSITORY
# stands in for github.com/vial-lang/vial, such as file:///path/to/checkout.
set -eu
LC_ALL=C; export LC_ALL
[ $# -ge 2 ] || { echo 'usage: tools/vial/smoke-packages.sh BLOOD WORK_DIR [REPOSITORY]' >&2; exit 2; }
blood=$(CDPATH='' cd -- "$(dirname -- "$1")" && pwd)/$(basename -- "$1")
mkdir -p "$2"
work=$(CDPATH='' cd -- "$2" && pwd)
app=$work/app
[ ! -e "$app" ] || { echo "smoke-packages: $app is there already" >&2; exit 2; }
if [ -n "${3:-}" ]; then BLOOD_PKG_OFFICIAL_REPO=$3; export BLOOD_PKG_OFFICIAL_REPO; fi
# Neither the packages nor the build may come from an earlier run.
BLOOD_PKG_CACHE=$work/packages; export BLOOD_PKG_CACHE

mkdir "$app"
cat > "$app/package.blood" <<'EOF'
Package {
    name: "app"
    entry: "app.main"
    caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler]
    grants: [
        Grant { via: ["http", "schedule"], caps: [.Clock] }
        Grant { via: ["http", "tls"], caps: [.Fs] }
        Grant { via: ["http", "tls.io"], caps: [.Fs, .Net] }
    ]
}
EOF
cat > "$app/main.blood" <<'EOF'
namespace app

linear struct Counter { hits: u64 }

impl http.Handler for Counter {
    fn check_head(mut _app: Self, _head: http.RequestHead, _rx: [u8], _date: [u8], mut _tx: std.bytes.Bytes) -> bool { true }
    fn handle(mut app: Self, _req: http.WireRequest, _rx: [u8], date: [u8], close: bool, mut tx: std.bytes.Bytes) {
        app.hits += 1
        http.write_bytes_response(mut tx, 200, "text/plain", b"ok\n", date, close)
    }
}

/// What the server at `port` answers to one request.
fn ask(port: u16) -> str needs { std.sys.Net } fails { std.sys.IoError } {
    let conn = std.sys.Net.connect(std.sys.SocketAddr.v4(std.sys.Ipv4Addr.from_bits(http.LOOPBACK), port), .None)?
    defer { std.sys.Net.close(move conn) ?? () }
    std.sys.Net.send(conn, b"GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")?
    let answer = std.bytes.Bytes.new()
    while std.sys.Net.recv_upto(conn, mut answer, 512)? > 0 {}
    std.bytes.to_str(answer.view_of()) ?? ""
}

/// Serves on two shards until one request is answered, and returns the answer.
fn serve_once() -> str needs { std.sys.Net, std.sys.Poll, std.sys.Clock, std.tasks.Tasks } fails { std.sys.IoError } {
    let listeners = http.listen_shards(http.LOOPBACK, 0, 2)?
    defer listeners.close()
    let port = listeners.port()
    let borrowed: Vec<std.os.BorrowedFd> = listeners.borrowed()
    let stop: std.sync.Atomic<bool> = std.sync.Atomic.new<bool>(false)
    scope {
        let client: std.tasks.Task<str, std.sys.IoError> = fork {
            defer std.sync.Atomic.store(stop, true, std.sync.Ordering.Release)
            ask(port)?
        }
        let served = try http.serve_sharded_until<Counter>(
            borrowed, stop, 5,
            |_shard: u64| -> Counter { Counter { hits: 0 } },
            |move app: Counter| -> () { let Counter { hits: _ } = move app },
        )
        let answer = std.tasks.Task.join<str, std.sys.IoError>(move client)
        served?
        answer?
    }
}

pub fn main() -> u8 {
    provide { std.sys.Net.Live, std.sys.Poll.Live, std.sys.Clock.Live, std.tasks.Tasks = std.tasks.PoolTasks } {
        let answer = serve_once() ?? ""
        if answer.starts_with("HTTP/1.1 200 OK\r\n") && answer.ends_with("\r\n\r\nok\n") { 0 } else { 1 }
    }
}
EOF

cd "$app"
"$blood" vial pkg add http --caps Clock,Fs,Net,Process,Random,Scheduler
grep -q 'https://github.com/vial-lang/vial.git' package.lock || { echo 'smoke-packages: http did not come from Vial:' >&2; cat package.lock >&2; exit 1; }
if grep -q anomalyco package.lock; then echo "smoke-packages: a package came from Anomaly:" >&2; cat package.lock >&2; exit 1; fi
"$blood" vial build -o "$work/server"
"$work/server"
echo 'smoke-packages: http builds and serves'
