# gpu

Pure-Blood, zero-FFI core primitives designed for GPU hosts (such as `pkg/ui` and native or
WebGPU backends; used in-repo by `pkg/ui/render_plan` and `pkg/ui`). `caps: []`, zero
dependencies beyond `std`, zero `unsafe`, and every
post-construction hot path in the core modules (`layout`, `lease`, `ring`, `cache`, including
`CacheKey.hash_bytes` and `CacheKey.hash_pair`) carries `@budget(max_heap_allocs: 0)`. The
in-memory `Gpu.Sim` test layer allocates backing byte vectors and command records for simulation
and does not rasterize render-pass attachment ops (`ClearColor` / `LoadOp` / `StoreOp`) or
scan index-buffer contents / `base_vertex` values during `draw_indexed` (it validates index-buffer
offset/range and vertex-buffer slot 0 presence). Each `provide { Gpu.Sim }` automatically mints a unique `SIM_ISSUER_TAG`-tagged issuer ID via
`std.sync.next_unique_id()`; passing a `move`-consumed handle into another scope traps instead
of silently leaking it.

Backend drivers (Metal, D3D12, Vulkan/wgpu, browser WebGPU) stay outside this package and own the
hardware last mile.

## Modules

| File | Responsibility |
| --- | --- |
| `layout.blood` | Checked power-of-two alignment, `RowLayout` 2D texture pitch math, `copy_rows`, `next_cap_pow2`, and `DeviceBox` clipped device-pixel boxes. |
| `lease.blood` | Exact-fence, generational `LeaseTracker` (`ResourceId`, `Fence`) stamped with a caller-supplied tracker `epoch`, separating slot reuse from deferred release under out-of-order completion. |
| `ring.blood` | `FrameRing`: N-slot per-frame bump allocator tracking unique busy fences and idle-only growth, decoupled from GPU buffer pointers. |
| `cache.blood` | `CacheKey` (streaming domain-separated 128-bit BLAKE3), bounded `LruIndex` with optional byte budget, and 48-byte `CacheHeader` binary-cache envelope. |
| `handles.blood` | Linear handles (`Buffer`, `Texture`, `Shader`, `Pipeline`, `ComputePipeline`, `BindGroup`, `BindGroupBuilder`, `Encoder`, `ComputePass`, `RenderPass`, `CommandBuffer`), usage masks, descriptors, and `Error`. |
| `service.blood` | Capability-safe `service Gpu` contract with typestate encoder/pass transitions and explicit `Fence` submission. |
| `buf.blood` | `Buf<T>`: typed device buffers of `f32`, `u32` or `i32` (`Elem`), with `zeroed`, `upload`, `download` and `free`. |
| `kernel.blood` | Kernels written in Blood: `Thread`, 1-D `Grid`, `PerThread` outputs, `Kernel2`, and the `launch2` / `Launch2.wait` pair that lends buffers to a kernel until its fence. |
| `sim/sim.blood` (with `sim/{ops,state}.blood`) | Sealed multi-service `Gpu.Sim` layer (`provide { Gpu.Sim }` supplies both `Gpu` and `SimGpuTape`) with automatic `SIM_ISSUER_TAG`-tagged issuer IDs, fault injection, deferred fences, device loss, and canonical `SimOp` tracing. |

## Conventions

- All alignment arguments must be non-zero powers of two (`WEBGPU_ROW_ALIGN = 256`,
  `WEBGPU_COPY_ALIGN = 4`). Invalid alignments, overflows, and non-finite coordinates fail closed
  with `.None` / `false` rather than wrapping or trapping. `RowLayout` and `DeviceBox` keep their
  fields private so invariants hold on every value.
- While a submission that uses a buffer is pending, `write_buffer` and `read_buffer` on it fail
  `.InvalidUsage`, and `destroy_buffer` releases its memory only when the last such submission
  completes or the device is lost. `Gpu.Sim` enforces this with `set_auto_complete(false)`.
- Pass a fresh monotonic `epoch` whenever creating a new `LeaseTracker` so delayed callbacks from
  a prior incarnation sharing `device_gen` cannot retire or release new leases.
- `LeaseTracker` and `FrameRing` never assume GPU completions arrive in submission order; callers
  match exact `(epoch, device_gen, serial)` `Fence` values.
- `LruIndex.insert` never evicts implicitly: check `peek`/`touch` for a miss first (so a duplicate
  key never displaces an existing entry), then loop on `next_evict`, retire the underlying GPU
  resource (destroying it only after `LeaseTracker.reclaim` confirms no fence still holds it),
  call `remove`, and call `insert`.

## Kernels

A kernel is a plain Blood function that reads two buffers and sets one output element per thread:

```blood
fn vadd(t: gpu.Thread, a: [f32], b: [f32], mut out: gpu.PerThread<f32>) {
    let i = t.global_x()
    if i < out.len() { out.set(t, a[i] + b[i]) }
}
```

`launch2(k, grid, a, b, move out)` lends `a` and `b` and takes `out` until `Launch2.wait` hands it
back. Until then, freeing `a` or `b` is `live_view`, touching `out` is `use_after_move`, and
dropping the launch is `linear_not_consumed`. On failure (`.InvalidDesc` for a grid whose group
size isn't the kernel's, `.DeviceLost` at `wait`), `Failed.into_buf` returns `out`.

The compiler doesn't lower kernels to device code yet, so `launch2` runs every thread on the host
and delivers the result through the queue: one host copy of each buffer, and one queued copy into
`out` from a staging buffer freed when its fence completes. Fences and device loss behave as on a
device. A thread that traps, such as one setting an element past the end, traps the program.
