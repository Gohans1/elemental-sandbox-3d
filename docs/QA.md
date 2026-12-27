# QA — test matrix and results

Last full run: see the "Run log" at the bottom of this file. Everything here was executed on the dev machine (Windows, Bun 1.4.5, Chrome 158, NVIDIA Ampere via WebGPU).

## How to run

```bash
bun tests/sim.test.mjs        # ABI + accurate-chemistry conformance (loads web/public/sim.wasm)
bun tests/browser-smoke.mjs   # real-browser smoke: desktop + mobile (own Chrome + CDP, own server)
bun run test                  # shell smoke tests (scripts/test.mjs)
bun run verify                # end-to-end browser verification (scripts/verify.mjs)
```

`tests/browser-smoke.mjs` is self-contained: it starts `scripts/serve.mjs` on a random port, launches its own headed Chrome/Edge with `--remote-debugging-port` and WebGPU flags, drives it over the Chrome DevTools Protocol (no Playwright/Puppeteer, no agent-browser daemon), writes `qa-output/browser-smoke.json`, `qa-output/browser-smoke.md` and PNG screenshots, then closes its browser and server. Options: `--no-mobile`, `--port <n>`, `--chrome <path>`.

## Simulation test matrix (`tests/sim.test.mjs`)

| Area | What is asserted |
|---|---|
| Module | Zero host imports; all ABI exports + `memory` + `blood_alloc`; `sim_root() === 0x454C454D`; dims sane and stable (80×56×80). |
| Lifecycle | `sim_init` → all Air, tick 0; `sim_reset` → all Air, tick 0, deterministic reseed; `sim_step` tick counter and clamp 1..8 (`step(0)`→1, `step(100)`→8). |
| Cells | `sim_set_cell`/`sim_get_cell` read/write, index layout, corners, out-of-bounds → 255 / 0, invalid ids 108+ rejected, id 107 accepted. |
| Brushes | `sim_place` sphere paint/fill/erase, changed-cell counts, Wall protection in every mode, out-of-bounds clipping (no wrap); `sim_place_box` inclusive box, modes, clipping, single-cell box. |
| Raycast | Hit on all 6 faces with correct face codes, miss, origin inside a block (face 0), non-normalized direction, diagonal ray, `max_dist` boundary, read-only, unused high bits zero. |
| Grid copy | `sim_copy_grid` rejects short/zero buffers, full copy matches `sim_get_cell` for all 358,400 cells, `sim_count` agrees with the snapshot. |
| Materials | All 108 IDs (0–107) place and read back through `sim_set_cell`, `sim_place` and `sim_place_box`; ids 22–107 are distinct (no aliases); ids 108+ rejected everywhere. |
| Determinism | Same seed + same calls → identical grid hash; `sim_reset` replay identical; `step(4)×10 == step(1)×40`; mixed scene with core + accurate-chemistry materials. |
| Performance | `sim_step(1)` average over 30 steps on a busy mixed grid (sand, water, lava, oil, acid, gunpowder, plants, ice, steam, gasoline, alcohol, sodium, TNT, thermite, iron, milk, sugar, hydrogen, oxygen, methane, coal, sulfur, bleach, H₂O₂, clay, HCl, ammonia, fires). Target < 8 ms, hard fail ≥ 16 ms. |
| A1–A22 | Combustion & explosions: H₂+fire, H₂+O₂+fire (blast radius ≥ 2), CH₄+fire, CO+fire, alcohol/gasoline/oil/wax/liquid wax+fire, coal/charcoal+fire, sulfur+fire, magnesium+fire, gunpowder+fire (N₂+CO₂+K₂S, radius ≥ 2), TNT+fire (N₂+steam+CO+ash, radius ≥ 4), thermite+fire (molten iron+slag), 15 organic/polymer fuels + fire (CO₂+steam+ash), sugar+fire, honey/syrup+fire, O₂ makes fire outlast a nitrogen control, CO₂ smothers fire, water+fire, ice/snow+fire. |
| B1–B30 | Acid/base/salts/gases: acid+lye, acid+KOH, acid+limestone/quicklime/slaked lime, acid+bleach, acid+ammonia, acid+iron, acid+baking soda, acid+milk, vinegar+baking soda, lemon+3 baking soda (3 CO₂ + 3 water), bleach+ammonia, bleach+H₂O₂, H₂O₂+fire/lava, HCl+water/ammonia/lye/limestone/bleach/iron/baking soda/quicklime/slaked lime, NH₄Cl+fire, sodium acetate+acid, chlorine+hydrogen+fire, chlorine+sodium, SO₂+water inert (no sulfurous-acid material), CO₂+slaked lime. |
| C1–C36 | Metals/minerals/phases: iron+water→rust, copper+oxygen+lava→CuO, Na/K/Ca+water, quicklime+water, slaked lime+CO₂, lye/KOH+oil→soap+water, lava+sand→glass, lava+water/ice/snow, molten iron+water/ice, clay+fire/lava→brick, clay+water→mud, mud+fire→clay+steam, cement+water→concrete, snow/ice+fire→water, water+ice/snow→ice, wax+fire/lava→liquid wax, liquid wax+water→wax, sponge+water, wet sponge+fire, soap+water, salt+water, brine+lava/fire, sugar/honey+water→syrup, sugar/honey/syrup+lava→caramel+steam, egg+fire, seeds+dirt+water→plant, plant+water growth, crystal+water growth, milk+vinegar/lemon→cheese+water. |
| Negative (D) | Removed fake rules do NOT happen: acid+sand/stone/wood/metal/paper leave both unchanged and make no smoke; acid+water leaves acid; uranium+water leaves both (no steam/fire); uranium+lava makes no lead; lead+lava leaves lead; lye+water makes no soapy water; soapy water+oil leaves oil; chlorine+ammonia makes no smoke; lava+metal makes no smoke. |

## Browser smoke matrix (`tests/browser-smoke.mjs`)

| Step | What is asserted |
|---|---|
| Boot | `window.__elemental.ready` becomes true; WebGPU backend active (`backend=webgpu`, GPU name reported); grid loaded (80×56×80, particles > 0); no error panel. |
| Desktop 1440×900 | Viewport exact; click captures pointer lock; frame loop advances the tick; holding **W** moves the camera, holding **D** strafes; holding **LMB** places material at the crosshair (particle count rises); screenshot. |
| Dynamic hotbar | 108 slots in `#hotbar`; new IDs 96–107 present; category chips (all/powder/liquid/gas/static/energy); search box; search "tnt" → only TNT (65) → click selects 65; search "chloramine" → only 104; Gases chip shows only gas materials; clicking Lava selects 4. |
| Presets | Volcano loads (preset id + particle count change, screenshot); Chemistry Lab loads (preset id + particle count change, screenshot) — skipped with a note if the button is absent. |
| Pause / Reset / Help | Pause freezes the tick, second click resumes; Reset rebuilds the scene and restarts the tick; Help overlay opens and closes. |
| Desktop 1024×768 | Viewport exact; no page overflow; screenshot. |
| Mobile portrait 390×844 | CDP device metrics + touch emulation (coarse pointer, maxTouchPoints 5); page ready, no error panel; `#touch-stick`, `[data-action="touch-erase"]`, `[data-action="brush-down"]`, `[data-action="brush-up"]` visible and on-screen; screenshot; tap on canvas places material; joystick drag moves the camera and moves the knob; Erase toggles erase mode and back; brush +/− change the radius; no page overflow; no console/page errors. |
| Mobile landscape 844×390 | Same checks as portrait. |
| Console | No console errors, no uncaught page errors, app still healthy at the end (ready, no recorded errors, FPS/frame time reported). |

## Known gaps / open issues

- **Touch erase button active state** — `Game.toggleTouchErase()` flips erase mode and shows a toast, but never updates the button's `aria-pressed` / `.is-active` class, so the button does not look pressed while erase mode is on. The smoke test reports this as a failure (2 checks: portrait + landscape). Functional erase mode works.
- **Simulation results** — see the run log below for the latest `tests/sim.test.mjs` result against the current `web/public/sim.wasm`.
- **agent-browser** — agent-browser 0.26.0 has no `--webgpu` flag and its `open` command hung in this environment with many concurrent sessions, so the browser smoke test uses a direct headed Chrome launch with `--remote-debugging-port` + CDP instead. `scripts/verify.mjs` (shell lane) still uses agent-browser.
- **Mobile emulation** — CDP touch emulation sets `(pointer: coarse)` and `navigator.maxTouchPoints = 5`; `'ontouchstart' in window` stays false under CDP, which the game does not rely on. Real-device testing was not performed.
- **SO₂ + water** — no sulfurous-acid material exists in the 108-material set, so per `docs/CHEMISTRY_ACCURATE.md` (B29) SO₂ is left inert with water; the test asserts that no acid is invented.
- **Lava + Metal** — physical melting is optional in the spec (C13); the negative test only asserts that no smoke or fake chemical product appears.

## Run log

### 2026-12-27 — final 108-material build

**Simulation — `bun tests/sim.test.mjs`**

- `web/public/sim.wasm`: 124,982 bytes, built 2026-12-27 07:44:50 (Blood 0.0.22 release, zero imports, 19 exports).
- **146 passed, 0 failed, 146 total.**
- Covers: ABI (imports/exports/root/dims/init/reset/cells/brushes/raycast/copy_grid/step clamp), all 108 material IDs (0–107) placed and read back through `sim_set_cell`, `sim_place` and `sim_place_box`, ids 108+ rejected, determinism (seed replay, reset replay, `step(4)×10 == step(1)×40`), accurate reactions A1–A22, B1–B30, C1–C36, and 13 negative tests for removed fake rules.
- Performance: `sim_step(1)` on the busy mixed grid averaged **5.32 ms/step** over 30 steps (target < 8 ms, hard fail ≥ 16 ms).
- Note: C22 (Wax melting) is tested with **Lava** (`Wax + Lava -> Liquid Wax`), because `Wax + Fire` is combustion (A8: CO₂ + Steam). B12 asserts 3 CO₂ + 3 water from lemon juice + 3 baking soda (balanced equation). A19 compares an oxygen-fed fire against a nitrogen control at tick 50.

**Browser smoke — `bun tests/browser-smoke.mjs`**

- Chrome 158.0.8127.108 (headed, `--remote-debugging-port`, `--enable-unsafe-webgpu`), WebGPU backend `webgpu`, GPU `nvidia ampere`, 108 materials reported by the app.
- **56 passed, 2 failed** (report: `qa-output/browser-smoke.json`, `qa-output/browser-smoke.md`).
- Passed: boot + WebGPU + grid loaded, no error panel, pointer lock, tick advances, WASD (W moved 11.68 units, D 6.73), LMB places at crosshair, dynamic hotbar with 108 slots and IDs 96–107 present, search "tnt" → 65, search "chloramine" → 104, Gases chip (13 gas materials), Lava select, Volcano preset, Chemistry Lab preset, pause/resume, reset, help overlay, 1024×768 no overflow, mobile portrait 390×844 and landscape 844×390 (coarse pointer + touch, stick/erase/brush buttons visible and on-screen, tap places material, joystick drag moves camera 16.76 / 17.05 units, erase toggles on and back off, brush −/+ 1→2→1, no overflow), no console errors, no page errors, app healthy at end (fps 56.6, frame 3.95 ms).
- Failed (2): `portrait: touch-erase button shows active state` and `landscape: touch-erase button shows active state` — `aria-pressed=false is-active=false` after toggling erase mode on. This is a real UI bug in `web/src/game/game.js` `toggleTouchErase()` (line 404): it flips `this.touchErase`, calls `ui.setMode` and shows a toast, but never sets `aria-pressed` or the `.is-active` class on `[data-action="touch-erase"]`. Erase mode itself works (the toggle-on and toggle-back checks pass). Outside the QA/docs lane — reported, not patched.

**Screenshots** (copied to `docs/screenshots/`, inspected by eye): `desktop-1440x900.png`, `desktop-1024x768.png`, `desktop-chemistry-1440x900.png`, `desktop-volcano-1440x900.png`, `mobile-portrait-390x844.png`, `mobile-landscape-844x390.png`. Desktop shows the HUD, 108-material hotbar, filters, search, presets, reactions legend and lab scene; Chemistry Lab shows 16 glass trays and the toast; mobile portrait and landscape show the stick, Erase, −/+, presets, filters and hotbar with no overflow.

**Remaining gaps**

- Touch-erase active state (above) — needs a one-line fix in `web/src/game/game.js`.
- SO₂ + water is inert by design (B29; no sulfurous-acid material in the 108 set).
- Lava + metal: physical melting is optional (C13); only the absence of smoke/fake products is asserted.
- Mobile was tested with CDP touch emulation, not on a real device.
- `agent-browser` 0.26.0 lacks `--webgpu` and its `open` hung with many concurrent sessions, so the smoke test uses direct Chrome + CDP.
