# Elemental Sandbox 3D

**A first-person 3D falling-sand chemistry sandbox that runs in your browser.** Fly through an alchemist's glass tank with **WASD**, point at anything, and paint water, lava, acid, oil, mercury, gunpowder, TNT, thermite, sodium, hydrogen, oxygen and ~100 more materials — then watch them fall, flow, float, freeze, boil, dissolve, rust, curdle, caramelise and explode according to a real, balanced chemistry core.

- **100% Blood app + simulation:** every piece of logic — simulation, chemistry, effects, scene/presets, material table, WGSL shaders, WebGPU command encoding, HUD state/DOM mutations, input, camera, game loop and audio synthesis — is written in [Blood](https://github.com/anomalyco/blood) and compiled to WebAssembly (`app.wasm`, which statically links the `sim` package; `sim.wasm` is the standalone simulation artifact for tests and benchmarks). JavaScript is reduced to a thin browser host shim (`web/host.js`, 612 lines) that only forwards WebGPU/DOM/WebAudio/rAF calls.
- **Rendering:** a custom **WebGPU** voxel ray-marcher with soft shadows, ambient occlusion, emissive glow, HDR bloom, ACES tone mapping, vignette and film grain.
- **No bundler, no framework, no runtime dependencies, no network assets.**
- **108 materials** with real reactions: no invented products, no "acid turns sand into smoke". The rules are specified in [docs/CHEMISTRY_ACCURATE.md](docs/CHEMISTRY_ACCURATE.md).

![Elemental Sandbox 3D — desktop](docs/screenshots/desktop-1440x900.png)

## What it is

The classic 2D falling-sand toy (paint walls, mix sand, water, lava and reactive liquids) rebuilt as a 3D world you can walk around in:

- **80 × 56 × 80** voxel grid (358,400 cells) simulated on the CPU in WebAssembly, rendered on the GPU.
- **108 materials** (IDs 0–107) with distinct density, state and reactions — powders pile, liquids flow and swap by density, gases rise or sink, fire spreads, explosions chain, metals oxidise, acids neutralise bases, salts crystallise.
- **A hand-built alchemist-lab diorama** (glass tank, flasks, books, candles, crystals, plants, rune circle) plus scene presets — including a **Chemistry Lab** preset with 16 glass trays, one reaction each — that stage reactions for you.
- **Playable on PC and mobile:** keyboard + mouse with pointer lock on desktop; a virtual joystick, drag-to-look, tap-to-place and touch tool buttons on phones and tablets.
- **Lightweight:** `app.wasm` (~456 KB, includes the simulation) + `host.js` (~28 KB); nothing is downloaded at runtime.

## Live demo / run locally

The game is fully static. Serve the `web/` folder over HTTP (not `file://`, because ES modules and `fetch` need HTTP):

```bash
# 1. Build the simulation core and the app (needs the Blood compiler 0.0.22 on PATH)
bun run build            # build:sim + build:app -> web/public/sim.wasm, web/public/app.wasm

# 2. Serve the game
bun run dev              # http://127.0.0.1:4173
```

Open **http://127.0.0.1:4173** in a WebGPU-capable browser (Chrome, Edge or Opera 113+ on Windows/macOS/ChromeOS; recent Chrome on Android). Prebuilt `web/public/app.wasm` (and `web/public/sim.wasm` for tests/benchmarks) is checked in, so step 1 is only needed after changing `sim/` or `app/`.

Any static file server works as long as `.wasm` is served as `application/wasm`:

```bash
bun scripts/serve.mjs --port 8080
```

## Controls

### PC (keyboard + mouse)

- **Click the scene** — capture the mouse (pointer lock)
- **W A S D** — fly forward / left / back / right
- **Mouse** — look around
- **Space / C** (or Ctrl) — rise / sink
- **Shift** — sprint
- **Left click / hold** — place the selected material at the crosshair
- **Right click / hold** — erase (Wall is indestructible)
- **Mouse wheel** — brush radius 0–5
- **1–9** — quick-pick Sand, Water, Lava, Stone, Wood, Fire, Gunpowder, Acid, Ice
- **[ / ]** — cycle through all placeable materials
- **R** — reset the current preset
- **P** — pause / resume the simulation
- **H** — open / close the field guide
- **M** — toggle procedural sound
- **Esc** — release the mouse / close the field guide

The HUD has a **dynamic hotbar with all 108 materials**, category chips (All / Powders / Liquids / Gases / Solids / Energy), a search box, preset buttons, and Reset, Pause, Audio, Photo (saves a PNG) and Help.

### Mobile (touch)

On phones and tablets (coarse pointer, narrow or short screens) the touch layer appears automatically:

- **Virtual stick** (bottom-left) — move / strafe
- **Drag on the scene** — look around
- **Tap the scene** — place the selected material at the crosshair (or erase in erase mode)
- **Erase** button — toggle place / erase mode
- **− / +** buttons — shrink / grow the brush
- **Hotbar, filters, search, presets and action buttons** — tap, same as desktop

Touch devices never request pointer lock. The app switches to a lighter mobile profile (lower DPR cap, reduced render scale, fewer shadow taps and bloom passes) and adapts resolution at runtime to hold frame rate.

## Materials & chemistry (108 materials)

The full catalogue — every material ID, formula/meaning, and every reaction with its balanced equation — lives in **[docs/CHEMISTRY_ACCURATE.md](docs/CHEMISTRY_ACCURATE.md)**. That document supersedes the earlier stylised list in `docs/CHEMISTRY.md`; where they differ, the accurate spec wins.

Highlights of the accurate chemistry:

- **Combustion & explosions (A1–A22):** H₂ + fire → steam; H₂ + O₂ + fire → steam explosion; CH₄ + fire → CO₂ + steam; CO + fire → CO₂; alcohol/gasoline/oil/wax + fire → CO₂ + steam; coal/charcoal + fire → CO₂ + ash; sulfur + fire → SO₂; magnesium + fire → MgO + bright fire; gunpowder + fire → N₂ + CO₂ + K₂S explosion; TNT + fire → N₂ + steam + CO + ash (large blast); thermite + fire → molten iron + slag; wood, paper, cloth, leaves, plant, flour, meat, bread, cheese, chocolate, butter, cooked egg, caramel, plastic and rubber + fire → CO₂ + steam + ash; sugar + fire → CO₂ + steam; honey/syrup + fire → CO₂ + steam + ash; oxygen makes fire live longer; CO₂ smothers fire; water/ice/snow quench fire to steam/water.
- **Acid, bases, salts & gases (B1–B30):** HCl(aq) + NaOH/KOH → salt + water; acid + limestone/quicklime/slaked lime → calcium chloride (+ CO₂ + water); acid + bleach → chlorine + water + salt; acid + ammonia → ammonium chloride; acid + iron → iron(II) chloride + hydrogen; acid + baking soda → salt + CO₂ + water; vinegar + baking soda → sodium acetate + CO₂ + water; lemon juice + 3 baking soda → sodium citrate + 3 CO₂ + 3 water; bleach + ammonia → chloramine + lye; bleach + H₂O₂ → salt + water + oxygen; H₂O₂ + heat → water + oxygen; HCl gas + water → acid, + ammonia → NH₄Cl, + lye/limestone/bleach/iron/baking soda/quicklime/slaked lime → the matching chlorides; NH₄Cl + heat → NH₃ + HCl; sodium acetate + acid → vinegar + salt; chlorine + hydrogen + fire → HCl; chlorine + sodium → salt; CO₂ + slaked lime → limestone + water.
- **Metals, minerals & phase changes (C1–C36):** iron + water + air → rust; copper + oxygen + heat → copper oxide; sodium/potassium + water → hydroxide + hydrogen + fire; calcium + water → slaked lime + hydrogen; quicklime + water → slaked lime + fire; lye/KOH + oil → soap + water; lava + sand → glass; lava + water/ice/snow → stone + steam/water; molten iron + water/ice → iron + steam; clay → brick/mud; cement + water → concrete; snow/ice/wax/egg + heat → water/liquid wax/cooked egg; sponge → wet sponge → sponge + steam; soap + water → soapy water; salt + water → brine; brine + heat → salt + steam; sugar/honey + water → syrup; sugar/honey/syrup + heat → caramel + steam; seeds + dirt + water → plant; plant/crystal + water → growth; milk + acid/vinegar/lemon → cheese + water.
- **Deliberately removed fake rules:** acid does not dissolve sand, stone, wood, metal, paper or food into smoke; acid + water stays acid; uranium is inert (no fake radioactive fire or transmutation); lead is inert in lava; lye + water does not make soapy water; soapy water does not destroy oil; chlorine + ammonia does not make smoke.

The single source of truth for IDs is [docs/ABI.md](docs/ABI.md) + [docs/CHEMISTRY_ACCURATE.md](docs/CHEMISTRY_ACCURATE.md); the shared palette/description table is `app/src/materials.blood`.

## Architecture

```text
┌──────────────────────────────┐      ┌──────────────────────────────┐      ┌──────────────────────────────┐
│  Blood sim (sim.wasm)        │      │  Blood app (app.wasm)        │      │  Browser host (host.js)      │
│  80×56×80 u8 grid, 108 mats  │      │  render, fx_gpu, ui, audio,  │      │  WebGPU executor, DOM bridge,│
│  sim_step / sim_place /      │◄────►│  game, main, materials,      │◄────►│  WebAudio PCM, rAF, events,  │
│  sim_raycast / scene_preset  │      │  shaders (WGSL strings)      │      │  wasm loader (612 lines JS)  │
└──────────────────────────────┘      └──────────────────────────────┘      └──────────────────────────────┘
        zero host imports                  extern service Host                  thin shim only
```

Each frame `host.js` calls `app_frame(handle, now_ms)`; the Blood app advances the simulation (statically linked `elemental-sim` package), copies the grid slice into its own buffer, encodes the WebGPU render passes (raymarch, bloom, composite, post, particles), updates the camera/brush/HUD and synthesizes audio into a PCM buffer. Player input goes the other way: DOM events are forwarded to `app_event`, and the Blood game module raycasts with `sim_raycast` and writes with `sim_place`.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full data-flow diagram, the ABI summary and the module map, [docs/ABI.md](docs/ABI.md) for the simulation ABI, [docs/HOST_ABI.md](docs/HOST_ABI.md) for the host imports, and [docs/APP_MODULES.md](docs/APP_MODULES.md) for the Blood app module interfaces.

### Building with Blood 0.0.22

```bash
# simulation core
cd sim
blood check
blood test
blood build --emit cdylib --target wasm32-unknown-unknown --release -o sim.wasm

# app (depends on ../sim)
cd ../app
blood check
blood build --emit cdylib --target wasm32-unknown-unknown --release -o app.wasm
```

`bun run build` runs both and copies the artifacts to `web/public/`. `sim.wasm` has **zero imports**; `app.wasm` imports only the browser host functions listed in `docs/HOST_ABI.md`.

## Tests

```bash
bun tests/sim.test.mjs       # ABI + accurate-chemistry conformance tests against sim.wasm (146 checks)
bun run test                 # ABI smoke + chemistry suite (scripts/test.mjs)
bun tests/browser-smoke.mjs  # self-contained real-browser smoke: desktop + mobile (own Chrome + CDP)
bun run verify               # same as browser-smoke
bun scripts/e2e.mjs          # attach to a running Chrome on CDP port 9333 (dev loop)
```

- **`tests/sim.test.mjs`** loads `sim.wasm` directly, asserts zero imports and every ABI export, then checks dimensions, `sim_root`, brush modes (paint / fill / erase / Wall protection), box fills, raycast hit/miss/face/inside-origin/max-distance, bounds, `sim_copy_grid`, tick clamping, determinism, that **all 108 material IDs (0–107)** can be placed and read back through every entry point, every accurate reaction A1–A22, B1–B30 and C1–C36 with hand-built sealed cells and product assertions, negative tests that the removed fake rules do **not** happen, and a busy mixed-grid performance benchmark.
- **`tests/browser-smoke.mjs`** starts its own static server on a random port, launches its own headed Chrome (or Edge) with remote debugging and WebGPU enabled, and drives it over the Chrome DevTools Protocol — no Playwright, no Puppeteer, no agent-browser daemon. It waits for `window.__elemental.ready`, verifies the WebGPU backend, checks for console/page errors, takes desktop (1440×900, 1024×768) and mobile (390×844 portrait, 844×390 landscape) screenshots, and exercises hotbar selection, keys, presets, pause/resume, audio toggle, search, category chips, help, pointer lock, mouse look, WASD, place/erase, brush wheel, photo export, touch joystick, touch look, tap-to-place and erase toggle. It writes `qa-output/browser-smoke.json`, `qa-output/browser-smoke.md` and the screenshots, then closes its browser and server.
- **Blood unit tests** live in `sim/src/*_tests.blood` and run with `blood test --engine vm` in `sim/` (91 tests).

Latest results are recorded in [docs/QA.md](docs/QA.md).

## Performance

Measured with `bun scripts/perf.mjs --quick` on the dev machine (Windows, NVIDIA Ampere, Chrome headed):

- Simulation: `sim_step(1)` on the diorama averages **~0.9 ms** per tick; the shipped presets ~0.9–1.1 ms; a worst-case busy 107-material grid ~11.4 ms.
- Rendering: 1440×900 desktop **~57 fps** (frame mean 17.6 ms), 1920×1080 **~57 fps** (17.6 ms), Chemistry Lab preset at 1080p **~57 fps**; mobile profile (844×390 and 390×844) **~56–57 fps**.
- Memory: the grid is 358,400 bytes; `app.wasm` ~456 KB (includes the simulation), `sim.wasm` ~217 KB (standalone test/benchmark artifact), `host.js` ~28 KB.

Full numbers and methodology: [docs/PERFORMANCE.md](docs/PERFORMANCE.md).

## Browser support

- **WebGPU is required.** Chrome / Edge / Opera 113+ on Windows, macOS and ChromeOS; recent Chrome on Android. Safari 26+ and Firefox with WebGPU enabled may work but are not the primary targets.
- If WebGPU is unavailable the app shows a clear error panel with the reason and a Reload button instead of a blank canvas.
- On Linux or older builds, launch the browser with `--enable-unsafe-webgpu` (and check `chrome://gpu`).
- Mobile: touch controls appear automatically on coarse-pointer or narrow/short screens; a phone in landscape (844×390) is supported.

## Project layout

```text
elemental-sandbox-3d/
  sim/                 Blood package: src/lib.blood, sim.blood, react.blood, fx.blood, scene.blood, api.blood, tests, sim.wasm
  app/                 Blood package: src/state.blood, host.blood, materials.blood, shaders.blood, render.blood,
                       fx_gpu.blood, ui.blood, audio.blood, game.blood, main.blood, app.wasm
  web/
    index.html         static DOM: HUD, overlays, touch controls (223 lines)
    host.js            thin browser host shim: WebGPU executor, DOM bridge, WebAudio PCM, rAF, events (612 lines)
    public/            app.wasm (served to the browser), sim.wasm (standalone sim for tests/benchmarks)
    src/ui/hud.css     presentation stylesheet (675 lines)
  scripts/             build-sim.mjs, build-app.mjs, serve.mjs, test.mjs, e2e.mjs, perf.mjs
  tests/               sim.test.mjs, browser-smoke.mjs
  docs/                ABI.md, HOST_ABI.md, APP_MODULES.md, CHEMISTRY_ACCURATE.md, CHEMISTRY.md, CONTRACTS.md,
                       REVIEW_RUBRIC.md, ARCHITECTURE.md, QA.md, PERFORMANCE.md, CREDITS.md, screenshots/
  README.md, LICENSE, .gitignore, package.json
```

## Screenshots

Desktop 1440×900: ![Desktop](docs/screenshots/desktop-1440x900.png)

Chemistry Lab preset: ![Chemistry Lab](docs/screenshots/desktop-chemistry-1440x900.png)

Narrow 1024×768: ![Narrow](docs/screenshots/desktop-1024x768.png)

Mobile portrait 390×844: ![Mobile portrait](docs/screenshots/mobile-portrait-390x844.png)

Mobile landscape 844×390: ![Mobile landscape](docs/screenshots/mobile-landscape-844x390.png)

## Credits & license

Created by **Gohans1**. MIT licensed — see [LICENSE](LICENSE). Built with [Blood](https://github.com/anomalyco/blood), WebGPU/WGSL and the Web Audio API. All art, shaders, sounds and scenes are generated in code; no third-party assets. See [docs/CREDITS.md](docs/CREDITS.md).
