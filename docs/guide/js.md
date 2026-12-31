# JavaScript Values

`std.js.Value` lets code compiled to WebAssembly hold a JavaScript value: an object, a function, a
string or a page node. It's an owner like `str`. It moves, it drops after its last use, and only
`.clone()` copies it, which gives a second `Value` for the same JavaScript value. It can go in a
struct, an enum or a `Vec`. It can't cross threads, and building a function that uses one for any
target but wasm32 is an error.

```blood
struct Item { node: std.js.Value, done: std.js.Value }

fn item(move node: std.js.Value) -> Item { Item { node: move node, done: std.js.from_bool(false) } }
```

- An `extern service` op can take and return one:
  `fn get(o: std.js.Value, key: std.js.Value) -> std.js.Value = "get"`. A parameter is always lent.
- `std.js.null()`, `std.js.undefined()` and `std.js.from_bool(b)` cost nothing to make, clone or drop.
- `std.js.live()` counts the other values held now. A test can check that it returns to 0.
- Dropped values are let go 64 at a time, so up to 63 stay reachable for a while. `std.js.flush()`
  lets go of them now. Call it after dropping page nodes or listeners that mustn't outlive their owner.

## The loader

Your code never sees the JavaScript value. The loader keeps values in an array, `H`, and a `Value` is
an index into it. **Every import that takes or returns a `Value` must go through `H`:**

- An argument is the value's index: read `H[i]`. Don't keep the index after the call returns.
- A result gets an index of its own, passed as one more last argument. Store the result there and
  return nothing. A returned value is lost, and the caller gets `undefined`.
- An import must not throw. A throw skips every drop on its way out, so the values those functions
  held are never let go. Catch it in JavaScript.
- Indices 0 to 3 always hold `null`, `undefined`, `true` and `false`. Never write to them.
- Keep `H` inside the loader's closure. Don't export it or make it global.

```js
export function load(bytes) {
  const H = [null, undefined, true, false]
  let memory
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(bytes), {
    'stone:js': {
      copy: (from, to) => { H[to] = H[from] },
      clear: (at, n) => { for (const i of new Uint32Array(memory.buffer, at, n)) H[i] = undefined },
    },
    env: {
      get: (o, key, out) => { H[out] = H[o][H[key]] },
    },
  })
  memory = exports.memory
  return exports
}
```

A module that uses `std.js` imports `copy` and `clear` from `stone:js`. Your own ops come from `env`
under their C names, and need `ffi.symbols` and `wasm: Link { ld_flags: ["--allow-undefined"] }`.

See also: `blood guide ffi`, `blood guide ownership`.
