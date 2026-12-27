# QA — test matrix and results

Last full run: see the "Run log" at the bottom of this file. Everything here was executed on the dev machine (Windows, Bun 1.4.5, Chrome 158, NVIDIA Ampere via WebGPU).

## How to run

```bash
bun tests/sim.test.mjs        # ABI + accurate-chemistry conformance (loads web/public/sim.wasm, 146 checks)
bun run test                  # ABI smoke + chemistry suite (scripts/test.mjs)
bun tests/browser-smoke.mjs   # self-contained real-browser smoke: desktop + mobile (own Chrome + CDP, 39 checks)
bun run verify                # same as browser-smoke
bun scripts/e2e.mjs           # attach to a running Chrome on CDP port 9333 (dev loop, 22 checks)
cd sim && blood test --engine vm   # Blood unit tests (91 tests)
```

`tests/browser-smoke.mjs` is self-contained: it starts `scripts/serve.mjs` on a random port, launches its own headed Chrome/Edge with `--remote-debugging-port` and WebGPU flags, drives it over the Chrome DevTools Protocol (no Playwright/Puppeteer/agent-browser daemon), writes `qa-output/browser-smoke.json`, `qa-output/browser-smoke.md` and PNG screenshots, then closes its browser and server. Options: `--no-mobile`, `--port <n>`, `--chrome <path>`.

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
| Performance | `sim_step(1)` average over 30 steps on a busy mixed grid. Target < 8 ms, hard fail ≥ 16 ms. |
| A1–A22 | Combustion & explosions: H₂+fire, H₂+O₂+fire (blast radius ≥ 2), CH₄+fire, CO+fire, alcohol/gasoline/oil/wax/liquid wax+fire, coal/charcoal+fire, sulfur+fire, magnesium+fire, gunpowder+fire (N₂+CO₂+K₂S, radius ≥ 2), TNT+fire (N₂+steam+CO+ash, radius ≥ 4), thermite+fire (molten iron+slag), 15 organic/polymer fuels + fire (CO₂+steam+ash), sugar+fire, honey/syrup+fire, O₂ makes fire outlast a nitrogen control, CO₂ smothers fire, water+fire, ice/snow+fire. |
| B1–B30 | Acid/base/salts/gases: acid+lye, acid+KOH, acid+limestone/quicklime/slaked lime, acid+bleach, acid+ammonia, acid+iron, acid+baking soda, acid+milk, vinegar+baking soda, lemon+3 baking soda (3 CO₂ + 3 water), bleach+ammonia, bleach+H₂O₂, H₂O₂+fire/lava, HCl+water/ammonia/lye/limestone/bleach/iron/baking soda/quicklime/slaked lime, NH₄Cl+fire, sodium acetate+acid, chlorine+hydrogen+fire, chlorine+sodium, SO₂+water inert (no sulfurous-acid material), CO₂+slaked lime. |
| C1–C36 | Metals/minerals/phases: iron+water→rust, copper+oxygen+lava→CuO, Na/K/Ca+water, quicklime+water, slaked lime+CO₂, lye/KOH+oil→soap+water, lava+sand→glass, lava+water/ice/snow, molten iron+water/ice, clay+fire/lava→brick, clay+water→mud, mud+fire→clay+steam, cement+water→concrete, snow/ice+fire→water, water+ice/snow→ice, wax+fire/lava→liquid wax, liquid wax+water→wax, sponge+water, wet sponge+fire, soap+water, salt+water, brine+lava/fire, sugar/honey+water→syrup, sugar/honey/syrup+lava→caramel+steam, egg+fire, seeds+dirt+water→plant, plant+water growth, crystal+water growth, milk+vinegar/lemon→cheese+water. |
| Negative (D) | Removed fake rules do NOT happen: acid+sand/stone/wood/metal/paper leave both unchanged and make no smoke; acid+water leaves acid; uranium+water leaves both (no steam/fire); uranium+lava makes no lead; lead+lava leaves lead; lye+water makes no soapy water; soapy water+oil leaves oil; chlorine+ammonia makes no smoke; lava+metal makes no smoke. |

## Blood unit tests (`sim/src/*_tests.blood`)

`blood test --engine vm` in `sim/`: **91/91 pass** — includes `scene_tests.blood` (diorama 45,866 cells; presets 0..5 = 45,866 / 56,069 / 50,567 / 56,603 / 50,499 / 50,308; Reactor detonates at tick 2) and `fx_tests.blood` (particle pool, explosion, projection).

## Browser smoke matrix (`tests/browser-smoke.mjs`)

| Step | What is asserted |
|---|---|
| Boot | `window.__elemental.ready` becomes true; WebGPU active (`gpu` reported, render size > 0); simulation ticking; fps reported; no error panel. |
| DOM | 108 hotbar slots, 6 category chips, 6 presets, 5 dock actions + 3 touch actions, reactions legend populated (22 rows), diorama loaded (~45,866 cells), boot overlay hidden, initial selection Sand. |
| Hotbar | Click Lava slot selects 4; key 1 selects Sand (2); search "tnt" filters to 1 of 108; Powders chip filters to 17 and marks active. |
| Presets / pause / audio | Volcano applies (preset 1, label "Volcano"); pause freezes tick, resume advances it; audio toggle sets `audio=true` and `aria-pressed=true`. |
| Help | Help overlay opens; Escape closes it. |
| Pointer lock + play | Click canvas locks pointer; mouse move turns camera (yaw changes); W moves camera forward; hold LMB places material (particle count rises); wheel changes brush 1→2; hold RMB erases (particle count falls); Escape releases lock; Photo action shows "Screenshot saved as PNG" toast. |
| Desktop layouts | 1440×900 and 1024×768 render; screenshots `desktop-1440x900.png`, `desktop-1024x768.png`. |
| Mobile portrait 390×844 | CDP device metrics + touch emulation + Android UA: profile 1, render size > 0, fps > 0, touch UI visible, 108 slots, screenshot `mobile-390x844.png`; touch joystick moves forward (knob translate(0,-40px), pz decreases); touch drag looks around (yaw changes); tap places material; erase toggle + tap erases. |
| Mobile landscape 844×390 | Boots, profile 1, renders, fps > 0, screenshot `mobile-844x390.png`. |
| Errors | `window.__elemental.errors` empty and no console errors. |

## Run log

**Blood app (final)**

- `blood check` in `sim/` and `app/`: ok; `blood lint src` in `sim/`: 0 findings.
- `blood test --engine vm` in `sim/`: 91/91.
- `bun tests/sim.test.mjs`: 146/146; `bun scripts/test.mjs`: 146/146.
- `bun tests/browser-smoke.mjs`: **39/39 pass** (report: `qa-output/browser-smoke.json`, `qa-output/browser-smoke.md`; repeated runs pass).
- `bun scripts/e2e.mjs` (attached Chrome 9333): 22/22 pass.
- Presets verified in browser: Volcano, Geyser, Glacier, Reactor (explosion: fxExplosions 1, 204 particles), Chemistry Lab.
- `bun scripts/perf.mjs --quick`: see [PERFORMANCE.md](PERFORMANCE.md) (sim diorama ~0.9 ms/tick, busy 107-material ~11–12 ms; web 56–57 fps desktop 1440×900 / 1920×1080 / Chemistry Lab and mobile 844×390 / 390×844).
- Boot: pipelines compile asynchronously behind the boot overlay (cold cache ~2.6–3.6 s, bootMs includes it); first frames after ready are 10–18 ms.
- Adaptive render scale: desktop stays 1.0; mobile ramps 0.5→0.85 and stays (45 s probes, portrait and landscape), 56–57 fps.

**Review and audit rounds**

- Code review (2 independent reviewers, `code-review-and-quality` + `docs/REVIEW_RUBRIC.md`): round 1 found 4 blockers (swapchain view leak, boot overlay timing, HOST_ABI missing imports, docs claiming runtime sim.wasm load, Metal doc mismatch); all fixed. Round 2 found 1 blocker (Metal tooltip/doc vs inert sim) and 1 flaky smoke wait; fixed. Round 3: both reviewers 0 blockers.
- Security audit (`security-and-hardening`): 0 blockers. Hardening applied: CSP + security headers in `scripts/serve.mjs`, single-quote escaping in hotbar HTML, JSON escaping in debug output, overflow guard, game hotkeys ignored while typing in the search box, `.gitignore` adds `*.pem` / `*.key`.
- Performance audit (`performance-optimization`): round 1 found 2 blockers (adaptive scale oscillation / mobile ramp, first-frame pipeline compile stall); fixed with async pipeline compilation behind the boot overlay and a robust vsync-relative adaptive scale. Round 2 found 1 remaining blocker (short rAF samples poisoning the vsync estimate); fixed with outlier filtering, clamped vsync and a leaky slow-frame counter. Round 3: 0 blockers.

**Historical (JS shell, before the Blood app migration)** — the old JS modules (`web/src/main.js`, `render/`, `game/`, `scene/`, `ui/*.js`) were deleted after the Blood app passed the checks above. The old `scripts/verify.mjs` (agent-browser) was removed; `bun run verify` now runs `tests/browser-smoke.mjs`.
