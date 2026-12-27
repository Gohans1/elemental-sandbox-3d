# Elemental Sandbox 3D — Simulation ABI (Blood → WebAssembly)

The simulation is a Blood package in `sim/` compiled to `wasm32-unknown-unknown` as a cdylib with **zero host imports**. The browser shell loads `web/public/sim.wasm` and calls only the exports below.

## Grid

- Dimensions are fixed by the Blood package and reported by `sim_dims()`. Target: **80 × 56 × 80** (W × H × D), 358,400 cells.
- Coordinates: `x` in `[0,W)`, `y` in `[0,H)` with **y = 0 at the bottom**, `z` in `[0,D)`.
- Index layout: `idx = x + W * (y + H * z)` (x fastest).
- Each cell is one `u8` material id.

## Material IDs (fixed, do not renumber)

IDs **0–21** are the original core set below. IDs **22–107** are the expanded chemistry set defined in [CHEMISTRY_ACCURATE.md](./CHEMISTRY_ACCURATE.md) (96–107 are the accurate-chemistry product materials); they are also fixed. The simulation accepts material ids `0..107` in `sim_place`, `sim_place_box` and `sim_set_cell`.

| id | key | name | class |
|---:|---|---|---|
| 0 | air | Air | empty |
| 1 | stone | Stone | static solid |
| 2 | sand | Sand | powder |
| 3 | water | Water | liquid |
| 4 | lava | Lava | hot liquid |
| 5 | steam | Steam | gas |
| 6 | ice | Ice | static solid |
| 7 | wood | Wood | static solid, flammable |
| 8 | fire | Fire | energy / short-lived |
| 9 | smoke | Smoke | gas |
| 10 | acid | Acid | liquid, corrosive |
| 11 | oil | Oil | light liquid, flammable |
| 12 | plant | Plant | static solid, grows in water, flammable |
| 13 | salt | Salt | powder, dissolves in water |
| 14 | glass | Glass | static solid, transparent |
| 15 | metal | Metal | static solid, inert to acid; lava can melt it (physical) |
| 16 | gunpowder | Gunpowder | powder, explosive |
| 17 | ash | Ash | powder |
| 18 | crystal | Crystal | static solid, glows, grows in water |
| 19 | brine | Brine | liquid (salt water) |
| 20 | mercury | Mercury | heavy liquid |
| 21 | wall | Wall | indestructible static solid |

## Exports

All functions are plain C ABI. `u64` crosses as JS `BigInt`; `u32`/pointers as JS numbers (use `>>> 0` for pointers).

```text
sim_root() -> u32
    Keep-alive anchor. Returns 0x454C454D ("ELEM").

sim_init(seed: u32) -> u64
    Creates a fresh world (all Air), stores it in a std.hot box, returns its handle.
    JS keeps the handle and passes it to every call below.

sim_reset(handle: u64)
    Clears every cell to Air, resets tick to 0 and reseeds the RNG deterministically.

sim_step(handle: u64, steps: u32)
    Advances the cellular automaton by `steps` ticks (clamp 1..8). One tick = one
    gravity/reaction pass. Must be deterministic for a given seed and call sequence.

sim_place(handle: u64, x: i32, y: i32, z: i32, material: u32, radius: u32, mode: u32) -> u32
    Sphere brush. mode 0 = paint (replace anything except Wall), 1 = fill (Air only),
    2 = erase (set Air, never Wall). Returns number of cells changed.

sim_place_box(handle: u64, x0: i32, y0: i32, z0: i32, x1: i32, y1: i32, z1: i32,
              material: u32, mode: u32) -> u32
    Inclusive axis-aligned box fill with the same modes. Returns cells changed.

sim_raycast(handle: u64, ox: f32, oy: f32, oz: f32, dx: f32, dy: f32, dz: f32,
            max_dist: f32) -> u64
    Amanatides–Woo DDA through the grid. Returns the first non-Air cell.
    Packed result:
      bits  0..7   x (u8)
      bits  8..15  y (u8)
      bits 16..23  z (u8)
      bits 24..31  material id (u8)
      bits 32..39  face: 0=+X, 1=-X, 2=+Y, 3=-Y, 4=+Z, 5=-Z
      bit  40      hit flag (1 = hit, 0 = miss)
      bits 41..63  zero
    Direction need not be normalized. If the origin is already inside a non-Air cell,
    return that cell with face 0 and hit=1.

sim_copy_grid(handle: u64, out_ptr: u32, out_len: u32) -> u32
    Copies W*H*D grid bytes to WASM linear memory at out_ptr (capacity out_len).
    Returns bytes copied (0 if out_len is too small).

sim_dims() -> u64
    Packed W | (H << 16) | (D << 32).

sim_count(handle: u64, material: u32) -> u32
    Number of cells with that material id.

sim_count_all(handle: u64, out_ptr: u32, out_len: u32) -> u32
    Writes the cell count for every material id 0..107 (u32 each) to out_ptr; out_len is the
    number of u32 slots available. Returns the number of counts written.

sim_tick(handle: u64) -> u64
    Current tick counter.

sim_get_cell(handle: u64, x: i32, y: i32, z: i32) -> u32
    Material id, or 255 when out of bounds.

sim_set_cell(handle: u64, x: i32, y: i32, z: i32, material: u32) -> u32
    Direct write for tests/tools. Returns 1 if written, 0 if out of bounds or Wall.
```

## Required chemistry

The authoritative reaction list is [CHEMISTRY_ACCURATE.md](./CHEMISTRY_ACCURATE.md) (A1–A22, B1–B30, C1–C36). It supersedes the earlier stylised catalogue in [CHEMISTRY.md](./CHEMISTRY.md); only real, balanced reactions are implemented, and the removed fake rules must not occur.

## Blood-owned effects simulation

All effects logic (grid event detection, particle pool, particle physics, emission, explosion impulses, screen projection) lives in Blood. JS only uploads the particle/frame buffers to the GPU and draws them.

```text
fx_reset(handle: u64) -> u32
    Clears particles, detector history, shockwaves and screen impulses.

fx_update(handle: u64, dt_us: u32, time_ms: u32, max_heat: u32, max_waves: u32,
          spawn_budget: u32, rate_q16: u32) -> u32
    One frame of the effects simulation: scans the world grid (explosion clusters, hot bins,
    emitter candidates), spawns particles within spawn_budget (rate scaled by rate_q16/65536),
    integrates every particle (gravity, drag, buoyancy, turbulence, growth, colour ramps),
    decays trauma/flash/chromatic pulse and ages shockwaves. Returns the live particle count.
    Particle array (fx_particles_ptr), 20 f32 per particle:
      [0..3]  pos.xyz, size
      [4..7]  rgb, alpha
      [8..11] kind, age01, seed, param
      [12..15] vel.xyz, growth
      [16..19] life, 0, 0, 0

fx_project(handle: u64, width: u32, height: u32, cam_ptr: u32) -> u32
    cam_ptr points to 16 f32 in WASM memory: pos.xyz, tanHalf, right.xyz, 0, up.xyz, 0,
    forward.xyz, 0. Projects hot bins and shockwaves into the frame buffer.
    Returns heat_count | (wave_count << 16).

fx_explode(handle: u64, x: f32, y: f32, z: f32, power: f32, kind: u32) -> u32
    Spawns a full explosion effect (flash core, shockwave ring, sparks, embers, smoke/steam)
    and screen impulses. kind: 0 = gunpowder, 1 = TNT, 2 = hydrogen.

fx_particles_ptr(handle: u64) -> u32
    Pointer to the live particle array (stride 20 f32, capacity = pool size).

fx_frame_ptr(handle: u64) -> u32
    Pointer to 128 f32 of projected post data:
      [0..64)   16 heat vec4 (ux, uy, radiusUV, strength)
      [64..96)  8 shockwave vec4 (ux, uy, radiusUV, strength)
      [96..128) 8 shockwave thickness vec4 (thickUV, 0.7, 0, 0)

fx_stats_ptr(handle: u64) -> u32
    Pointer to 8 u32 words: particle_count, heat_count, wave_count, explosion_count,
    trauma (f32 bits), flash (f32 bits), ca_pulse (f32 bits), 0.
```

## Blood-owned scene and presets

The diorama and every preset are stamped by Blood, not JS. JS keeps only metadata (name, blurb, camera spawn) and calls these exports.

```text
scene_diorama(handle: u64) -> u32
    Resets the grid to Air and stamps the Alchemist Lab diorama. Returns the non-Air cell count.

scene_preset(handle: u64, preset: u32) -> u32
    Resets the grid, stamps the diorama and the preset setup.
    preset: 0 = diorama, 1 = volcano, 2 = geyser, 3 = glacier, 4 = reactor, 5 = chemistry.
    Returns the non-Air cell count.
```

## Performance target

- `sim_step(handle, 1)` on 80×56×80 should stay under ~8 ms in Node/Bun on the dev machine.
- If 80×56×80 cannot meet that, reduce to 64×48×64 and report the new dims; the JS shell reads `sim_dims()` dynamically.
- No host imports, no WASI, no threads. Must build with `blood build --emit cdylib --target wasm32-unknown-unknown --release`.
