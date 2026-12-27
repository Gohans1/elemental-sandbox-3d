# Review rubric (for reviewer subagents)

Severity: **Critical** (broken, unsafe, data loss, cannot run), **Required** (must fix before ship: wrong behavior, visible bug, missing requirement, misleading docs), **Optional** (nice to have), **Nit** (style), **FYI** (note). A **Blocker** is Critical or Required. **Pass = at most 1 Blocker.**

Reviewers do not edit files. Report findings with file:line, evidence (command output / screenshot path), and a concrete fix. Re-run the lane's checks yourself; do not trust the worker's report.

## All lanes
- Does it satisfy the user's raw requirements and docs/ABI.md + docs/HOST_ABI.md + docs/APP_MODULES.md + docs/CONTRACTS.md?
- Does it stay inside its file ownership? Any accidental edits to other lanes?
- Is it lightweight (no heavy dependencies, no network assets, no giant generated files)?
- Are errors handled with clear user-facing messages?
- Is there any fake/placeholder logic presented as done?

## Simulation (Blood)
- Run `blood check`, `blood test`, `blood lint`, `blood build --emit cdylib --target wasm32-unknown-unknown --release -o sim.wasm` in `sim/`.
- Independently load `sim.wasm` in Node/Bun, assert zero imports, all ABI exports, `sim_root`, dims, brush modes, raycast, bounds, determinism.
- Test every required reaction in docs/ABI.md with small hand-built setups; check mass is not duplicated/lost (except intended gas dissipation/explosion).
- Benchmark `sim_step(1)` on a busy grid; flag if > ~8 ms.
- Look for out-of-bounds indexing, double-moves, bias, stuck cells, infinite loops, non-determinism.

## Lighting & Rendering (WebGPU)
- Run the app in a real browser with WebGPU (own Chrome + CDP session, or `bun tests/browser-smoke.mjs`). Inspect screenshots with your eyes.
- Check: no black canvas, no shader compile errors, no console errors, correct grid orientation, materials readable, shadows/AO, emissive glow/bloom, water/glass transparency, selection highlight, post-processing not washing out detail.
- Check performance: FPS/frame time at 1080p; adaptive scale; resize; DPR cap.
- Check code quality: no per-frame allocations/pipeline creation, buffer sizes, error handling, WebGPU unavailable message.

## Scene, Props & Environment
- Inspect the diorama in the running app from several camera angles; is it rich, readable, cohesive, and not blocking the play area?
- Verify bounds, no interior obstruction, static cell count, material usage, no accidental simulation-breaking props (e.g. fire that burns the lab).
- Check `app/src/materials.blood` palette/descriptions match what is rendered and docs.

## Physics & Game Experience
- Play it: WASD, mouse look, pointer lock, Space/Ctrl, Shift, left/right click, wheel, number keys, [ ], R, P, H, M, Esc.
- Check camera feel (no inverted axes, no gimbal weirdness, sensible speed, smooth dt), brush placement at crosshair, erase, radius, presets actually demonstrate reactions, pause/reset, audio starts only after gesture and can be muted.
- Check HUD updates and no stuck pointer/keyboard state after blur/Esc.

## Web Shell, Build & Integration
- Run `bun scripts/build-sim.mjs`, `bun scripts/build-app.mjs`, `bun scripts/serve.mjs`, load in browser, check console/network, WebGPU active, loading/error overlays, HUD layout at 1440x900 and 1024x768, buttons/hotbar/presets/actions work.
- Check `window.__elemental` QA hooks (`ready`, `errors`, `debug()`), memory growth handling, error paths, no external network requests, and that JS stays a thin host shim (no game logic in `web/host.js`).
- Check scripts work on Windows (paths, shell, wasm MIME).

## QA, Docs & Release
- Run the full test suite and browser smoke; do they actually assert meaningful behavior (not vacuous)?
- README: accurate setup, controls, chemistry, architecture, Blood/WASM build, browser support, license, credits. No false claims.
- Repo hygiene: .gitignore excludes .blood, node_modules, temp; no secrets; license present; screenshots referenced exist.
