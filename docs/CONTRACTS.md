# Module contracts

Project root: `C:\Users\PC\admin\elemental-sandbox-3d`.

The project is now **100% Blood** for all logic. The old JavaScript module contracts (renderer.js, game.js, ui/bridge.js, materials.js, diorama.js, presets.js) are gone; the authoritative contracts are:

- **Simulation ABI** — [ABI.md](ABI.md): `sim/` Blood package compiled to `sim.wasm` (zero host imports).
- **Host ABI** — [HOST_ABI.md](HOST_ABI.md): the `extern service Host` imports `app.wasm` may call, implemented by `web/host.js`.
- **App modules** — [APP_MODULES.md](APP_MODULES.md): the Blood modules in `app/src/` and their interfaces.
- **Architecture** — [ARCHITECTURE.md](ARCHITECTURE.md): data flow, frame loop, build pipeline.

## File ownership

| Area | Files |
|---|---|
| Simulation core | `sim/**` |
| Blood app | `app/**` |
| Browser host shim | `web/host.js`, `web/index.html`, `web/src/ui/hud.css`, `web/public/*.wasm` |
| Build / test / perf scripts | `scripts/**`, `tests/**`, `package.json` |
| Docs | `docs/**`, `README.md`, `LICENSE`, `.gitignore` |

Never edit any `AGENTS.md`.

## Rules for new logic

- All game/simulation/render/UI/audio logic goes in Blood (`sim/src/*.blood` or `app/src/*.blood`).
- `web/host.js` only forwards browser APIs (WebGPU, DOM, WebAudio, rAF, events, wasm loading). No game rules, no chemistry, no layout decisions.
- New host imports must be declared in `app/src/host.blood`, implemented in `web/host.js`, and documented in `docs/HOST_ABI.md`.
- `web/index.html` holds static DOM only; dynamic DOM (hotbar slots, chips, reactions legend, presets, help content, HUD text/classes) is built and mutated by `app/src/ui.blood`.
- Material data lives in `app/src/materials.blood` (108 materials, IDs 0–107); WGSL lives in `app/src/shaders.blood`.
