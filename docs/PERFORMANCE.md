# Performance

Measured with `bun scripts/perf.mjs` on the dev machine (Windows, Bun 1.4.5, Chrome headed with WebGPU, NVIDIA Ampere).

## How to run

```bash
bun scripts/perf.mjs                 # sim + web (vsync launch + uncapped launch), writes perf/perf-report.json
bun scripts/perf.mjs --sim-only      # WASM benchmarks only (~10 s)
bun scripts/perf.mjs --web-only      # Chrome/CDP benchmarks only (~2.5 min)
bun scripts/perf.mjs --quick         # shorter samples, skips the uncapped launch
bun scripts/perf.mjs --out perf/run2.json --cdp-port 9340 --chrome "C:\Program Files\Google\Chrome\Application\chrome.exe"
```

Part 1 loads `web/public/sim.wasm` directly (zero imports) with a raw wrapper and times `sim_step(1)` on an empty world, the diorama (`scene_diorama`), the shipped presets (`scene_preset` 1..5), and a busy mixed 107-material grid, plus the per-frame `sim_copy_grid` + 4-byte packing cost. Part 2 serves `web/` on a private port, launches its own headed Chrome with WebGPU and remote debugging (CDP, no Playwright/agent-browser), and samples boot time, FPS / frame time, renderer stats from `window.__elemental.debug()` and JS heap at 1440×900 and 1920×1080 on the desktop profile and on the forced mobile profile (touch + Android UA + mobile viewport). A second uncapped launch (`--disable-frame-rate-limit`) measures raw frame cost without vsync. It always closes its own browser and server.

## Blood app — quick run (current)

Simulation (`sim_step(1)`, quick run: 3 warmup, 20 runs):

- empty world: mean 0.61 ms, p95 1.18 ms
- diorama (45,866 cells): mean 0.89 ms, p95 0.94 ms; copyGrid 0.14 ms, pack 0.18 ms
- Volcano (56,069 cells): mean 0.98 ms, p95 1.07 ms
- Geyser (50,567 cells): mean 0.96 ms, p95 1.05 ms
- Glacier (56,603 cells): mean 1.09 ms, p95 1.39 ms
- Reactor (50,499 cells): mean 0.92 ms, p95 1.06 ms
- Chemistry Lab (50,308 cells, 38 materials): mean 0.95 ms, p95 1.18 ms
- busy mixed 107-material grid (329,769 cells, 8% air): mean 11.35 ms, p95 13.04 ms

Web (vsync-capped, quick run: 3 s samples):

- desktop 1440×900, diorama: 56.5 fps, frame mean 17.66 ms, p95 18.20 ms, max 19.00 ms, scale 1, profile 0, JS heap 1.88 MB
- desktop 1920×1080, diorama: 56.7 fps, frame mean 17.63 ms, p95 18.40 ms, max 19.50 ms, scale 0.9 (quick sample right after resize; steady state 1.0), profile 0, heap 2.13 MB
- desktop 1920×1080, Chemistry Lab preset: 56.4 fps, frame mean 17.70 ms, p95 18.30 ms, max 18.60 ms, scale 0.9, profile 0, heap 2.31 MB
- mobile 844×390 (forced touch + Android UA, dpr 2): 56.2 fps, frame mean 17.76 ms, p95 18.40 ms, max 22.00 ms, scale 0.6 (quick sample mid-ramp; steady state scale 0.85, render 897×414), profile 1, heap 3.29 MB
- mobile 390×844 (forced touch + Android UA, dpr 2): 56.5 fps, frame mean 17.69 ms, p95 18.10 ms, max 18.60 ms, scale 0.6 (mid-ramp; steady state scale 0.85, render 414×897), profile 1, heap 2.59 MB

Notes:

- The Blood app's JS heap is ~1–3.5 MB because all state lives in WASM linear memory; `host.js` only holds handle tables and the wasm loader.
- The busy 107-material grid is a worst-case stress test (uniform random mix of every material, 92% filled); shipped scenes stay under ~1.2 ms per tick.
- Frame times stay at vsync (~17.6 ms mean, ~18.2 ms p95) on desktop and mobile in this run.
- Boot: WebGPU pipelines are compiled with createRenderPipelineAsync while the boot overlay stays up; on a cold shader cache the overlay holds ~3.4 s (bootMs ~3.4 s) and the first frames after ready are 15–18 ms — no post-ready freeze.
- Adaptive render scale: estimates the display interval from the windowed minimum frame time (ignoring sub-2 ms rAF outliers, clamped to 4.0–16.7 ms and changed at most ±15% per second). A frame counts as slow when dt > 1.5x vsync (leaky counter, downscale by 0.1 at 20); upscale by 0.1 only after 180 stable frames (dt <= 1.15x vsync); 60-frame cooldown, no EMA reset. Mobile caps at scale 0.85 (max_dpr 1.25), low profile at 0.6, desktop at 1.0.
- `sim.wasm` is ~217 KB (standalone test/benchmark artifact), `app.wasm` ~452 KB (served app, includes the simulation), `host.js` ~28 KB; the grid is 358,400 bytes.

## Historical — JS shell (before the Blood app migration)

The earlier JS renderer/shell measurements (baseline vs after) are kept in git history and in `perf/perf-report-before.json` if present. The JS modules they measured (`web/src/render/renderer.js`, `web/src/main.js`, `web/src/sim.js`, `web/src/ui/bridge.js`, `web/src/ui/hotbar.js`) were deleted once the Blood app replaced them.
