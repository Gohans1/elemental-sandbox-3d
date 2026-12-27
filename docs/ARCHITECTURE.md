# Architecture

Elemental Sandbox 3D is **100% Blood** for all logic, with JavaScript reduced to a thin browser host shim:

1. **Simulation core** — Blood package `sim/` compiled to `sim.wasm` (WebAssembly, zero host imports): 108-material grid, accurate chemistry, effects particles, diorama and presets.
2. **App** — Blood package `app/` compiled to `app.wasm` (imports only the host service in [HOST_ABI.md](HOST_ABI.md)): WebGPU renderer + WGSL strings, effects GPU upload, HUD state/DOM mutations, procedural audio synthesis, camera/game loop, input handling, boot/frame/event exports.
3. **Browser host shim** — `web/host.js` (596 lines): implements the `env` imports (raw WebGPU calls, DOM mutations/events, WebAudio PCM output, rAF, wasm loading) and exposes `window.__elemental` for QA. No game logic lives in JS.

No bundler, no runtime dependencies, no network assets. The browser loads `web/index.html` (static DOM, 223 lines), `web/src/ui/hud.css` (675 lines) and `web/host.js`.

## Data flow

```mermaid
flowchart LR
  subgraph Input["Player input (DOM events)"]
    KB["Keyboard / mouse<br/>WASD, Space, C, Shift, LMB, RMB, wheel, 1-9, R, P, H"]
    TC["Touch<br/>#touch-stick, canvas drag/tap, Erase, brush +/-"]
    HUD["HUD buttons<br/>hotbar, presets, reset, pause, audio, photo, help"]
  end

  subgraph Host["web/host.js (browser shim)"]
    EV["event listeners -> app_event(handle, kind, a..f)"]
    GPU["WebGPU executor<br/>buffers, textures, pipelines, passes"]
    DOM["DOM bridge<br/>setText / setClass / setStyle / measure"]
    AUD["WebAudio PCM"]
    RAF["requestAnimationFrame -> app_frame(handle, now_ms)"]
  end

  subgraph App["Blood app (app.wasm)"]
    MAIN["main.blood<br/>boot / frame / event / debug"]
    GAME["game.blood<br/>camera, brush, presets, input"]
    RENDER["render.blood + shaders.blood<br/>raymarch, bloom, composite, post"]
    FX["fx_gpu.blood<br/>particle upload + passes"]
    UI["ui.blood<br/>hotbar, HUD, overlays, toast"]
    AUDIO["audio.blood<br/>procedural PCM synthesis"]
    MATS["materials.blood<br/>108-material table"]
  end

  subgraph Sim["Blood sim (sim.wasm)"]
    SIM["sim_step / sim_place / sim_raycast<br/>scene_preset / fx_update / fx_project"]
    GRID[("grid: 80 x 56 x 80 u8<br/>x + W*(y + H*z)")]
  end

  KB --> EV
  TC --> EV
  HUD --> EV
  EV --> MAIN --> GAME
  RAF --> MAIN
  MAIN --> GAME
  MAIN --> RENDER
  MAIN --> FX
  MAIN --> UI
  MAIN --> AUDIO
  GAME -- "raycast + place/erase" --> SIM
  MAIN -- "sim_step / copy grid slice" --> SIM
  SIM <--> GRID
  MATS --> RENDER
  RENDER -- "wgpu_* imports" --> GPU
  FX -- "wgpu_* imports" --> GPU
  UI -- "dom_* imports" --> DOM
  AUDIO -- "audio_* imports" --> AUD
  GPU --> CANVAS["canvas"]
```

### One frame

```text
requestAnimationFrame(now)
  host.js -> app_frame(handle, now_ms)
    main.blood:
      dt = clamp(now - last, 0, 50 ms)
      fixed 60 Hz sim accumulator (catch-up clamped, paused skips stepping)
      sim_step(handle, 1) when due
      copy grid slice from sim.wasm -> pack 4 bytes/u32 -> wgpu_write_buffer
      game_update(dt): camera integration, raycast, brush strokes, audio triggers
      fx_update / fx_project -> particle buffer upload
      render_frame(): raymarch -> bloom -> composite -> post -> particles -> canvas
      ui_tick(): toast timer
      sync_hud() every 0.2 s: HUD stats, hover, selection, brush, pause
      audio_frame(): synthesize PCM into the per-frame buffer and submit it
      return 1 when ready
```

The grid never leaves WASM memory as a JS array: `sim.api_copy_grid_slice` copies it into a `Vec<u8>` inside `app.wasm`, `render_update_grid` packs it into u32 words and hands the pointer to `wgpu_write_buffer_u32` (the host copies it into the grid storage buffer). `blood_alloc` is only used for the QA `debug()` JSON scratch buffer.

## Simulation core (Blood, `sim/`)

- Source: `sim/src/lib.blood` (world struct, ABI exports, brushes, DDA raycast), `sim/src/sim.blood` (the tick: powders, liquids, gases, fire, explosions, reactions), `sim/src/react.blood` (reaction table), `sim/src/fx.blood` (effects particles), `sim/src/scene.blood` (diorama + presets), `sim/src/api.blood` (plain Blood API used by `app/`).
- Package: `sim/package.blood`. Build: `blood build --emit cdylib --target wasm32-unknown-unknown --release -o sim.wasm`.
- Grid: **80 × 56 × 80 = 358,400 cells**, one `u8` material id per cell, `y = 0` at the bottom, index `x + W * (y + H * z)`.
- Deterministic xorshift32 RNG seeded by `sim_init(seed)`; `sim_reset` clears the grid, tick and RNG so a replay is bit-identical.
- Sweep order is bottom-to-top, x fastest; a `moved` byte per cell prevents double moves in one tick.
- Per-cell `life` byte drives fire/steam/smoke lifetimes, the "leaves ash" flag and the gunpowder fuse.
- Scene exports: `scene_diorama(handle)` and `scene_preset(handle, preset)` (0 diorama, 1 volcano, 2 geyser, 3 glacier, 4 reactor, 5 chemistry).
- Effects exports: `fx_init`, `fx_reset`, `fx_update`, `fx_project`, `fx_explode`, `fx_particles_ptr`, `fx_frame_ptr`, `fx_stats_ptr`.

### ABI summary (full text in [ABI.md](ABI.md))

| Export | Purpose |
|---|---|
| `sim_root() -> u32` | Returns `0x454C454D` ("ELEM") as a keep-alive anchor. |
| `sim_init(seed) -> u64` | Creates an all-Air world in a `std.hot` box, returns its handle. |
| `sim_reset(handle)` | Clears every cell, tick and RNG. |
| `sim_step(handle, steps)` | Advances 1..8 ticks (clamped). |
| `sim_place(handle, x, y, z, mat, radius, mode) -> u32` | Sphere brush: 0 paint (skip Wall), 1 fill (Air only), 2 erase (never Wall). |
| `sim_place_box(handle, x0..z1, mat, mode) -> u32` | Inclusive box with the same modes. |
| `sim_raycast(handle, ox..dz, max_dist) -> u64` | Amanatides–Woo DDA; packs x, y, z, material, face (0..5), hit flag. |
| `sim_copy_grid(handle, ptr, len) -> u32` | Copies the grid into WASM linear memory; 0 if `len` is too small. |
| `sim_dims() -> u64` | `W | H<<16 | D<<32`. |
| `sim_count(handle, mat) -> u32` | Cell count for one material. |
| `sim_tick(handle) -> u64` | Current tick. |
| `sim_get_cell / sim_set_cell` | Direct cell access for tools and tests (255 out of bounds; set refuses Wall). |

`blood_alloc` / `blood_free` are emitted by Blood's runtime and used by `app/` for scratch buffers.

### Chemistry implemented in the tick

The simulation implements the **accurate chemistry** specified in [CHEMISTRY_ACCURATE.md](CHEMISTRY_ACCURATE.md): **108 materials (IDs 0–107)** and balanced reactions grouped into:

- **A1–A22 — combustion & explosions:** H₂/O₂/CH₄/CO/alcohol/gasoline/oil/wax/coal/charcoal/sulfur/magnesium + fire, gunpowder and TNT blasts, thermite → molten iron + slag, organic/polymer complete combustion → CO₂ + steam + ash, sugar/honey/syrup combustion, O₂ as accelerant, CO₂ smothering, water/ice/snow quenching.
- **B1–B30 — acid, bases, salts & gases:** HCl(aq) neutralisations (lye, KOH, limestone, quicklime, slaked lime, bleach, ammonia, iron, baking soda), milk curdling, vinegar/lemon + baking soda, bleach + ammonia → chloramine + lye, bleach + H₂O₂, H₂O₂ decomposition, HCl gas reactions, NH₄Cl thermal decomposition, sodium acetate + acid, chlorine + hydrogen, chlorine + sodium, CO₂ + slaked lime.
- **C1–C36 — metals, minerals, water & phase changes:** rusting, copper oxidation, alkali-metal + water, calcium/quicklime/slaked lime chain, saponification, lava + sand/water/ice/snow, molten iron quenching, clay/cement/brick/mud, snow/ice/wax/egg melting, sponge absorption/drying, soap/salt/sugar/honey dissolution, brine evaporation, caramelisation, seeds germination, plant/crystal growth, milk curdling.
- **Removed fake rules:** acid does not dissolve sand/stone/wood/metal/paper/food into smoke, acid + water stays acid, uranium is inert, lead is inert in lava, lye + water does not make soapy water, soapy water does not destroy oil, chlorine + ammonia does not make smoke.

The full tables, equations and honest simplifications are in [CHEMISTRY_ACCURATE.md](CHEMISTRY_ACCURATE.md). The earlier stylised catalogue in [CHEMISTRY.md](CHEMISTRY.md) is kept for history only.

## Blood app (`app/`)

Module map (interfaces in [APP_MODULES.md](APP_MODULES.md), host imports in [HOST_ABI.md](HOST_ABI.md)):

- `state.blood` — shared structs/constants (`App`, `Render`, `FxGpu`, `Ui`, `Audio`, `Game`, `CameraView`, `Selection`, event/action/key constants).
- `host.blood` — `extern service Host` declarations for every browser import.
- `materials.blood` — 108-material table (id, name, color, opacity, emissive, roughness, metalness, density, category, description) + `mat_fill_buffer` (12 floats per material for the GPU storage buffer).
- `shaders.blood` — raw WGSL strings: raymarch, bloom bright/blur/composite, post (ACES, vignette, grain), particle alpha/add passes.
- `render.blood` — WebGPU device setup, pipelines, bind groups, grid storage buffer upload, per-frame render passes, resize/adaptive render scale, profiles (desktop/mobile/low).
- `fx_gpu.blood` — particle storage buffer upload, explosion flash/trauma, particle passes.
- `ui.blood` — builds the 108-slot hotbar, category chips and reactions legend; mutates the static preset/help/boot/error overlays, toast and HUD stats/hover/selection/brush/pause/audio state.
- `audio.blood` — procedural WebAudio synthesis (pour, fire, explosion, UI clicks) into a per-frame PCM buffer.
- `game.blood` — free-fly camera, pointer-lock mouse look, touch stick/look/tap, brush strokes, hotkeys, presets, pause/reset, intro camera, selection raycast.
- `main.blood` — `app_boot`, `app_frame`, `app_event`, `app_photo_result`, `app_debug_json`, event binding, frame loop, HUD throttling, photo capture.

Exports of `app.wasm`: `memory`, `blood_alloc`, `blood_free`, `app_root`, `app_boot`, `app_frame`, `app_event`, `app_photo_result`, `app_debug_json`.

## Browser host shim (`web/host.js`)

- Loads `app.wasm` (which statically links the `elemental-sim` package; imports resolved from the `env` object), creates the WebGPU device/adapter, then calls `app_boot(seed, gpu_status)`. `web/public/sim.wasm` is not fetched at runtime — it is the standalone simulation artifact used by `tests/sim.test.mjs`, `scripts/test.mjs` and `scripts/perf.mjs`.
- Implements every `env` import: WebGPU handle tables (shader modules, bind group layouts, pipeline layouts, pipelines, bind groups, buffers, textures, views, samplers, encoders, passes), DOM handle table + mutations/measure/viewport, event listeners mapped to `app_event` kinds, WebAudio PCM output, timers, pointer lock, fullscreen/photo canvas readback.
- Runs the rAF loop (`app_frame`), forwards DOM events, and exposes `window.__elemental = { host: true, ready, errors, debug() }` for QA. `debug()` returns the JSON snapshot from `app_debug_json`.

## Build and test pipeline

```text
sim/src/*.blood --(blood build)--> sim/sim.wasm --(scripts/build-sim.mjs)--> web/public/sim.wasm
app/src/*.blood --(blood build)--> app/app.wasm --(scripts/build-app.mjs)--> web/public/app.wasm
web/index.html + web/host.js + web/src/ui/hud.css + web/public/app.wasm --(scripts/serve.mjs)--> http://127.0.0.1:4173
```

- `bun run build:sim` — `blood check`, release build, copy to `web/public/sim.wasm` (`--test` also runs `blood test`).
- `bun run build:app` — `blood check`, release build, copy to `web/public/app.wasm`.
- `bun run build` — both.
- `bun run dev` — zero-dependency static server for `web/` (correct `application/wasm` MIME, no-store cache).
- `bun run test` — ABI smoke + chemistry conformance suite (`scripts/test.mjs`, 146 checks).
- `bun tests/sim.test.mjs` — full ABI + chemistry conformance suite (146 checks).
- `bun tests/browser-smoke.mjs` — self-contained real-browser smoke (own Chrome + CDP, desktop + mobile, 39 checks).
- `bun run verify` — same as browser-smoke.
- `bun scripts/e2e.mjs` — attach to a running Chrome on CDP port 9333 (dev loop, 22 checks).
- `bun scripts/perf.mjs` — simulation + web benchmarks (raw wasm + Chrome/CDP).

## Project layout

```text
elemental-sandbox-3d/
  sim/                 Blood package: src/lib.blood, sim.blood, react.blood, fx.blood, scene.blood, api.blood, tests, sim.wasm
  app/                 Blood package: src/state.blood, host.blood, materials.blood, shaders.blood, render.blood,
                       fx_gpu.blood, ui.blood, audio.blood, game.blood, main.blood, app.wasm
  web/
    index.html         static DOM: HUD, overlays, touch controls (223 lines)
    host.js            thin browser host shim (596 lines)
    public/            app.wasm (served), sim.wasm (standalone sim for tests/benchmarks)
    src/ui/hud.css     presentation stylesheet (675 lines)
  scripts/             build-sim.mjs, build-app.mjs, serve.mjs, test.mjs, e2e.mjs, perf.mjs
  tests/               sim.test.mjs, browser-smoke.mjs
  docs/                ABI.md, HOST_ABI.md, APP_MODULES.md, CHEMISTRY_ACCURATE.md, CHEMISTRY.md, CONTRACTS.md,
                       REVIEW_RUBRIC.md, ARCHITECTURE.md, QA.md, PERFORMANCE.md, CREDITS.md, screenshots/
  README.md, LICENSE, .gitignore, package.json
```
