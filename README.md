# Elemental Sandbox 3D

**A first-person 3D falling-sand chemistry sandbox that runs in your browser.** Fly through an alchemist's glass tank with **WASD**, point at anything, and paint water, lava, acid, oil, mercury, gunpowder, TNT, thermite, sodium, hydrogen, oxygen and ~100 more materials — then watch them fall, flow, float, freeze, boil, dissolve, rust, curdle, caramelise and explode according to a real, balanced chemistry core.

- **Simulation:** written in [Blood](https://github.com/anomalyco/blood) and compiled to a zero-import WebAssembly module (`sim.wasm`).
- **Rendering:** a custom **WebGPU** voxel ray-marcher with soft shadows, ambient occlusion, emissive glow, HDR bloom, ACES tone mapping, vignette and film grain.
- **Shell:** plain JavaScript ES modules — no bundler, no framework, no runtime dependencies, no network assets.
- **108 materials** with real reactions: no invented products, no "acid turns sand into smoke". The rules are specified in [docs/CHEMISTRY_ACCURATE.md](docs/CHEMISTRY_ACCURATE.md).

![Elemental Sandbox 3D — desktop](docs/screenshots/desktop-1440x900.png)

## What it is

The classic 2D falling-sand toy (paint walls, mix sand, water, lava and reactive liquids) rebuilt as a 3D world you can walk around in:

- **80 × 56 × 80** voxel grid (358,400 cells) simulated on the CPU in WebAssembly, rendered on the GPU.
- **108 materials** (IDs 0–107) with distinct density, state and reactions — powders pile, liquids flow and swap by density, gases rise or sink, fire spreads, explosions chain, metals oxidise, acids neutralise bases, salts crystallise.
- **A hand-built alchemist-lab diorama** (glass tank, flasks, books, candles, crystals, plants, rune circle) plus scene presets — including a **Chemistry Lab** preset with 16 glass trays, one reaction each — that stage reactions for you.
- **Playable on PC and mobile:** keyboard + mouse with pointer lock on desktop; a virtual joystick, drag-to-look, tap-to-place and touch tool buttons on phones and tablets.
- **Lightweight:** the whole game is a few hundred KB of code plus a ~130 KB `sim.wasm`; nothing is downloaded at runtime.

## Live demo / run locally

The game is fully static. Serve the `web/` folder over HTTP (not `file://`, because ES modules and `fetch` need HTTP):

```bash
# 1. Build the simulation core (needs the Blood compiler 0.0.22 on PATH)
bun run build:sim        # blood check + blood test + release build -> web/public/sim.wasm

# 2. Serve the game
bun run dev              # http://127.0.0.1:4173
```

Open **http://127.0.0.1:4173** in a WebGPU-capable browser (Chrome, Edge or Opera 113+ on Windows/macOS/ChromeOS; recent Chrome on Android). A prebuilt `web/public/sim.wasm` is checked in, so step 1 is only needed after changing `sim/`.

Any static file server works as long as `.wasm` is served as `application/wasm`:

```bash
bun scripts/serve.mjs --port 8080
```

## Controls

### PC (keyboard + mouse)

| Input | Action |
|---|---|
| Click the scene | Capture the mouse (pointer lock) |
| **W A S D** | Fly forward / left / back / right |
| **Mouse** | Look around |
| **Space** / **C** (or Ctrl) | Rise / sink |
| **Shift** | Sprint |
| **Left click / hold** | Place the selected material at the crosshair |
| **Right click / hold** | Erase (Wall is indestructible) |
| **Mouse wheel** | Brush radius 0–5 |
| **1–9** | Quick-pick Sand, Water, Lava, Stone, Wood, Fire, Gunpowder, Acid, Ice |
| **[** / **]** | Cycle through all placeable materials |
| **R** | Reset the current preset |
| **P** | Pause / resume the simulation |
| **H** | Open / close the field guide |
| **M** | Toggle procedural sound |
| **Esc** | Release the mouse |

The HUD has a **dynamic hotbar with all 108 materials**, category chips (All / Powders / Liquids / Gases / Solids / Energy), a search box, preset buttons, and Reset, Pause, Audio, Photo (saves a PNG) and Help.

### Mobile (touch)

On phones and tablets (coarse pointer, narrow or short screens) the touch layer appears automatically:

| Input | Action |
|---|---|
| **Virtual stick** (bottom-left) | Move / strafe |
| **Drag on the scene** | Look around |
| **Tap the scene** | Place the selected material at the crosshair (or erase in erase mode) |
| **Erase** button | Toggle place / erase mode |
| **− / +** buttons | Shrink / grow the brush |
| **Hotbar, filters, search, presets and action buttons** | Tap, same as desktop |

Touch devices never request pointer lock. The renderer switches to a lighter mobile profile (lower DPR cap, reduced render scale, fewer shadow taps and bloom passes) and adapts resolution at runtime to hold frame rate.

## Materials & chemistry (108 materials)

The full catalogue — every material ID, formula/meaning, and every reaction with its balanced equation — lives in **[docs/CHEMISTRY_ACCURATE.md](docs/CHEMISTRY_ACCURATE.md)**. That document supersedes the earlier stylised list in `docs/CHEMISTRY.md`; where they differ, the accurate spec wins.

Highlights of the accurate chemistry:

- **Combustion & explosions (A1–A22):** H₂ + fire → steam; H₂ + O₂ + fire → steam explosion; CH₄ + fire → CO₂ + steam; CO + fire → CO₂; alcohol/gasoline/oil/wax + fire → CO₂ + steam; coal/charcoal + fire → CO₂ + ash; sulfur + fire → SO₂; magnesium + fire → MgO + bright fire; gunpowder + fire → N₂ + CO₂ + K₂S explosion; TNT + fire → N₂ + steam + CO + ash (large blast); thermite + fire → molten iron + slag; wood, paper, cloth, leaves, plant, flour, meat, bread, cheese, chocolate, butter, cooked egg, caramel, plastic and rubber + fire → CO₂ + steam + ash; sugar + fire → CO₂ + steam; honey/syrup + fire → CO₂ + steam + ash; oxygen makes fire live longer; CO₂ smothers fire; water/ice/snow quench fire to steam/water.
- **Acid, bases, salts & gases (B1–B30):** HCl(aq) + NaOH/KOH → salt + water; acid + limestone/quicklime/slaked lime → calcium chloride (+ CO₂ + water); acid + bleach → chlorine + water + salt; acid + ammonia → ammonium chloride; acid + iron → iron(II) chloride + hydrogen; acid + baking soda → salt + CO₂ + water; vinegar + baking soda → sodium acetate + CO₂ + water; lemon juice + 3 baking soda → sodium citrate + 3 CO₂ + 3 water; bleach + ammonia → chloramine + lye; bleach + H₂O₂ → salt + water + oxygen; H₂O₂ + heat → water + oxygen; HCl gas + water → acid, + ammonia → NH₄Cl, + lye/limestone/bleach/iron/baking soda/quicklime/slaked lime → the matching chlorides; NH₄Cl + heat → NH₃ + HCl; sodium acetate + acid → vinegar + salt; chlorine + hydrogen + fire → HCl; chlorine + sodium → salt; CO₂ + slaked lime → limestone + water.
- **Metals, minerals & phase changes (C1–C36):** iron + water + air → rust; copper + oxygen + heat → copper oxide; sodium/potassium + water → hydroxide + hydrogen + fire; calcium + water → slaked lime + hydrogen; quicklime + water → slaked lime + fire; lye/KOH + oil → soap + water; lava + sand → glass; lava + water/ice/snow → stone + steam/water; molten iron + water/ice → iron + steam; clay → brick/mud; cement + water → concrete; snow/ice/wax/egg + heat → water/liquid wax/cooked egg; sponge → wet sponge → sponge + steam; soap + water → soapy water; salt + water → brine; brine + heat → salt + steam; sugar/honey + water → syrup; sugar/honey/syrup + heat → caramel + steam; seeds + dirt + water → plant; plant/crystal + water → growth; milk + acid/vinegar/lemon → cheese + water.
- **Deliberately removed fake rules:** acid does not dissolve sand, stone, wood, metal, paper or food into smoke; acid + water stays acid; uranium is inert (no fake radioactive fire or transmutation); lead is inert in lava; lye + water does not make soapy water; soapy water does not destroy oil; chlorine + ammonia does not make smoke.

The single source of truth for IDs is [docs/ABI.md](docs/ABI.md) + [docs/CHEMISTRY_ACCURATE.md](docs/CHEMISTRY_ACCURATE.md); the shared palette/description table is `web/src/scene/materials.js`.

## Architecture

```text
┌──────────────────────────────┐      ┌──────────────────────────────┐      ┌──────────────────────────────┐
│  Blood WASM core (sim.wasm)  │      │   WebGPU renderer            │      │   JS shell / gameplay / HUD  │
│  80×56×80 u8 grid, 108 mats  │      │   raymarch.wgsl + post.js    │      │   main.js, game.js, ui/      │
│  sim_step / sim_place /      │ ───▶ │   grid texture → DDA voxels  │ ───▶ │   camera, brush, presets,    │
│  sim_raycast / sim_copy_grid │      │   shadows, AO, bloom, ACES   │      │   touch controls, HUD bridge │
└──────────────────────────────┘      └──────────────────────────────┘      └──────────────────────────────┘
        zero host imports                  WebGPU only, no libraries            native ES modules, no bundler
```

Each frame the shell calls `sim.step(1)`, copies the grid out of WASM memory with `sim_copy_grid`, uploads it to a GPU texture, lets the game update the camera/brush, and renders. Player input goes the other way: `game.js` raycasts with `sim_raycast` and writes with `sim_place` / `sim_place_box`.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full data-flow diagram, the ABI summary and the module map, and [docs/ABI.md](docs/ABI.md) for the exact ABI contract.

### Building `sim.wasm` with Blood 0.0.22

```bash
cd sim
blood check
blood test
blood build --emit cdylib --target wasm32-unknown-unknown --release -o sim.wasm
```

`bun run build:sim` runs those three commands and copies `sim/sim.wasm` to `web/public/sim.wasm`. The module has **zero imports** (no WASI, no host functions, no threads) and exports the functions listed in `docs/ABI.md` plus Blood's `blood_alloc` / `blood_free`.

## Tests

```bash
bun tests/sim.test.mjs       # ABI + accurate-chemistry conformance tests against sim.wasm
bun run test                 # shell smoke tests (scripts/test.mjs)
bun tests/browser-smoke.mjs  # real-browser smoke: desktop + mobile emulation (direct Chrome + CDP)
bun run verify               # end-to-end browser verification (scripts/verify.mjs)
```

- **`tests/sim.test.mjs`** loads `sim.wasm` directly, asserts zero imports and every ABI export, then checks dimensions, `sim_root`, brush modes (paint / fill / erase / Wall protection), box fills, raycast hit/miss/face/inside-origin/max-distance, bounds, `sim_copy_grid`, tick clamping, determinism (including reset replay and `step(4)×10 == step(1)×40`), that **all 108 material IDs (0–107)** can be placed and read back through every entry point, every accurate reaction A1–A22, B1–B30 and C1–C36 with hand-built sealed cells and product assertions, negative tests that the removed fake rules do **not** happen, and a busy mixed-grid performance benchmark.
- **`tests/browser-smoke.mjs`** starts its own static server on a random port, launches its own headed Chrome (or Edge) with remote debugging and WebGPU enabled, and drives it over the Chrome DevTools Protocol — no Playwright, no Puppeteer, no agent-browser daemon. It waits for `window.__elemental.ready`, verifies the WebGPU backend, checks for console/page errors, takes desktop (1440×900, 1024×768) and mobile (390×844 portrait, 844×390 landscape) screenshots, and exercises WASD, click-to-place, the dynamic 108-slot hotbar (search, category chips, new IDs 96–107), presets (Volcano, Chemistry Lab), pause, reset, help, touch joystick, tap-to-place, erase toggle and brush +/−. It writes `qa-output/browser-smoke.json`, `qa-output/browser-smoke.md` and the screenshots, then closes its browser and server.

Latest results are recorded in [docs/QA.md](docs/QA.md).

## Performance

- Simulation: `sim_step(1)` on the full 80×56×80 grid with a busy mixed scene (core + accurate-chemistry materials) averages **~3–5 ms per tick** in Bun on the dev machine — inside the ~8 ms target in `docs/ABI.md`.
- Rendering: the WebGPU ray-marcher runs at 1080p on a desktop GPU with an adaptive render scale; the mobile profile lowers DPR, render scale, shadow taps and bloom passes. The HUD shows live FPS, particle count, tick and frame time.
- Memory: the grid is 358,400 bytes; the WASM module is ~130 KB.

## Browser support

- **WebGPU is required.** Chrome / Edge / Opera 113+ on Windows, macOS and ChromeOS; recent Chrome on Android. Safari 26+ and Firefox with WebGPU enabled may work but are not the primary targets.
- If WebGPU is unavailable the app shows a clear error panel with the reason and a Reload button instead of a blank canvas.
- On Linux or older builds, launch the browser with `--enable-unsafe-webgpu` (and check `chrome://gpu`).
- Mobile: touch controls appear automatically on coarse-pointer or narrow/short screens; a phone in landscape (844×390) is supported.

## Project layout

```text
elemental-sandbox-3d/
  sim/                 Blood package: src/lib.blood, src/sim.blood, src/react.blood, tests, sim.wasm
  web/
    index.html         HUD, overlays, touch controls
    public/sim.wasm    built simulation core served to the browser
    src/
      main.js          boot + frame loop + window.__elemental QA hook
      sim.js           WASM loader / wrapper
      render/          renderer.js, shaders/raymarch.js, shaders/post.js
      scene/           materials.js (108-material table), diorama.js
      game/            game.js, camera.js, presets.js, audio.js, sim-adapter.js
      ui/              bridge.js, shell.js, hotbar.js, hud.css
  scripts/             build-sim.mjs, serve.mjs, test.mjs, verify.mjs
  tests/               sim.test.mjs, browser-smoke.mjs
  docs/                ABI.md, CHEMISTRY_ACCURATE.md, CHEMISTRY.md, CONTRACTS.md, REVIEW_RUBRIC.md,
                       ARCHITECTURE.md, QA.md, CREDITS.md, screenshots/
  README.md, LICENSE, .gitignore, package.json
```

## Screenshots

| Desktop 1440×900 | Chemistry Lab preset |
|---|---|
| ![Desktop](docs/screenshots/desktop-1440x900.png) | ![Chemistry Lab](docs/screenshots/desktop-chemistry-1440x900.png) |

| Narrow 1024×768 | Mobile portrait 390×844 | Mobile landscape 844×390 |
|---|---|---|
| ![Narrow](docs/screenshots/desktop-1024x768.png) | ![Mobile portrait](docs/screenshots/mobile-portrait-390x844.png) | ![Mobile landscape](docs/screenshots/mobile-landscape-844x390.png) |

## Credits & license

Created by **Gohans1**. MIT licensed — see [LICENSE](LICENSE). Built with [Blood](https://github.com/anomalyco/blood), WebGPU/WGSL and the Web Audio API. All art, shaders, sounds and scenes are generated in code; no third-party assets. See [docs/CREDITS.md](docs/CREDITS.md).
