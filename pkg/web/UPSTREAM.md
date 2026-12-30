# Upstream

`pkg/web` and `pkg/web_build` are [anomalyco/blood-web](https://github.com/anomalyco/blood-web) (MIT, see `LICENSE`), imported at `dev` commit `fe2e5533e2b62fe3bba2ee3dc16521279a2ce63a` (December 30, 2026, "fix(js): keep controlled inputs correct after IME composition (#61)"). Upstream's open API rename (#54, #55) and Remote/Query (#59) weren't merged then and aren't in it.

## Path map

Upstream's `pkg/` keeps its paths. Everything else in its root (`js`, `scripts`, `docs`, `examples`, `README.md`, `AGENTS.md`, `LICENSE`) moves under `pkg/web/`.

Not imported: `examples/blood-lang` (a v1 snapshot outside upstream's workspace), `.github`, `workspace.blood`, `package.lock`, `.gitignore` and `.gitattributes`. Vial's root workspace and ignore rules cover them.

Run upstream's `bun` commands from `pkg/web` (they expect `js/` and `target/` there) and the `blood` commands from Vial's root with `pkg/web/` and `pkg/web_build/` as paths.

## Vial changes

Keep these when pulling, and add a line here for each new one.

- The manifests name workspace packages plainly instead of `source: .Blood`.
- `web.dev` depends on `tls` and provides `tls.Disabled`: Vial's `http.ClientFetch` needs a `tls.Tls` layer.
- Event codes 38 to 51, `View.on_dom` and `OP_DEF_EVENTS` (39) are Vial's: `events.blood` and `events_tests.blood`, the `OP_DEF_EVENTS` writer in `op.blood`, two `dom_events` fields in `store.blood`, step 5 of `emit_effects` in `motion_ops.blood`, one line in `abi.blood`'s `lite_commit`, the Events row in `README.md`, `js/blood-core.js` with both rebuilt `.min.js` bundles, and group 8 of `js/test-v4.mjs`. If upstream takes those numbers, move ours.
- Named ports are Vial's: `ports.blood` and `ports_tests.blood`, `OP_CMD_PORT` (40) in `op.blood`, `IN_PORT` (9) in `part.blood`, `RouteTarget.Port` and `has_port` in `core.blood`, how `View.memo` in `memo.blood` reads the route and port flags (which also fixes a second memoized `on_route`), `HostCmd` kind 6 in `motion_ops.blood`, the README row, the port registry in `js/blood-core.js` with both bundles, group 9 of `js/test-v4.mjs`, and `examples/chart`.
- `pkg/web/diff.blood`, `diff_lis.blood` and `diff_tpl.blood` are `pkg/web/diff/reconcile.blood`, `lis.blood` and `tpl.blood`, for Vial's folder-shape ratchet. The commands below map them.

## Pulling upstream

From a Vial clone, on a new branch off `main`. `OLD` is the commit named above, `NEW` is the one you're pulling.

```sh
git fetch https://github.com/anomalyco/blood-web.git dev
OLD=fe2e5533e2b62fe3bba2ee3dc16521279a2ce63a NEW=$(git rev-parse FETCH_HEAD)
git diff --binary $OLD $NEW -- pkg ':!pkg/web/diff.blood' ':!pkg/web/diff_lis.blood' ':!pkg/web/diff_tpl.blood' \
  | git apply -3 --allow-empty
for m in diff:reconcile diff_lis:lis diff_tpl:tpl; do
  git diff $OLD $NEW -- pkg/web/${m%:*}.blood | sed "s|pkg/web/${m%:*}.blood|pkg/web/diff/${m#*:}.blood|g" | git apply -3 --allow-empty
done
git diff --binary $OLD $NEW -- . ':!pkg' ':!examples/blood-lang' ':!.github' ':!.gitignore' \
  ':!.gitattributes' ':!package.lock' ':!workspace.blood' | git apply -3 --allow-empty --directory=pkg/web
```

`--allow-empty` keeps a part with no upstream changes from failing with "No valid patches in input". Resolve conflicts, update the commit and date above, and commit the pull alone, apart from any Vial fix it needs. With `OLD` set to the empty tree (`4b825dc642cb6eb9a060e54bf8d69288fbee4904`) and `NEW` set to the commit above, these commands rebuild the import; the only differences from `pkg/web` today are the Vial changes listed above.
