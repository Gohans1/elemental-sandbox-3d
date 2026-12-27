# Elemental Sandbox 3D — Performance Report

Measured with `bun scripts/perf.mjs` (raw data: `perf/perf-report-before.json` = baseline,
`perf/perf-report.json` = after the P0/P1 patches below). Nothing here is estimated unless it is
explicitly labelled as an estimate or as unmeasured.

## Verdict (after patches)

- **Light:** yes. WASM module 117,957 → 120,336 bytes during this pass (the sim lane rebuilt it again to 124,086 bytes right after; see caveats), zero imports, 2.44 MB WASM linear memory, JS heap 2.9–4.5 MB, no external libraries or network assets.
- **WebGPU desktop 1440×900:** holds 60 Hz — **56.6–57.0 fps, p95 18.2–18.3 ms**, 0 long frames (>25 ms) in the final run (baseline 56.1 fps, p95 18.5 ms).
- **WebGPU desktop 1920×1080:** now **holds 60 Hz on the desktop profile** — **55.5–56.6 fps, p95 18.3 ms** (baseline 52.6 fps, p95 34.7 ms, 25 long frames; missed vsync every other frame). Uncapped raw frame cost **18.33 → 13.2–14.0 ms** (54.4 → 71–75 fps), ~24–28% faster. Chemistry Lab at 1080p: 50.2 → 56.5 fps (p95 35.3 → 18.3 ms); uncapped 19.02 → 13.3–15.3 ms.
- **Mobile profile (forced, RTX test GPU):** 844×390 and 390×844 hold 56.4–56.9 fps at scale 1 (canvas 1055×488 / 488×1055); uncapped 844×390 3.8–5.3 ms/frame (baseline 5.9 ms). **Still not measured on a real phone GPU.**
- **Simulation:** all normal scenes and presets 0.36–0.91 ms/tick. The synthetic worst case (92% filled, uniformly mixed) is **6.24 ms mean / 16.19 ms p95 with 95 materials** (baseline) and **10.16 ms mean / 13.06 ms p95 / 30.47 ms max with 107 materials** (final run, wasm rebuilt mid-run). The 107-material worst case is above the ~8 ms mean target; see the sim recommendations below.
- **Correctness fix verified:** `particleCount()` now counts every material id (1..107) from the grid view; Chemistry Lab reports 50,736 particles (was 49,500 when ids 22+ were ignored), diorama 45,866, busy grid 10,026 after reactions.

## What changed in this pass (applied patches)

Renderer (`web/src/render/renderer.js`, `web/src/render/shaders/raymarch.js`):
- Desktop profile: `bloomPasses: 2 → 1`, `shadowTaps: 3 → 2`. Mobile profile: `maxDpr 1.5 → 1.25`, `initialScale 0.65 → 0.5`, `minScale 0.45 → 0.35`.
- `softShadow`: 2-tap tier for `G.sky.w` in `[1.5, 2.5)` (two jittered rays, no centre ray); 3-tap tier kept for `shadowTaps ≥ 3`; 1 ray below 1.5.
- `localGlow`: the 6-cell stride-2 ring only runs on the 3-tap tier (`G.sky.w ≥ 2.5`); base 27-cell kernel unchanged.
- Fog: `skyColor` → `skyColorFast` (no second cloud fbm per hit pixel).
- `maxSteps`: main loop `select(200, 340) → select(120, 240)` (quality 0 capped at 120); `traceOpaque` `select(110, 160) → select(90, 130)`.
- `skyColor`: cloud block skipped when `G.sky.x <= 0.001`; `render()` passes `clouds = 0` when `quality <= 0.5` (mobile/low).
- `shadeTransparent`: reflection trace skipped on mobile (`G.sky.z <= 0.5`) and for glass-like static solids (glass reflects the sky only, no secondary trace).
- Adaptive scale: raise threshold `17.5 → 19.5 ms`, `_ema` reset to 16.7 after every scale change (drop or raise).

Shell (`web/src/main.js`, `web/src/sim.js`, `web/src/ui/bridge.js`, `web/src/ui/hotbar.js`):
- `sim.js`: `particleCount()` counts all non-air cells in one pass over the last `copyGrid()` view (fallback: sum ids 1..107 via `sim_count`), instead of summing ids 1..21.
- `main.js`: fixed 60 Hz sim accumulator (`SIM_DT = 1/60`, catch-up clamped to 2 ticks/frame, accumulator capped at `2 * SIM_DT`); paused frames skip `copyGrid()` + `updateGrid()` and still render (grid re-uploads only when `sim.tick()` or `game.presetId` changes, which covers reset/preset while paused); removed the duplicate boot grid upload; pre-warm renders a second frame and awaits `device.queue.onSubmittedWorkDone()` before `hideBoot()`.
- `bridge.js` / `hotbar.js`: hotbar registers its `id → button` Map via `ui.setMaterialButtons(buttons)`; `setSelected` is O(1) and early-returns when unchanged (no more scanning 108 buttons every 200 ms); `setHover` and `setPaused` skip unchanged DOM writes.

Not touched: `sim/**` (sim worker active), `web/src/game/**`, `web/src/scene/**`, `web/src/effects/**`, `web/index.html`, `web/src/ui/hud.css`, `web/src/ui/shell.js`. The effects layer (`web/src/effects/**`, added by the effects worker) is active in the "after" runs, so the after numbers include its cost.

## How to run

```bash
bun scripts/perf.mjs                 # sim + web (vsync launch + uncapped launch), writes perf/perf-report.json
bun scripts/perf.mjs --sim-only      # WASM benchmarks only (~10 s)
bun scripts/perf.mjs --web-only      # Chrome/CDP benchmarks only (~2.5 min)
bun scripts/perf.mjs --quick         # shorter samples, skips the uncapped launch
bun scripts/perf.mjs --out perf/run2.json --cdp-port 9340 --chrome "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
```

The script starts its own static server on a random port (4400–4899), launches its own headed Chrome with
`--enable-unsafe-webgpu --ignore-gpu-blocklist --enable-features=WebGPU --remote-debugging-port=9340` and a temp
`--user-data-dir`, drives it over CDP (no Playwright, no agent-browser), and always kills its own browser and server
(plus a 7-minute watchdog). It does not touch `web/public/sim.wasm`; if the file is missing run `bun scripts/build-sim.mjs` first.
The busy-grid fill probes the highest material id the loaded WASM accepts (107 in the final run, 95 in the baseline run).

## Test environment and caveats

- CPU: Intel Core i5-14600KF (20 threads), 31.8 GB RAM, Windows 11 (10.0.26300), Bun 1.4.5.
- GPU: `nvidia ampere` (RTX 30-series class), Chrome 158.0.8127.108, 60 Hz vsync.
- Other workers were running browser smoke tests, effects renders and sim rebuilds on the same machine during the runs (55 Chrome processes at one point). Absolute numbers carry noise; relative comparisons were stable across runs.
- WASM was a moving target: baseline run used 117,957 bytes (sha256 `fb262331…`, max id 95); after run A used the same file; after run B used 120,336 bytes (sha256 `c33b0226…`, max id 107); `web/public/sim.wasm` was rebuilt again to 124,086 bytes (sha256 `89639829…`) at 07:43:49 right after run B. Re-run `bun scripts/perf.mjs` after the sim lane settles.
- `busy96` is a synthetic worst case (92% of cells filled, all materials uniformly mixed, including explosives, fire, acids and gases). It is not a scene a player normally builds.

## After patches — simulation (Bun, 80×56×80 = 358,400 cells, 60 timed ticks after 6 warmup ticks)

Final run (WASM 120,336 bytes, 107 materials):

| Scenario | Non-air cells (mats) | Mean ms | p95 ms | Max ms | copyGrid ms | JS pack ms |
|---|---:|---:|---:|---:|---:|---:|
| Empty world | 0 (0) | 0.36 | 0.68 | 0.73 | 0.20 | 0.27 |
| Alchemist lab diorama | 45,866 (16) | 0.55 | 0.81 | 1.00 | 0.18 | 0.30 |
| Preset: Alchemist Lab | 46,117 (16) | 0.60 | 0.82 | 0.85 | 0.14 | 0.25 |
| Preset: Volcano | 56,069 (16) | 0.57 | 0.80 | 0.92 | 0.16 | 0.10 |
| Preset: Geyser | 50,567 (16) | 0.65 | 0.89 | 1.03 | 0.17 | 0.10 |
| Preset: Glacier | 56,603 (16) | 0.91 | 1.18 | 1.27 | 0.17 | 0.11 |
| Preset: Reactor | 50,499 (18) | 0.61 | 0.78 | 0.88 | 0.19 | 0.12 |
| Preset: Chemistry Lab | 50,308 (38) | 0.63 | 0.87 | 1.40 | 0.25 | 0.16 |
| Busy mixed grid (107 materials) | 329,769 (107) → 353,037 | **10.16** | **13.06** | **30.47** | 0.14 | 0.09 |

Baseline (WASM 117,957 bytes, 95 materials): empty 0.35, diorama 0.46, presets 0.59–0.90, chemistry 0.74, busy96 **6.24 mean / 16.19 p95 / 16.94 max** (329,769 → 135,982 non-air). The 107-material mix reacts more (non-air grows to 353,037) and costs more per tick; the sim lane has not been optimized yet.

## After patches — web app

### Vsync-capped launch (shipped behaviour, 6 s samples after warmup)

Final run (run B, 107-material WASM, effects layer active):

| Scenario | Canvas (scale) | FPS | Frame mean / p95 / max ms | Long >25 ms | CPU ms/frame (sim / copy / pack / game / submit) | JS heap MB |
|---|---|---:|---|---:|---|---:|
| Desktop 1440×900, diorama | 1440×900 (1.0) | 57.0 | 17.54 / 18.20 / 18.6 | 0 | 1.67 (0.93 / 0.22 / 0.31 / 0.05 / 0.16) | 4.03 |
| Desktop 1920×1080, diorama | 1920×1080 (1.0) | 55.5 | 18.00 / 18.30 / 71.3 | 3 | 1.73 (0.96 / 0.21 / 0.34 / 0.03 / 0.19) | 4.22 |
| Desktop 1920×1080, adaptive off, scale 1 | 1920×1080 (1.0) | 56.5 | 17.68 / 18.20 / 19.0 | 0 | 1.66 (0.93 / 0.20 / 0.34 / 0.03 / 0.16) | 3.22 |
| Desktop 1920×1080, quality 0 / 1 ray / 1 bloom | 1920×1080 (1.0) | 55.5 | 18.02 / 18.50 / 124.6 | 1 | 1.74 (0.97 / 0.21 / 0.34 / 0.04 / 0.18) | 3.08 |
| Desktop 1920×1080, Chemistry Lab | 1920×1080 (1.0) | 56.5 | 17.70 / 18.30 / 22.2 | 0 | 2.08 (1.27 / 0.24 / 0.37 / 0.04 / 0.17) | 3.75 |
| Desktop 1920×1080, busy mixed grid | 1920×1080 (1.0) | 56.8 | 17.60 / 18.30 / 18.9 | 0 | 1.63 (0.94 / 0.21 / 0.31 / 0.03 / 0.14) | 3.98 |
| Mobile 844×390 (forced), diorama | 1055×488 (1.0) | 56.9 | 17.56 / 18.20 / 18.8 | 0 | 1.77 (1.00 / 0.22 / 0.32 / 0.03 / 0.19) | 3.62 |
| Mobile 844×390, scale 1 | 1055×488 (1.0) | 56.6 | 17.66 / 18.40 / 18.8 | 0 | 1.74 (1.01 / 0.23 / 0.32 / 0.03 / 0.15) | 3.00 |
| Mobile 844×390, scale 1, no backdrop-filter | 1055×488 (1.0) | 56.8 | 17.58 / 18.20 / 18.9 | 0 | 1.55 (0.90 / 0.19 / 0.29 / 0.03 / 0.14) | 2.86 |
| Mobile 390×844 (forced), diorama | 488×1055 (1.0) | 56.4 | 17.73 / 18.30 / 27.8 | 1 | 1.71 (0.94 / 0.23 / 0.32 / 0.04 / 0.18) | 3.39 |

Run A (same code, 2-await pre-warm, 95-material WASM, cleaner uncapped numbers): 1440×900 56.6 fps / p95 18.30; 1920×1080 56.6 fps / p95 18.30 (1 long frame); native 56.6 / 18.30; lowknobs 56.4 / 18.20; chemistry 56.6 / 18.30; busy96 56.1 / 18.60 at scale 1; mobile 844×390 56.3 / 18.60; 390×844 56.6 / 18.20. Quick re-run (run C): 1440×900 56.8 / 18.30; 1920×1080 56.3 / 18.50; native 56.7 / 18.40; chemistry 56.3 / 18.30; mobile 56.4–56.8 fps. In run C the busy grid hit one external 71 ms hitch and adaptive dropped it to scale 0.9 (50.7 fps, p95 35.4) — the adaptive logic reacted as designed; no code fault found.

### Uncapped launch (`--disable-frame-rate-limit --disable-gpu-vsync`, raw frame cost)

| Scenario | Baseline ms (fps) | After run A ms (fps) | After run B ms (fps) |
|---|---|---|---|
| Desktop 1440×900, diorama | 12.91 (77.2) | **9.86 (101.1)** | 12.31 (81.0) |
| Desktop 1920×1080, diorama | 18.33 (54.4) | **13.20 (75.5)** | 13.97 (71.3) |
| Desktop 1920×1080, adaptive off, scale 1 | 18.36 (54.3) | **12.09 (82.4)** | 15.27 (65.2, noisy) |
| Desktop 1920×1080, quality 0 / 1 ray / 1 bloom | 12.57 (79.2) | 9.23 (108.0) | 11.27 (88.4) |
| Desktop 1920×1080, Chemistry Lab | 19.02 (52.4) | **13.33 (74.7)** | 15.25 (65.3, noisy) |
| Desktop 1920×1080, busy mixed grid | 14.13 (70.4) | 13.94 (71.5) | 13.61 (73.2) |
| Mobile 844×390 (forced), diorama | 5.91 (168.9) | **3.77 (265.0)** | 5.32 (187.5) |
| Mobile 844×390, scale 1 | 5.85 (170.5) | **3.59 (278.4)** | 8.02 (124.3, noisy) |
| Mobile 844×390, scale 1, no backdrop-filter | 5.91 (168.9) | 8.55 (116.4, noisy) | 9.63 (103.4, noisy) |
| Mobile 390×844 (forced), diorama | 4.51 (221.6) | 9.56 (104.4, noisy) | 9.44 (105.7, noisy) |

Run B's last four uncapped samples were taken while other workers' browsers/renderers were saturating the machine (p95 14–16 ms, long frames), so run A is the better estimate of raw mobile cost; the vsync runs are consistent across A/B/C. The backdrop-filter A/B still shows no reliable delta (3.59 vs 3.77–8.55 ms, dominated by machine noise).

### Boot, first frames, memory

- `bootMs` now includes the pre-warm wait (GPU pipeline compile + second submitted frame): **5,846 ms** (vsync) / **5,107 ms** (uncapped) in run B, **5,743 ms** in run C, **7,970 ms** in run A — all measured while other workers were loading the GPU. Baseline `bootMs` was 1,040–1,091 ms, but the first frames after `ready` then hitched for 194–4,279 ms (first 12 intervals `[4279, 17.6, 406.4, 128.2, …]`). After pre-warm the first 12 intervals are `[251.9, 107, 18.5, 18.1, …]` ms (vsync) and `[3.5, 2.9, 3.0, …]` ms (uncapped): the multi-second compile hitch is gone from the visible frames, at the cost of a longer boot overlay. Warm mobile reloads: `bootMs` 144–559 ms, first 12 frames ≤ 28 ms.
- JS heap (CDP `Runtime.getHeapUsage` after the mobile portrait page, run C): 2.40 MB used / 4.46 MB total; embedder heap 5.79 MB; `performance.memory.usedJSHeapSize` 2.9–4.5 MB across scenarios (baseline 2.2–3.1 MB; the increase is the effects layer + 108-material table). No growth trend across ~15 page loads per browser session.
- Renderer stats: backend `webgpu`, GPU `nvidia ampere`, `initError: null`, `lost: false`, 0 console errors in every launch, 108 materials.

## Baseline (before patches, for reference)

Vsync: 1440×900 56.1 fps / 17.82 / p95 18.50; 1920×1080 **52.6 fps / 18.99 / p95 34.70 (25 long frames)**; native 52.9 / 18.86 / 34.70; lowknobs 56.5 / 17.70 / 18.40; chemistry 50.2 / 19.91 / 35.30; busy96 56.0 / 17.86 / 18.70 at scale 0.85; mobile 844×390 55.9 / 17.90 / 19.80 at scale 0.8 (canvas 1013×468); mobile 390×844 54.8 / 18.22 / 19.60 at scale 0.65 (canvas 380×823). Uncapped: 1440×900 12.91 ms; 1920×1080 18.33 ms; native 18.36 ms; lowknobs 12.57 ms; chemistry 19.02 ms; busy96 14.13 ms; mobile 844×390 5.91 ms; 390×844 4.51 ms. Sim: empty 0.35, diorama 0.46, presets 0.59–0.90, chemistry 0.74, busy96 6.24 mean / 16.19 p95 / 16.94 max (95 materials).

## Remaining bottlenecks and recommendations

### Simulation lane (`sim/**`) — not edited here (sim worker active)

1. **107-material worst case is over the 8 ms mean target:** 10.16 ms mean / 13.06 ms p95 / 30.47 ms max on the 92%-filled uniform mix (95-material build was 6.24 / 16.19 / 16.94). Normal scenes are 0.36–0.91 ms. Options: fuse the `moved` clear into the sweep (`sim/src/sim.blood` `step_once`: clear `mv[ci] = 0` when the sweep visits a cell instead of a separate full pass); cap explosion/blast work per tick; or drop to 64×48×64 (262,144 cells, −27%, allowed by `docs/ABI.md`, changes diorama resolution).
2. **`sim_count` scans the whole grid per call** (`sim/src/lib.blood` `count_mat`). The shell now counts from the grid view, so this is no longer on the frame path, but a one-pass `sim_count_all(handle, out_ptr)` export would still help tools/tests.
3. **Optional:** `sim_copy_grid_words(handle, out_ptr, out_words)` packing 4 cells per `u32` in WASM would remove the JS pack loop (0.1–0.3 ms typical, measured spikes 1–2.4 ms under load) and one 358 KB copy per frame.

### Renderer lane (`web/src/render/**`) — optional follow-ups

4. **First visible frames still hitch ~250 ms + ~107 ms** after `ready` on a cold vsync launch even after pre-warm (run C). If that matters, render 3–4 frames behind the boot screen or await `onSubmittedWorkDone()` after the second render too (costs more boot time).
5. **Adaptive drop on a single external hitch:** one 71 ms frame in run C pushed the busy-grid scene from scale 1 to 0.9 (50.7 fps). The EMA weight (0.1) lets a single long frame raise `_ema` by ~5 ms; a median-of-N or a longer window before dropping would make it more robust.
6. **Mobile on real hardware is still unmeasured.** The mobile profile is now lighter (initialScale 0.5, minScale 0.35, maxDpr 1.25, clouds off, no reflection trace, 120 steps), but a phone GPU is roughly an order of magnitude slower than the RTX test GPU; profile on a real Android device before claiming mobile 60 fps.
7. **Quality 0 still runs `skyColor`'s cloud branch guard and the 3-octave `fbm` in `albedoAt` default** — small; only worth it if a phone profile shows GPU-bound frames.

### CSS / UI (`web/src/ui/hud.css`) — P2, unmeasured risk

8. 11 rules use `backdrop-filter: blur(16px)` over the live canvas. A/B on the RTX machine: no reliable delta (3.59 vs 3.77–8.55 ms, noise-dominated). Do not spend time here for desktop; if a real phone profile shows compositor cost, add `@media (pointer: coarse) { … { backdrop-filter: none; background: rgba(10, 12, 16, 0.82); } }`.

## Inconsistencies found

- `README.md` Performance section says the WASM module is "~80 KB"; it is 118–124 KB with 96–108 materials. Its "~3–4 ms per tick" busy-scene claim refers to the old 22-material scene; the 107-material worst case is 10.16 ms mean.
- `docs/CONTRACTS.md` still describes `MATERIALS` as "array of 22 objects"; it is 108 (ids 0..107).
- `web/src/sim.js` `particleCount()` comment was stale (1..21) — fixed in this pass.
- `web/public/sim.wasm` was rebuilt three times during this pass (117,957 → 120,336 → 124,086 bytes); the measured numbers are tied to the sha256 recorded in each report.

## Files owned by this lane

- `scripts/perf.mjs` — the benchmark (sim + Chrome/CDP web).
- `docs/PERFORMANCE.md` — this report.
- `perf/perf-report-before.json`, `perf/perf-report.json` — raw baseline and after data.
