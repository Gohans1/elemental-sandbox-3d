# Scene lane — materials, diorama wrapper, dev preview

Owns `web/src/scene/**`. The Alchemist Lab diorama and all six presets are stamped by **Blood** (`scene_diorama`, `scene_preset` in `docs/ABI.md`). JS keeps only the material table, layout constants, thin calls into the WASM exports and a dev preview tool — no grid-stamping logic lives here.

## Files

- `materials.js` — shared 108-material table (IDs 0–21 fixed by `docs/ABI.md`, 22–95 by `docs/CHEMISTRY.md`, 96–107 by `docs/CHEMISTRY_ACCURATE.md`; descriptions and reactions follow the accurate chemistry spec). `MAT` has all 108 keys (`MAT.HYDROGEN = 22` … `MAT.SYRUP = 95`, `MAT.CARBON_MONOXIDE = 96` … `MAT.SODIUM_CITRATE = 107`), `MATERIALS.length === 108`, `materialBufferFloats()` is `108 * 12` floats. Scene lane tuned three colours of the original 22: Stone cooler (`[92,98,106]`), Wood warmer (`[134,82,42]`), Metal brass (`[190,158,100]`).
- `diorama.js` — exports `DIORAMA_SPEC` (canonical 80×56×80 layout + play volume `x 10..69, y 2..48, z 10..69`), `readDims(sim)` and `buildDiorama(sim)`. `buildDiorama` calls Blood's `scene_diorama(handle)` (via `sim.sceneDiorama()` or raw `sim.exports.scene_diorama`) and returns the non-Air cell count reported by Blood.
- `diorama.test.mjs` — wrapper tests with fakes + real `sim.wasm` integration tests (skipped automatically until the wasm exports `scene_diorama`/`scene_preset`): count consistency, clear play volume, floor, glass walls, open front, rune circle, sealed decor liquids, 32-tick inertness, reset behaviour and six distinct presets.
- `materials.test.mjs` — 108 entries, IDs vs indices, `MAT` keys, row-for-row parity with the two chemistry docs, accurate-chemistry description checks, 108×12 buffer.
- `preview.mjs` — dev-only software ray-marcher: loads `sim/sim.wasm`, calls `scene_diorama` (or `scene_preset` with a second CLI arg) and writes PNG views to a temp folder (no WebGPU needed).

## API

```js
import { buildDiorama, DIORAMA_SPEC, readDims } from './scene/diorama.js';
const nonAir = buildDiorama(sim); // sim: Sim wrapper with sceneDiorama(), or { handle, exports: { scene_diorama } }

import { PRESETS, getPreset, applyPreset } from './game/presets.js';
const { dims, spawn, count } = applyPreset(sim, getPreset('volcano'), { dims: sim.dims });
// PRESETS[i].index === the preset argument of Blood scene_preset(handle, preset):
// 0 diorama, 1 volcano, 2 geyser, 3 glacier, 4 reactor, 5 chemistry
```

- `buildDiorama` and `applyPreset` throw a clear error when the loaded `sim.wasm` does not export `scene_diorama` / `scene_preset` yet.
- `presets.js` holds metadata only: `{ index, id, name, blurb, spawn }`; `applyPreset` calls Blood's `scene_preset` (which resets the grid, stamps the diorama and the preset setup) and returns `{ dims, spawn, count }`.
- `web/src/sim.js` exposes the thin wrappers `sim.sceneDiorama()` and `sim.scenePreset(index)`.

## Verify

```sh
bun run build:sim                                                             # rebuild sim/sim.wasm (Blood scene exports)
node --test web/src/scene/materials.test.mjs web/src/scene/diorama.test.mjs   # or: bun test web/src/scene/*.test.mjs
bun test web/src/game/game.test.js
node web/src/scene/preview.mjs [outDir] [presetIndex]                         # PNG views -> %TEMP%/opencode/diorama-preview
```
