# Architecture

Elemental Sandbox 3D is three layers with one contract between each pair:

1. **Simulation core** — Blood (`sim/`) compiled to `sim.wasm` (WebAssembly, zero host imports).
2. **Renderer** — WebGPU fullscreen ray-marcher + HDR post stack (`web/src/render/`).
3. **Shell, gameplay and HUD** — plain ES modules (`web/src/main.js`, `game/`, `scene/`, `ui/`).

No bundler, no runtime dependencies, no network assets. The browser loads `web/index.html` and native ES modules directly.

## Data flow

```mermaid
flowchart LR
  subgraph Input["Player input"]
    KB["Keyboard / mouse<br/>WASD, Space, C, Shift, LMB, RMB, wheel, 1-9, R, P, H"]
    TC["Touch<br/>#touch-stick, canvas drag/tap, Erase, brush +/-"]
    HUD["HUD buttons<br/>hotbar, presets, reset, pause, audio, photo, help"]
  end

  subgraph Core["Blood WASM core (sim.wasm)"]
    SIM["sim_step / sim_place / sim_place_box<br/>sim_raycast / sim_copy_grid"]
    GRID[("grid: 80 x 56 x 80 u8<br/>x + W*(y + H*z)")]
  end

  subgraph Shell["JS shell (web/src)"]
    WRAP["sim.js<br/>WASM wrapper"]
    GAME["game.js<br/>camera, brush, presets, SFX"]
    MAIN["main.js<br/>boot + frame loop"]
    BRIDGE["ui/bridge.js<br/>HUD events"]
  end

  subgraph GPU["WebGPU renderer (renderer.js)"]
    TEX["grid texture<br/>(r8uint 3D)"]
    RM["raymarch.wgsl<br/>DDA voxels, lighting, shadows, AO, emissive"]
    POST["post.js<br/>bloom, ACES, vignette, grain"]
    CANVAS["canvas"]
  end

  KB --> GAME
  TC --> GAME
  HUD --> BRIDGE --> GAME
  GAME -- "raycast + place/erase" --> WRAP
  WRAP --> SIM
  SIM <--> GRID
  MAIN -- "sim.step(1) each frame" --> WRAP
  MAIN -- "sim.copyGrid()" --> WRAP
  WRAP -- "Uint8Array view" --> TEX
  TEX --> RM --> POST --> CANVAS
  GAME -- "camera + selection" --> RM
  MAIN -- "setStats / setHover / setPaused" --> BRIDGE
```

### One frame

```text
requestAnimationFrame(now)
  dt = clamp(now - last, 0, 50 ms)
  if (!game.paused) sim.step(1)            // one cellular-automaton tick in WASM
  renderer.updateGrid(sim.copyGrid())      // copy grid bytes into WASM scratch, upload to GPU texture
  game.update(dt)                          // camera integration, raycast, brush strokes, SFX
  renderer.render(game.camera, game.selection, now / 1000)
  every 0.2 s: ui.setStats({ fps, particles, tick, frameMs }), ui.setHover(...)
```

The grid never leaves WASM memory as a JS array: `sim_copy_grid` writes it into a scratch buffer allocated once with `blood_alloc`, and the renderer uploads that `Uint8Array` view to a GPU texture.

## Simulation core (Blood)

- Source: `sim/src/lib.blood` (world struct, ABI exports, brushes, DDA raycast) and `sim/src/sim.blood` (the tick: powders, liquids, gases, fire, explosions, reactions).
- Package: `sim/package.blood`. Build: `blood build --emit cdylib --target wasm32-unknown-unknown --release -o sim.wasm`.
- Grid: **80 × 56 × 80 = 358,400 cells**, one `u8` material id per cell, `y = 0` at the bottom, index `x + W * (y + H * z)`.
- Deterministic xorshift32 RNG seeded by `sim_init(seed)`; `sim_reset` clears the grid, tick and RNG so a replay is bit-identical.
- Sweep order is bottom-to-top, x fastest; a `moved` byte per cell prevents double moves in one tick.
- Per-cell `life` byte drives fire/steam/smoke lifetimes, the "leaves ash" flag and the gunpowder fuse.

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

`blood_alloc` / `blood_free` are emitted by Blood's runtime and used by `web/src/sim.js` for the grid scratch buffer.

### Chemistry implemented in the tick

The simulation implements the **accurate chemistry** specified in [CHEMISTRY_ACCURATE.md](CHEMISTRY_ACCURATE.md): **108 materials (IDs 0–107)** and balanced reactions grouped into:

- **A1–A22 — combustion & explosions:** H₂/O₂/CH₄/CO/alcohol/gasoline/oil/wax/coal/charcoal/sulfur/magnesium + fire, gunpowder and TNT blasts, thermite → molten iron + slag, organic/polymer complete combustion → CO₂ + steam + ash, sugar/honey/syrup combustion, O₂ as accelerant, CO₂ smothering, water/ice/snow quenching.
- **B1–B30 — acid, bases, salts & gases:** HCl(aq) neutralisations (lye, KOH, limestone, quicklime, slaked lime, bleach, ammonia, iron, baking soda), milk curdling, vinegar/lemon + baking soda, bleach + ammonia → chloramine + lye, bleach + H₂O₂, H₂O₂ decomposition, HCl gas reactions, NH₄Cl thermal decomposition, sodium acetate + acid, chlorine + hydrogen, chlorine + sodium, CO₂ + slaked lime.
- **C1–C36 — metals, minerals, water & phase changes:** rusting, copper oxidation, alkali-metal + water, calcium/quicklime/slaked lime chain, saponification, lava + sand/water/ice/snow, molten iron quenching, clay/cement/brick/mud, snow/ice/wax/egg melting, sponge absorption/drying, soap/salt/sugar/honey dissolution, brine evaporation, caramelisation, seeds germination, plant/crystal growth, milk curdling.
- **Removed fake rules:** acid does not dissolve sand/stone/wood/metal/paper/food into smoke, acid + water stays acid, uranium is inert, lead is inert in lava, lye + water does not make soapy water, soapy water does not destroy oil, chlorine + ammonia does not make smoke.

The full tables, equations and honest simplifications (air as an O₂-containing atmosphere, "packet" cells, Salt as NaCl/KCl, etc.) are in [CHEMISTRY_ACCURATE.md](CHEMISTRY_ACCURATE.md). The earlier stylised catalogue in [CHEMISTRY.md](CHEMISTRY.md) is kept for history only.

## Renderer (WebGPU)

- `Renderer.create(canvas, MATERIALS)` requests a high-performance adapter, throws a clear error when WebGPU is missing, and builds the pipelines once.
- The grid is uploaded as a 3D `r8uint` texture; materials are a 12-float storage buffer built from `web/src/scene/materials.js` (albedo, opacity, emissive, roughness, metalness, density, category).
- `raymarch.wgsl` marches the voxel grid per pixel with DDA, shades with sun + sky light, soft shadows, ambient occlusion, emissive glow and water/glass transparency; the selection brush is drawn as a highlight.
- `post.js` runs HDR bloom, ACES tone mapping, vignette and film grain.
- Render profiles: `desktop` (DPR ≤ 2, 3 shadow taps, 2 bloom passes), `mobile` (DPR ≤ 1.5, 0.65 initial scale, 1 tap, 1 bloom pass), `low` (software adapters). Render scale adapts at runtime to hold frame rate.
- `getStats()` returns `{ fps, frameMs, gpu, backend, width, height, ... }`; `backend` is `"webgpu"`.

## Shell, gameplay and HUD

- `web/src/main.js` boots Sim → Renderer → diorama → Game, shows the loading overlay and the error panel, runs the frame loop and exposes `window.__elemental = { sim, renderer, game, ready, fps, frameMs, errors, ... }` for QA.
- `web/src/game/game.js` owns the free-fly camera, pointer-lock mouse look, touch look/tap, brush strokes, hotkeys, presets, pause/reset and procedural WebAudio SFX. On coarse pointers it never requests pointer lock; it uses the virtual stick and tap-to-place/erase instead.
- `web/src/scene/diorama.js` stamps the alchemist-lab diorama (glass tank, vessels, books, candles, crystals, plants, rune circle) through the same brush ABI.
- `web/src/game/presets.js` builds the scene presets (Alchemist Lab, Volcano, Geyser, Glacier, Reactor, and more) on top of the diorama.
- `web/src/ui/bridge.js` is the stable HUD event bridge (`select`, `preset`, `action`); `ui/shell.js` handles boot overlay, help overlay, error panel and PNG photo export.

## Build and test pipeline

```text
sim/src/*.blood --(blood build)--> sim/sim.wasm --(scripts/build-sim.mjs)--> web/public/sim.wasm
web/index.html + web/src/**  --(scripts/serve.mjs)--> http://127.0.0.1:4173
```

- `bun run build:sim` — `blood check`, `blood test`, release build, copy to `web/public/sim.wasm`.
- `bun run dev` — zero-dependency static server for `web/` (correct `application/wasm` MIME, no-store cache).
- `bun run test` — shell smoke tests (`scripts/test.mjs`).
- `bun tests/sim.test.mjs` — full ABI + chemistry conformance suite (47 tests).
- `bun tests/browser-smoke.mjs` — real-browser smoke test with agent-browser (desktop + mobile emulation).
- `bun run verify` — end-to-end browser verification (`scripts/verify.mjs`).

## Project layout

```text
elemental-sandbox-3d/
  sim/                 Blood package: src/lib.blood, src/sim.blood, package.blood, sim.wasm
  web/
    index.html         HUD, overlays, touch controls
    public/sim.wasm    built simulation core served to the browser
    src/
      main.js          boot + frame loop + window.__elemental
      sim.js           WASM loader/wrapper
      render/          renderer.js, shaders/raymarch.js, shaders/post.js
      scene/           materials.js (shared table), diorama.js
      game/            game.js, camera.js, presets.js, audio.js, sim-adapter.js
      ui/              bridge.js, shell.js, hud.css
  scripts/             build-sim.mjs, serve.mjs, test.mjs, verify.mjs
  tests/               sim.test.mjs, browser-smoke.mjs
  docs/                ABI.md, CONTRACTS.md, REVIEW_RUBRIC.md, ARCHITECTURE.md, QA.md, CREDITS.md, screenshots/
  README.md, LICENSE, .gitignore, package.json
```
