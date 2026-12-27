# Blood Audit — Elemental Sandbox 3D

Date: 2026-12-27
Scope: research-only audit of how far Blood 0.0.22 (installed) / Blood `dev` (repo) can take over the project's JavaScript shell, and what the minimal unavoidable JS host shim is.
Project audited: `C:\Users\PC\admin\elemental-sandbox-3d` (read-only; no project files were modified).
Scratch proofs: `C:\Users\PC\AppData\Local\Temp\opencode\blood-audit-scratch\` (`hostprobe`, `audioprobe`, `uiprobe`, `blood-repo` clone of `anomalyco/blood` branch `dev`).
Docs read: `blood-SKILL.md`, `blood-ffi.md`, `blood-targets.md` (in `%TEMP%\opencode`), `blood guide ffi` content, repo `docs/guide/ffi.md`, `docs/guide/ui.md`, `pkg/{gpu,shader,materials,noise,motion,color,audio,abi,ui,ui/web}/README.md` and key sources, `tools/ui-preview/README.md`, `site/README.md`.

---

## 0. Verdict in one paragraph

**Everything the project currently does in JavaScript can be moved into Blood, except a thin browser host shim that cannot be avoided by any wasm language.** Blood 0.0.22 wasm32-unknown-unknown cdylibs can import JS host functions through `extern service` + `ffi.symbols` + `ld_flags: ["--allow-undefined"]` (proven end-to-end in `hostprobe`), pass strings/WGSL/structs/slices across the boundary, re-enter wasm from host callbacks, and grow memory. Blood's own packages cover audio synthesis (`pkg/audio`), colour science (`pkg/color`), procedural noise (`pkg/noise`), easing/springs (`pkg/motion`), a GPU command/handle model with an in-memory simulator (`pkg/gpu`), WGSL-as-data with a CPU reference for a subset (`pkg/shader`), shader-struct layout derives (`pkg/abi`), and a complete browser UI host (`pkg/ui` + `pkg/ui.web`, zero wasm imports, ~122 KB of Blood-maintained JS host). There is **no browser WebGPU backend driver in Blood**; the intended path (stated in `pkg/gpu/README.md`) is that the hardware last mile stays outside `pkg/gpu`, so a Blood-side `layer WebGpu(): Gpu` calls a JS WebGPU shim via `extern service` imports. The minimal shim is roughly **25–35 KB of JS** (WebGPU call executor, DOM/event bridge, WebAudio PCM output, rAF + wasm instantiation), replacing ~200 KB of `web/src` JS logic plus ~45 KB of WGSL-in-JS and the HTML/CSS-driven HUD logic. Per frame the shim executes ~50–75 flat calls from Blood (mostly WebGPU), which is negligible overhead.

---

## 1. Can a Blood wasm cdylib import JS host functions?

**Yes. Proven with a working wasm module.**

### What was needed

`hostprobe/package.blood`:

```blood
Package {
    name: "hostprobe"
    src: "src"
    entry: "main.root"
    caps: []
    ffi: Ffi {
        symbols: ["host_*", "probe_*"]
        common: Link { ld_flags: ["--allow-undefined", "--export-memory"] }
    }
}
```

`hostprobe/src/main.blood` (excerpt):

```blood
namespace main;

@repr(C) @derive(Copy)
pub struct Frame { pub time: f32, pub width: u32, pub height: u32, pub pad: u32 }

extern service Host {
    fn log_num(v: f64) = "host_log_num"
    fn log_str(p: [u8]) = "host_log_str"
    fn add(a: i32, b: i32) -> i32 = "host_add"
    fn tick(dt: f32) -> f32 = "host_tick"
    fn submit(f: Frame) = "host_submit"
    fn reenter(depth: u32) -> u32 = "host_reenter"
    fn big(v: u64) -> u64 = "host_big"
}

@export("probe_root")
pub fn root() -> u32 { 0x50524F42 }

@export("probe_run")
pub fn run(x: i32) -> i32 needs { Host } { ... }
```

Build command (from `hostprobe/`):

```sh
blood check
blood build --emit cdylib --target wasm32-unknown-unknown --release -o probe.wasm
```

### The `ffi.symbols` rule that caused the earlier failure

The compiler gate is in `compiler/drive_core/workspace/native_link.blood` (`pkg_symbols_gate_inner`, `pkg_symbol_admitted`): **every `extern service` binding name and every `@export("name")` in the package's own sources must be admitted by `ffi.symbols`** (exact name or trailing-`*` prefix glob; `"@indirect"` is exact-only). The earlier error

```
ffi.symbols does not admit C symbol root (named in root.blood)
```

means a source file named an `extern` binding or `@export` whose symbol was `root` (e.g. `@export("root")` or an extern fn without a matching prefix) while `symbols` only listed something like `["sim_*"]`. Fix: list every imported symbol prefix **and** every exported symbol prefix, e.g. `symbols: ["host_*", "probe_*"]`. `ffi.symbols: []` is a closed gate (admits nothing).

### What the build emits

`WebAssembly.Module.imports` for `probe.wasm`:

```json
[{"module":"env","name":"host_add","kind":"function"},
 {"module":"env","name":"host_big","kind":"function"},
 {"module":"env","name":"host_log_num","kind":"function"},
 {"module":"env","name":"host_log_str","kind":"function"},
 {"module":"env","name":"host_reenter","kind":"function"},
 {"module":"env","name":"host_submit","kind":"function"},
 {"module":"env","name":"host_tick","kind":"function"}]
```

`WebAssembly.Module.exports`:

```
memory, __wasm_call_ctors, blood_alloc, blood_free, __blood_last_trap_ptr,
probe_bool, probe_f64, probe_grow, probe_i64, probe_leaf, probe_root, probe_run, probe_trap
```

Notes:
- Import module is always `"env"`; import name is the C symbol from `= "host_xxx"`.
- `memory` is exported even without `--export-memory` in 0.0.22 cdylib builds (verified with `probe_noexp.wasm`); keep `--export-memory` for explicitness and forward-compat (docs list it).
- `__wasm_call_ctors` is exported and should be called once after instantiation (the project's `sim.js` already does this).
- `blood_alloc(n, 16)` / `blood_free(p, n)` are exported for host-side scratch buffers in wasm memory.
- `common: Link { ld_flags: [...] }` must live in the package that is being built (docs: "needs own package"); a dependency cannot inject `--allow-undefined` into the root link.

### Runtime proof (Bun 1.4.5, `hostprobe/probe.mjs`)

```
run 42
log [["num",2],["str","hello from blood"],["tick",0.5],["num",1],
     ["frame",1.5,1280,720],["reenter",2,20],["num",20],["big","-16"],["num",0],["add",2,40]]
trap: RuntimeError Unreachable code should not be executed
after trap alive: 10
```

This proves, in one module:
- `i32`, `u32`, `f32`, `f64`, `u64`/BigInt, `bool` (0/1) cross correctly.
- `[u8]` passes as `(ptr, len)`; `str` is sent as UTF-8 bytes via `std.bytes.of_str(s)`.
- `@repr(C)` structs pass by pointer (`host_submit(Frame)` read `time=1.5, width=1280, height=720`).
- A host import can call back into an exported Blood function (re-entrancy works: `host_reenter` called `probe_leaf`).
- `u64` arrives in JS as a **signed** BigInt (`0xFFFFFFFFFFFFFFF0` printed as `-16`); normalize with `BigInt.asUintN(64, x)`.
- A Blood trap surfaces as `WebAssembly.RuntimeError` with no message; the instance stays usable afterwards.
- Memory growth works (`probe_grow(2_000_000)`: 1,114,112 → 3,080,192 bytes); JS views over `memory.buffer` must be refreshed after any call that may allocate (observed detachment in `uiprobe`).
- WGSL text can live in Blood as a raw string constant (`const WGSL: str = r"..."`) and be passed to a host import as a `[u8]` slice (proven: 321 bytes reached JS intact).

---

## 2. What `pkg/ui.web` provides

Source: `pkg/ui/web/` (repo) and the 0.0.22 cache copy under `%LOCALAPPDATA%\blood\pkgs\3d91bc78…`.

### Contents

- `surface.blood` (~41 KB): `ui.web.Surface<Msg>` over headless `ui.Scene` + `ui.Window`. `Surface.open/step/step_with/edit/edit_with`, `write_header`, and `copy_{quads,tris,icons,runs,glyphs,strokes,images,clips,text,controls,names,surfaces}`. A 128-byte (32-word) `FrameHeader` describes exact plane counts, focus, wakeup (`Idle | At | Now`), modal state, etc. Zero wasm imports; grows planes on demand via `blood_alloc`/`blood_free`.
- `js/host.js` (52,748 B): `start(opts)` host entry. Requires DOM elements `#surface`, `#access`, `#back`, `#labels`; creates overlay canvases (`#overlay`, `#overlay-labels`, `#access-overlay`), live regions, an accessibility mirror (real HTML buttons/inputs for screen readers and IME), pointer/keyboard/focus routing, timers/rAF scheduling driven by `ui.Wakeup`, and loads `surface.wasm`.
- `js/window.js` (13,566 B): `openWindow(bytes, width, height, reduced)` — instantiates the wasm with **zero imports**, calls `__wasm_call_ctors`, `open_surface(w, h, reduced)`, pulls planes into wasm-allocated buffers, exposes `step/edit/read_*/close`.
- `js/render.js` (43,385 B): quad/label renderer — WebGPU when `navigator.gpu` exists (line 864), Canvas 2D fallback; text runs, rounded clips, icons, strokes, images.
- `js/editor.js` (7,425 B): UTF-16 ↔ UTF-8 DOM input bridge for text fields (IME, selection, undo).
- `js/abi.js` (4,138 B): wire constants/offsets; `js/trap.js` (1,241 B): decodes `__blood_last_trap_ptr()` on trap.
- `js/abi_check.js` (14.8 KB) and `js/window_render_test.js` (320 KB) are dev/test files, not runtime.

Runtime JS host total: **~122.5 KB raw** (host + window + render + editor + abi + trap). No npm, no bundler.

### Does it work in 0.0.22?

Yes. Scratch `uiprobe` (deps: `ui.web` + `Grant { via: ["ui.web", "ui"], allow_ffi: true, allow_callbacks: ["blood_ui_live_relayout_cb"] }`) built a minimal counter app with `open_surface/close_surface/step_surface/read_surface_text/read_surface_quads`:

```
ok: check
ok: built main -> ui.wasm        (723,418 bytes)
IMPORTS []
step ret 1 header [2,0,2,0,0,2,0,0,0,0,22,1,22,0,0,0]
text bytes 22 "Clicked 0 timesAdd one"
quads 2
close 1
```

So a Blood app can run its whole UI in the browser via `pkg/ui` + `ui.web`: Blood owns layout, widgets, text, focus, animation, accessibility tree; the JS host only rasterises the frame planes and mirrors semantics into hidden DOM controls.

### Is it suitable for this game's HUD?

Honest assessment:

- **What it is good at:** a complete, Blood-owned, accessible UI with layout, buttons, text fields (search box), scrolling/virtual lists (`v.list`), grids (`v.grid`), canvas vector drawing (`v.canvas`), animations/springs, keyboard focus, IME, screen readers. A hotbar of 108 materials, category chips, search field, preset buttons, help overlay, toasts and stats readouts are all expressible in `ui.View<Msg>`. A touch joystick can be a `v.canvas` widget with pointer drag messages (or a custom overlay), though it is not a built-in widget.
- **What it is not:** it is a whole-window UI host, not a DOM widget toolkit. It draws into its own `#surface` element (WebGPU or 2D canvas) and does not style existing HTML/CSS. The current HUD is 36 KB of hand-tuned `hud.css` + 16 KB `index.html` with a specific look (glass panels, swatches, mobile layout). Moving to `ui.web` means rebuilding that look in `ui.Style`/`ui.kit` and accepting Blood's renderer for UI, plus a 723 KB wasm module (vs 124 KB sim) and 122 KB of host JS. It also owns its own rAF/timer loop and input routing, which must coexist with the game canvas (pointer lock, drag-to-look, touch stick) — doable by placing `#surface` as an overlay and forwarding uncovered pointer events, but it is integration work.
- **Direct DOM via host imports** keeps the existing HTML/CSS pixel-for-pixel, needs only ~150–250 lines of DOM shim, and lets Blood own 100% of HUD state and mutations (text, classes, hidden, style vars, creating the 108 slots, filtering, toasts). The HTML/CSS becomes static presentation with no logic.

**Recommendation:** use direct DOM host imports for the existing HUD (smaller, preserves the look, less risk). Treat `ui.web` as the strategic option if/when the HUD is redesigned as a Blood-native UI (e.g. a settings/help screen or a full UI rewrite); it is the only way to have the UI *layout and widgets themselves* written in Blood without hand-rolling a DOM shim.

---

## 3. What `pkg/gpu` provides, and how WebGPU is reached from Blood

### `pkg/gpu` (pure Blood, zero FFI, `caps: []`)

- `handles.blood`: **linear** handles `Buffer, Texture, Shader, Pipeline, ComputePipeline, BindGroup, BindGroupBuilder, Encoder, ComputePass, RenderPass, CommandBuffer`; usage bitmasks (`BUF_*`, `TEX_*`), `TextureFormat`, `BufferDesc`, `TextureDesc`, `RenderPipelineDesc`, `LoadOp/StoreOp`, `ClearColor`, `Error`. Forgetting to destroy or failing to end/finish a pass is a compile-time error (observed: `linear_not_consumed: linear value 'enc' must be consumed before scope exit`).
- `service.blood`: `pub service Gpu` — `device_gen`, `create_buffer/destroy_buffer/write_buffer/read_buffer`, `create_texture/destroy_texture`, `compile_shader(ShaderFormat.Wgsl, bytes)`, `create_render_pipeline`, `begin_bind_group/bind_buffer/bind_texture/build_bind_group`, `begin_encoder`, `copy_buffer/copy_buf_to_tex/copy_tex_to_buf`, `finish`, `begin_compute/…`, `begin_render(target, load, store, clear)`, `set_render_pipeline`, `set_render_bind_group`, `set_vertex_buffer`, `set_index_buffer`, `set_scissor`, `draw`, `draw_indexed`, `end_render`, `submit -> Fence`, `poll_fence`, `wait_fence`.
- `layout.blood`: power-of-two alignment checks, `RowLayout` (256-byte WebGPU row align), `copy_rows`, `DeviceBox`.
- `lease.blood`: generational `LeaseTracker` for deferred resource release under out-of-order completion.
- `ring.blood`: `FrameRing` per-frame bump allocator with fences.
- `cache.blood`: `CacheKey` (BLAKE3), bounded `LruIndex`, `CacheHeader`.
- `sim/`: sealed `Gpu.Sim` layer (`pub layer Gpu.Sim(): Gpu, SimGpuTape`) — in-memory simulator with fault injection, deferred fences, device loss, and a canonical `SimOp` tape. Hot paths carry `@budget(max_heap_allocs: 0)`.

**No browser WebGPU backend exists in the Blood repo.** `pkg/gpu/README.md` says verbatim: *"Backend drivers (Metal, D3D12, Vulkan/wgpu, browser WebGPU) stay outside this package and own the hardware last mile."* The only WebGPU JS in the repo is `pkg/ui/web/js/render.js` (UI quad renderer) and `pkg/ui/linux/wgpu_linux.c` (native wgpu-native for the Linux desktop shell). There is no `navigator.gpu` driver for `service Gpu`.

**Intended way to call WebGPU from Blood wasm:** declare an `extern service WebGpu` whose functions mirror the WebGPU calls you need, implement a Blood `pub layer WebGpu.Host(): gpu.Gpu` on top of those imports (so renderer code is written against `gpu.Gpu` and tested headlessly with `provide { gpu.Gpu.Sim }`), and let the JS shim execute the raw WebGPU calls. `Gpu.Sim` was verified to compile and run inside a wasm32-unknown-unknown cdylib (`audioprobe`: `ap_gpu() -> 0`, buffer write → copy → submit → poll → readback round-trip).

### WGSL in Blood

- WGSL sources can be Blood string constants (raw strings `r"..."` or `"""..."""`) and passed to the host as `[u8]` slices (proven: `probe_wgsl` passed a 321-byte module with `struct`, `@group/@binding`, `@vertex/@fragment`).
- `pkg/shader` is WGSL-as-data with a `struct Params` control schema, uniform packing (`pack_frame`, `pack_params`), a bounded module (256-iteration loop guard), and a CPU reference interpreter. Its CPU subset has **no matrices, arrays, pointers, textures, or user structs besides `Params`**, so the project's raymarch/post/effects shaders (storage buffers, 3D textures, bind groups) cannot be CPU-verified by it; `shader.load_module` falls back to a `GpuOnly` shader that still carries the schema and bounded source. It is a good fit for standalone fullscreen post/effect shaders written in the `shade(uv, px)` style, and for golden-image tests of those.
- `pkg/abi` provides `@derive(abi.Wgsl)` / `abi.Hlsl` / `abi.Metal` / `abi.C` layout calculation and shader struct declarations, so the Blood structs that build uniform buffers (`Globals`, `Post`, `FxFrame`, material table) can be checked against WGSL layout at compile/test time instead of hand-counted float offsets.

---

## 4. What `pkg/audio`, `pkg/color`, `pkg/materials`, `pkg/noise`, `pkg/motion`, `pkg/abi` offer

### `pkg/audio` — pure Blood DSP, zero FFI

- `core/`: `Buffer` (silent, frames, onset, WAV encode/decode i16/i24/f32, mono/stereo, arbitrary-channel PCM16), polyphase Blackman-sinc resampling, FFT (radix-2, checked variants), Hann window, `Ring` (fixed-capacity power-of-two mono PCM ring buffer), groove/harmony helpers, Foley-to-beat sync.
- `dsp/`: `PolyBlepOsc` (Sine/Saw/Pulse/Tri), `UnisonSupersaw`, `WarmSubOsc`, `ChipOsc`/`ChipVoice` (NES/GameBoy), `ModalVoice` (16-mode modal resonators incl. inharmonic bell), `FmVoice` (24-voice FM), `PluckVoice` (Karplus-Strong), `AnalogPolySynth`, `FormantFilter`/`VocalVoice`, `ReeseBass`, `BraamHorn`, `SwellBank`, `CinemaDrum`, `CytomicSvf`, `LadderFilter`/`Ladder2x`, `Hp4`, `TapeSaturator`, `Convolver`/`StereoConvolver`, `EnsembleChorus`, `TapeDrift`, `GritFx`, dynamics/limiting, automation, level metrics, pitch tools.
- `score/`: declarative `Score`, `Rack`, typed specs, offline/stem/seamless-loop bounces.
- `verify/`: BS.1770-4 LUFS, true-peak, LRA, spectral balance, click/seam QA, critic.
- **Can it run in Blood wasm and output PCM to WebAudio?** Yes. `audioprobe` (deps: audio, color, noise, motion, gpu) built for wasm32-unknown-unknown with zero imports and rendered 48,000 frames of a 440 Hz PolyBLEP saw in **0.79 ms** (peak 0.982, RMS 0.570) into a host-allocated `f32` buffer in wasm memory. JS can copy that buffer into an `AudioBufferSourceNode`/`AudioWorklet` via `postMessage` (or a `ScriptProcessorNode` calling an export synchronously). Blood owns all synthesis; JS only moves PCM bytes to the audio device.
- 0.0.22 caveat: the cached `audio` package declares `caps: [.Fs]` (WAV file I/O), so the root package needs `caps: [.Fs]` and `blood pkg add audio --caps Fs` (`Dep { name: "audio", source: .Blood, caps: [.Fs] }`). The `dev` repo has already changed it to `caps: []`. The DSP path compiled and ran fine in wasm despite the capability.

### `pkg/color`

`Rgb`/`Rgba`, `Transfer` (Linear/Srgb/Rec709/Gamma22/24/Pq/Hlg), `from_srgb_u8`/`to_srgb_u8`, packed `0xRRGGBBAA`, premultiply, relative luminance/contrast; `Primaries` (Rec709, sRGB, DisplayP3, Rec2020, ACES AP0/AP1), `ColorSpace` conversion with Bradford adaptation, `white_balance`; `exposure`, `LiftGammaGain`, `Levels`, `Perceptual` (Oklab hue/sat/lightness/vibrance); shape-preserving `Curve`; `.cube` LUT parse/sample; CSS/OKLCH parsing. Per-pixel ops are `@budget(max_heap_allocs: 0)`. Use it for the material palette (sRGB→linear), emissive/glow derivation, HUD swatch colours, ACES/tonemap constants, and photo/thumbnail grading.

### `pkg/materials`

20-material SI-metre OpenPBR 1.0 catalog + deterministic seamless procedural surface recipes (`materials.catalog()`, `materials.find(slug)`, `materials.eval_recipe(recipe, x_m, y_m, seed)`), zero-FFI, allocation-free, depends only on `pkg/noise`. Not a chemistry table — it is a PBR surface-detail generator. Useful if the renderer later adds procedural surface detail (wood grain, brushed metal, plaster, marble) or for HUD/diorama material swatches; the chemistry material table stays project-owned.

### `pkg/noise`

Deterministic seeded value/Perlin/simplex/Worley noise (2D–4D), fBm/turbulence/ridged fractals, domain warp with derivative pullback, divergence-free curl 2D/3D, AE-style `LayerFractal`, tileable periodic value/Perlin/fBm/Worley/Gabor. Allocation-free with analytic gradients. Use for particle turbulence, fire/smoke drift, camera shake, procedural sky/cloud variation, crystal/ore placement, HUD grain.

### `pkg/motion`

`Spring`, `Value` (rest/retarget/advance), closed-form `Pose`/`segment`/`sample`/`retarget_at`/`settle_within`, designer spring tokens (`INSTANT`…`CAMERA`), analytic `Ease` presets (`snap`, `whip`, `glide`, `crisp`, `exit`), `ease_at`/`ease_eval`, measured `Reach` paths and `Pulse` timing. Use for the camera intro (replacing the hand-written `easeInOut` in `camera.js`), HUD panel/toast transitions, brush radius spring, adaptive-resolution smoothing.

### `pkg/abi`

`@derive(abi.C, abi.Metal, abi.Wgsl, abi.Hlsl)` layout calculation and prototype/header generation; `abi.C.c_decl`, `abi.c_header`, `@derive(bind.Pack)`. Use `@derive(abi.Wgsl)` on uniform structs to keep Blood-side packing and WGSL declarations in sync.

---

## 5. Minimal unavoidable JS host shim and proposed host ABI

### What truly cannot be done in Blood

Blood compiles to wasm32-unknown-unknown with no browser bindings and no syscalls. Blood cannot, by itself:
1. call `navigator.gpu` / WebGPU object methods (JS objects, promises, descriptors);
2. touch the DOM (elements, classes, attributes, events, pointer lock, canvas `toBlob`);
3. create/feed a WebAudio graph or audio device;
4. schedule `requestAnimationFrame`, instantiate the wasm module, or read `performance.now`/`devicePixelRatio`/`matchMedia`;
5. hold JS views over wasm memory across `memory.grow`.

Everything else — renderer state, pipeline/bind-group creation order, uniform packing, command encoding, WGSL text, adaptive resolution, profile detection, HUD state and DOM mutation decisions, input state machines, camera, brush, presets metadata, audio synthesis, effects, scene, sim — is logic and belongs in Blood.

### Calling convention

- **JS → Blood:** exported functions with flat C ABI. `u32`/pointers as numbers (`>>> 0`), `u64` as BigInt, `f32/f64` as numbers, `bool` as 0/1. Strings/buffers passed as `(ptr, len)` into wasm memory (JS copies immediately; never retains the pointer).
- **Blood → JS:** `extern service Host` imports, all in module `env`, flat scalar args only. Handles are `u32` IDs minted by Blood (or by the shim for host objects); no JS objects cross. Descriptors are packed into wasm memory as `@repr(C)` structs / `u32` arrays and passed as `(ptr, len)`.
- **One entry point per frame:** JS rAF calls `app_frame(now_ms)`; Blood drives the entire frame and calls host imports as needed. JS never calls renderer/game/audio functions directly.
- **Events:** JS listeners translate DOM events into numeric `app_event(kind, a, b, c, d)` calls (and `app_text_event(kind, ptr, len)` for UTF-8 text). Blood owns all event semantics (hotkeys, pointer lock state, touch stick, search filtering, clicks).
- **Memory:** JS refreshes any cached `Uint8Array`/`Float32Array` views whenever `memory.buffer` changes; Blood never holds JS views.

### Proposed host import list (module `env`)

WebGPU (`wgpu_*`) — the shim is a thin executor; Blood decides everything:

```text
wgpu_init() -> u32                         // request adapter+device+context+format; 0 ok, else error code
wgpu_device_info(ptr, cap) -> u32          // UTF-8 adapter description (for profile detection / stats)
wgpu_preferred_format() -> u32             // format enum
wgpu_create_shader_module(ptr, len) -> u32 // WGSL bytes from Blood
wgpu_create_buffer(size, usage) -> u32
wgpu_create_texture(w, h, format, usage) -> u32
wgpu_create_sampler(desc_ptr) -> u32
wgpu_create_bind_group_layout(entries_ptr, count) -> u32
wgpu_create_pipeline_layout(bgl_ids_ptr, count) -> u32
wgpu_create_render_pipeline(desc_ptr) -> u32   // shader ids, entry points, format, blend, topology
wgpu_create_bind_group(layout_id, entries_ptr, count) -> u32
wgpu_write_buffer(buf_id, offset, ptr, len)
wgpu_write_texture(tex_id, ptr, len, bytes_per_row, w, h)
wgpu_begin_frame() -> u32                  // getCurrentTexture().createView() -> target id (0 on failure)
wgpu_begin_pass(target_id, load_op, clear_ptr) -> u32
wgpu_set_pipeline(pass, pipe_id)
wgpu_set_bind_group(pass, index, bg_id)
wgpu_draw(pass, vertex_count, instance_count, first_vertex, first_instance)
wgpu_end_pass(pass)
wgpu_submit()                              // finish encoder + queue.submit
wgpu_destroy_buffer(id) / wgpu_destroy_texture(id)
wgpu_surface_resize(w, h)                  // canvas.width/height + context reconfigure if needed
wgpu_push_error_scope() / wgpu_pop_error_scope() -> u32  // optional validation
```

DOM (`dom_*`) — element handles are small `u32` IDs registered once at boot:

```text
dom_register(id_ptr, id_len) -> u32        // getElementById -> handle (0 missing)
dom_create(tag_ptr, tag_len, parent, before) -> u32
dom_remove(el)
dom_set_text(el, ptr, len)
dom_set_class(el, ptr, len, on)
dom_set_attr(el, name_ptr, name_len, val_ptr, val_len)
dom_set_style(el, prop_ptr, prop_len, val_ptr, val_len)
dom_set_hidden(el, hidden)
dom_set_value(el, ptr, len)                // input value (search box)
dom_set_checked(el, on)
dom_focus(el) / dom_blur(el)
dom_scroll_left(el, x)
dom_set_tab_index(el, n)
dom_set_disabled(el, on)
dom_toast(ptr, len)                        // or composed from set_text/set_class
dom_request_pointer_lock(on)               // canvas.requestPointerLock / document.exitPointerLock
dom_canvas_to_blob()                       // triggers PNG download (photo)
dom_reload()
dom_measure(el, ptr) -> u32                // getBoundingClientRect -> 4 f32 (touch stick radius)
```

Audio (`audio_*`):

```text
audio_unlock() -> u32                      // create AudioContext on first user gesture; returns sample rate
audio_set_enabled(on)
audio_submit(ptr, frames, channels)        // interleaved f32 PCM from Blood -> JS queue/worklet
audio_state() -> u32                       // 0 suspended, 1 running, 2 unavailable
```

Misc (`host_*`):

```text
host_log(level, ptr, len)
host_now_ms() -> f64                       // optional; app_frame already receives now_ms
host_viewport(ptr)                         // writes cssW, cssH, dpr, coarse-pointer flag, reduced-motion flag
host_storage_get(key_ptr, key_len, out_ptr, cap) -> u32
host_storage_set(key_ptr, key_len, val_ptr, val_len)
host_raf_hint(ms)                          // optional: request a timer wakeup when idle
```

### JS → Blood exports

```text
app_boot(seed: u32) -> u32                 // build world, renderer, HUD, audio state; 0 ok
app_frame(now_ms: f64) -> u32              // whole frame: input -> sim -> fx -> audio -> render -> HUD
app_event(kind: u32, a: i32, b: i32, c: i32, d: i32)   // key/pointer/wheel/click/resize/lock/visibility/audio
app_text_event(kind: u32, ptr: u32, len: u32)          // search input, paste
app_audio_render(out_ptr: u32, frames: u32) -> u32     // optional pull model if not using audio_submit
app_photo_result(ok: u32)
```

### Size and call-count estimate

- **Shim size:** WebGPU executor ~250–400 lines (~10–14 KB), DOM bridge ~150–250 lines (~6–10 KB), input listeners ~100 lines (~4 KB), audio output ~80 lines (~3 KB), boot/rAF/memory ~80 lines (~3 KB). **Total ~25–35 KB raw (~8–12 KB gzipped)**, versus ~200 KB of current `web/src` JS logic + ~45 KB of WGSL-in-JS. Static `index.html` + `hud.css` can remain as presentation (no logic) or be generated by Blood through `dom_*`.
- **Per-frame host calls:** WebGPU ~45–60 (8–10 `write_buffer`, 1 `begin_frame`, 1 `begin_pass` per pass × 7–9 passes, 2–3 calls per pass, `end_pass`, `submit`, occasional `create_texture` on resize); DOM 0–10 (dirty-flag driven; stats update every 0.2 s); audio 1–2 chunks per frame. **~50–75 calls/frame**, each a flat wasm→JS call (tens to low hundreds of ns), so well under 0.05 ms/frame of call overhead.
- **Audio output model:** preferred — Blood synthesizes into a ring buffer in wasm memory and calls `audio_submit(ptr, frames, 2)` with ~1024–2048-frame stereo chunks; JS copies into an `AudioBuffer` and schedules with a small lookahead (or transfers to an `AudioWorklet` via `port.postMessage`). Fallback — `ScriptProcessorNode.onaudioprocess` calls `app_audio_render(ptr, frames)` synchronously. Avoid SharedArrayBuffer (needs COOP/COEP headers).

---

## 6. Blood language/compiler limitations found (with evidence)

1. **`let mut` is removed in 0.0.22** — `[load] rejected old_syntax: 'let mut' was removed; write 'let' instead` (observed in `audioprobe`). Locals are mutable until borrowed.
2. **No slice returns from `@export`** — return a pointer + length (pack in `u64`) or use `std.arena.SlabArena` / `std.hot` boxes as the sim already does (`fx_particles_ptr`, `fx_frame_ptr`). `[T]` params are `(ptr, len)`.
3. **`u64` crosses as signed BigInt** — `0xFFFFFFFFFFFFFFF0` arrived as `-16n`; use `BigInt.asUintN(64, x)` in JS or prefer `u32` handles/pointers in hot paths.
4. **Traps are opaque** — `WebAssembly.RuntimeError: Unreachable code should not be executed` with no Blood message; the instance stays alive (proven). `__blood_last_trap_ptr()` (exported) plus `pkg/ui/web/js/trap.js` decodes trap records; native builds have `blood_last_trap_code()`.
5. **Memory growth detaches JS views** — observed in `uiprobe` (`TypeError: Underlying ArrayBuffer has been detached from the view`); refresh views after any call that can allocate.
6. **Single-threaded wasm** — `Tasks.width() == 1` on wasm32 (docs/guide/concurrency.md); no pthreads. An AudioWorklet cannot call into the same wasm instance synchronously; use chunked `postMessage` or main-thread pull.
7. **No WASI on wasm32-unknown-unknown** — `std.sys.Fs`/`Stdio` are not available; `pkg/audio` in 0.0.22 requires `caps: [.Fs]` at the manifest level (for WAV file I/O) even if only DSP is used; the DSP path links fine. `dev` repo already dropped the cap.
8. **`ffi.symbols` gate** — must list every extern binding and every `@export` name (exact or trailing `*`); `[]` admits nothing; `"@indirect"` is exact-only. `ld_flags` must be in the built package's own manifest.
9. **Stored closures cannot capture** (SKILL pitfalls); `fn(..)` types cannot capture. Inline closures `{ x => ... }` work. Not a blocker for this project (no callback-heavy APIs needed; host imports replace callbacks).
10. **`pkg/shader` CPU subset is narrow** — no matrices, arrays, pointers, textures, or user structs besides `Params`; raymarch/post/effects shaders are `GpuOnly` there. `pkg/shader` is for `shade(uv, px)`-style fullscreen shaders and golden tests, not the existing pipeline.
11. **`pkg/gpu` has no WebGPU driver** — `Gpu.Sim` is an in-memory simulator; the browser backend must be a Blood layer over `extern service` imports. Linear handles enforce consume-on-every-path (good, but requires `catch`/`discard_encoder` discipline; seen in `audioprobe`).
12. **`pkg/ui.web` is a whole-window host** — requires `#surface/#access/#back/#labels`, loads `surface.wasm`, draws its own canvas (WebGPU/2D), and mirrors accessibility into hidden DOM controls. It is not a drop-in DOM widget library for the existing HTML/CSS HUD.
13. **Wasm size** — `ui.web` app: 723 KB; audio+noise+color+motion+gpu probe: 150 KB; sim: 124 KB; minimal host-import probe: 10 KB. Budget accordingly if all packages are linked into one module.
14. **Version drift** — installed compiler is 0.0.22; the `dev` repo (0.0.23 snapshot docs) has syntax/API changes (e.g. `audio` caps, `let mut`). Pin to 0.0.22 behavior when writing code now; re-verify on upgrade.
15. **Performance** — not benchmarked for the full renderer-in-Blood path; the sim already runs at target speed and `pkg/audio` rendered 48k samples in 0.79 ms. The wasm→JS call overhead is negligible; the real risk is Blood codegen quality for the renderer's per-frame uniform packing (a few hundred floats), which is small.

---

## 7. Prioritized migration plan

Guiding rule: keep the game working at every step; each phase moves one layer of logic into Blood and shrinks the JS shim. New Blood code lives in the existing `sim/` package (or a second Blood package linked into the same wasm) with `ffi: Ffi { symbols: ["host_*", "wgpu_*", "dom_*", "audio_*", "sim_*", "fx_*", "scene_*", "app_*"], common: Link { ld_flags: ["--allow-undefined", "--export-memory"] } }`.

### Phase 0 — Host-import ABI groundwork (low risk, enables everything)

1. Add the `extern service Host` declaration and `app_*` exports to `sim/src`; add `ffi` block + `ld_flags` to `sim/package.blood` (currently `symbols: ["sim_*"]` only).
2. Write the new JS shim `web/src/host.js` (~25–35 KB target): instantiate wasm with `env` imports, call `__wasm_call_ctors`, register DOM element handles, attach listeners that call `app_event`, run rAF → `app_frame(now_ms)`, implement `wgpu_*`/`dom_*`/`audio_*` executors.
3. Keep the old JS modules calling `sim_*` exports in parallel until each is replaced; `app_boot` can start as a no-op that returns dims.
4. Update `scripts/build-sim.mjs` (still `blood check`, `blood test`, release build) and `docs/ABI.md` (it currently says "zero host imports"; that changes).

### Phase 1 — Pure logic + audio (no WebGPU/DOM imports needed yet)

Move, in this order:
1. `web/src/scene/materials.js` → Blood table (names, categories, colours, emissive, roughness, metalness, opacity, density, descriptions, reactions, hotkeys). Export the 12-float GPU material buffer pointer + name/description string table; use `pkg/color` for sRGB→linear and swatch derivation. Delete the JS table (keep a thin test fixture only if tests need it).
2. `web/src/game/camera.js` + `presets.js` metadata/spawn + `game/sim-adapter.js` → Blood (`pkg/motion` for the intro ease). Delete `sim-adapter.js`, `diorama.js` wrapper.
3. `web/src/game/game.js` state machine → Blood: input state, pointer-lock/touch logic, brush, hotkeys, preset selection, photo/help/pause/audio actions, hover/selection state. JS only forwards events via `app_event`.
4. `web/src/game/audio.js` → Blood using `pkg/audio` (`PolyBlepOsc`, `ChipOsc`, `ModalVoice`, `CytomicSvf`, noise, envelopes) with the same SFX set (click, pour per material, fire, bubble, explosion, thump) plus optional ambience; output via `audio_submit` chunks. Delete `audio.js`.

### Phase 2 — Renderer + effects + shaders (the big Blood win)

1. Move `web/src/render/shaders/{raymarch,post,effects}.js` WGSL text into Blood string constants (or generated/assembled in Blood); pass to `wgpu_create_shader_module`.
2. Move `web/src/render/renderer.js` into Blood: profile detection, buffers/textures/bind groups/pipelines, uniform packing (use `@derive(abi.Wgsl)` structs), adaptive resolution, pass encoding, `wgpu_*` calls. Test the command stream headlessly with `pkg/gpu`'s `Gpu.Sim` by implementing the renderer against `service Gpu` and a `WebGpu.Host` layer.
3. Move `web/src/effects/effects.js` pipeline setup + frame uniform packing + draw calls into Blood (the `fx_*` simulation is already Blood). Delete `renderer.js`, `effects.js`, `shaders/*.js`.

### Phase 3 — HUD / DOM / shell

1. Move `web/src/ui/bridge.js`, `hotbar.js`, `shell.js`, and the HUD parts of `main.js` into Blood: build the 108 slots via `dom_create`, filter/search via `app_text_event`, stats/hover/toast/preset/help/error/boot overlays via `dom_set_text/class/attr/style/hidden`. Keep `index.html` + `hud.css` as static presentation (or generate the skeleton from Blood).
2. Delete `ui/*.js`, `main.js`, `ui/mock.js` (replace mock tests with Blood tests + shim-level tests).
3. Optional Phase 3b: rebuild the HUD in `pkg/ui` + `ui.web` if a Blood-native UI (layout/widgets in Blood, no HTML/CSS) is preferred over the existing look.

### Phase 4 — Adopt Blood's power (checklist)

- [ ] `extern service` host imports + `ffi.symbols` + `ld_flags` (proven pattern in `hostprobe`).
- [ ] `@export` ABI with `u32` handles, `(ptr,len)` slices, `f32/f64`, packed `u64`; `__wasm_call_ctors` called once; `blood_alloc/free` for scratch.
- [ ] `pkg/audio`: oscillators, modal/chip/FM voices, filters, noise, envelopes, `Ring`, FFT, WAV encode for offline tests, `verify` LUFS/true-peak QA of the SFX mix.
- [ ] `pkg/color`: sRGB/linear/Oklab/ACES conversions, exposure/LGG, LUTs, palette derivation.
- [ ] `pkg/noise`: Perlin/Worley/fBm/curl for particles, turbulence, shake, procedural detail.
- [ ] `pkg/motion`: springs/eases/tokens for camera intro, HUD transitions, adaptive resolution.
- [ ] `pkg/gpu`: `service Gpu` + linear handles + `Gpu.Sim` headless renderer tests; Blood `layer WebGpu.Host(): Gpu` over host imports.
- [ ] `pkg/shader`: WGSL-as-data + schema + CPU reference for post/effect shaders in the `shade(uv,px)` style; bounded loop guard.
- [ ] `pkg/abi`: `@derive(abi.Wgsl)` layout checks for `Globals`, `Post`, `FxFrame`, material buffer.
- [ ] `pkg/materials`: optional procedural PBR surface recipes for diorama/HUD detail.
- [ ] `pkg/ui` + `pkg/ui.web`: optional Blood-native UI host (122 KB JS, zero wasm imports).
- [ ] SIMD128 (`simd<f32,4>`) in sim hot loops and audio; `@budget(max_heap_allocs: 0)` tests on hot paths.
- [ ] `blood test` / `blood lint` / `blood check` in the build script; `@derive(Copy, Eq)`, `std.hot` boxes, `std.arena.SlabArena`, linear handles.
- [ ] Remove `web/src/ui/mock.js` and JS-only test doubles once Blood tests cover the same behavior.

### What stays as host shim (final state)

Only `web/src/host.js` (plus static `index.html`/`hud.css` if kept): wasm instantiation, `env` import implementations for `wgpu_*`, `dom_*`, `audio_*`, `host_*`, DOM event listeners → `app_event`, rAF → `app_frame`, memory-view refresh, audio chunk scheduling. No game logic, no renderer decisions, no shader text, no HUD state.

---

## 8. Observations about the current project (not modified)

- `web/public/sim.wasm` (124,389 B, same as `sim/sim.wasm`) exports only `sim_*` functions — **no `fx_*` exports**, although `sim/src/fx.blood` declares `fx_reset/fx_update/fx_project/fx_explode/fx_particles_ptr/fx_frame_ptr/fx_stats_ptr`. The checked-in wasm is stale relative to the source; `effects.js` silently disables the Blood effects path when `fx_update` is missing. Rebuild before relying on effects.
- `docs/ABI.md` and `docs/ARCHITECTURE.md` describe the core as "zero host imports"; adding `extern service` imports changes that contract and the docs must be updated in the same change.
- `sim/package.blood` currently has `ffi: Ffi { symbols: ["sim_*"] }` and no `common: Link`; adding host imports requires extending `symbols` and adding `ld_flags: ["--allow-undefined", "--export-memory"]`.
- `web/src` non-test JS is ~200 KB; WGSL-in-JS is ~45.5 KB; `index.html` + `hud.css` ~52 KB. The shim target (~25–35 KB) is roughly 1/6 of the current JS logic.
- `web/src/game/game.js` uses `Math.random()` for SFX variation and `performance.now()`; in Blood these become a seeded RNG and the `now_ms` passed to `app_frame` (deterministic, testable).
- `sim/src` has no `simd<` usage yet; SIMD128 is on by default for wasm32.

---

## 9. Proof artifacts (scratch, outside the project)

- `C:\Users\PC\AppData\Local\Temp\opencode\blood-audit-scratch\hostprobe\`: `package.blood`, `src/main.blood`, `probe.wasm`, `probe.mjs`, `probe2.mjs`, `probe3.mjs` — host imports, structs, re-entrancy, traps, memory growth, f64/i64/bool exports, WGSL string passing.
- `…\audioprobe\`: `package.blood` (deps audio/color/noise/motion/gpu), `src/main.blood`, `ap.wasm`, `probe.mjs`, `probe2.mjs` — 48k-frame PolyBLEP render in 0.79 ms, noise/color/motion calls, `Gpu.Sim` round-trip in wasm.
- `…\uiprobe\`: `package.blood` (ui.web + Grant), `src/main.blood`, `ui.wasm` (723,418 B), `probe.mjs` — zero-import `ui.web.Surface` step, header, text and quad readback.
- `…\blood-repo\`: shallow clone of `https://github.com/anomalyco/blood` branch `dev` used for `pkg/*` READMEs and sources.
