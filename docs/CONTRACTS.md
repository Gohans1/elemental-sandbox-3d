# Module contracts

Project root: `C:\Users\PC\admin\elemental-sandbox-3d`.

## File ownership (do not edit outside your lane)

| Lane | Owns |
|---|---|
| Simulation worker | `sim/**` |
| Renderer worker | `web/src/render/**` |
| Scene worker | `web/src/scene/**` (except the fixed material IDs in `materials.js`) |
| Gameplay worker | `web/src/game/**` |
| Shell worker | `web/index.html`, `web/src/main.js`, `web/src/sim.js`, `web/src/ui/**` (keep `bridge.js` API), `scripts/**`, `package.json` |
| QA/docs worker | `tests/**`, `README.md`, `LICENSE`, `.gitignore`, `docs/**` (except ABI/CONTRACTS) |

Main agent integrates and resolves conflicts. Never edit `AGENTS.md`.

## Shared material table — `web/src/scene/materials.js`

Exports:
- `MAT`: object of fixed ids, e.g. `MAT.WATER === 3`.
- `MATERIALS`: array of 96 objects (IDs 0–95; see docs/CHEMISTRY.md), index === id:
  `{ id, key, name, category, color:[r,g,b] 0..255, emissive:[r,g,b] 0..255, emissiveStrength, roughness, metalness, opacity, density, hotkey, description, reaction }`.
- `MATERIAL_BY_ID(id)` helper.

Renderer builds a GPU storage buffer from `MATERIALS`: 12 floats per material:
`albedo.rgb, opacity, emissive.rgb, emissiveStrength, roughness, metalness, density, categoryCode`.
Category codes: 0 empty, 1 static, 2 powder, 3 liquid, 4 gas, 5 energy.

## Renderer — `web/src/render/renderer.js`

```js
export class Renderer {
  static async create(canvas, materials = MATERIALS) // throws Error with clear message if WebGPU unavailable
  setDims({ w, h, d })
  updateGrid(gridU8)              // Uint8Array length w*h*d, index = x + w*(y + h*z)
  render(camera, selection, time) // camera: { pos:[x,y,z], forward:[x,y,z], right:[x,y,z], up:[x,y,z], fovY, near, far }
                                  // selection: { hit, x, y, z, normal:[nx,ny,nz], radius } | null
  resize(cssWidth, cssHeight, dpr)
  getStats()                      // { fps, frameMs, gpu, backend, width, height, ... }
  destroy()
}
```

- WebGPU only. Fullscreen ray-march of the voxel grid + HDR post (bloom, ACES, vignette, grain).
- Must look good with the default diorama and be playable at 1080p on RTX 3060.
- No external libraries. No network assets.

## Scene — `web/src/scene/`

- `materials.js`: shared table above.
- `diorama.js`: exports `DIORAMA_BLOCKS` (pure data) and `buildDiorama(sim)` which stamps the alchemist-lab diorama into the grid using `sim.placeBox` / `sim.place` / `sim.setCell`. Must leave a large clear interior for play.
- `presets.js` (optional): data for scene presets; gameplay may also own presets.

## Gameplay — `web/src/game/game.js`

```js
export class Game {
  constructor({ sim, renderer, canvas })
  start()                 // attach input listeners
  stop()
  update(dt)              // called every frame; updates camera, raycast, brush, audio
  get camera()            // camera object for Renderer.render
  get selection()         // selection object for Renderer.render
  get paused()            // bool
  getState()              // { selected, brush, paused, cameraMode, fps? }
}
```

- WASD move, mouse look (pointer lock on canvas click), Space up, Ctrl/C down, Shift sprint.
- Left click / hold: place selected material at crosshair hit; right click / hold: erase.
- Mouse wheel: brush radius 0..5. Number keys 1–9 select hotbar; `[`/`]` cycle; `R` reset; `P` pause; `H` help.
- Uses `ui` from `../ui/bridge.js` for HUD updates and listens to `ui.on('select'|'preset'|'action', cb)`.
- Procedural WebAudio SFX only (no external files), muted by default until user gesture.

## UI bridge — `web/src/ui/bridge.js`

```js
export const ui = {
  setText(id, text),
  setSelected(id), setBrush(radius), setPaused(bool), setStats(obj),
  setHover({ hit, mat, x, y, z }), toast(text), setAudio(on), setMode(mode),
  on(event, cb), emit(event, detail),
}
```

Events: `select` (material id), `preset` (preset id: `diorama`|`volcano`|`geyser`|`glacier`|`reactor`|`chemistry`), `action` (`reset`|`pause`|`help`|`audio`|`photo`|`close-help`|`touch-erase`|`brush-down`|`brush-up`).

## Shell — `web/src/main.js`

Boots `Sim`, `Renderer`, `buildDiorama`, `Game`; runs the frame loop; handles loading/error overlays; exposes `window.__elemental` for QA (`{ sim, renderer, game, ready, fps, frameMs }`).
