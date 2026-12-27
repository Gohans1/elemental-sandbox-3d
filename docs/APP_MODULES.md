# Blood App Modules (app/src)

All files are in `namespace app`. Shared types/constants live in `app/src/state.blood`.
Host imports live in `app/src/host.blood` (implemented by `web/host.js`, see `docs/HOST_ABI.md`).
Material table: `app/src/materials.blood` (`MATERIALS`, `MAT_COUNT`, `mat_by_id`, `mat_name`, `mat_key`, `mat_category`, `mat_fill_buffer`, `mat_id_by_key`).
Shaders: `app/src/shaders.blood` (`RAYMARCH_WGSL`, `POST_WGSL`, `EFFECTS_WGSL`).
Sim helpers: `sim.api_*` (package `elemental-sim`, namespace `sim`): `api_init`, `api_reset`, `api_step`, `api_place`, `api_place_box`, `api_raycast`, `api_copy_grid_slice`, `api_count`, `api_count_all_slice`, `api_tick`, `api_get_cell`, `api_set_cell`, `api_scene_diorama`, `api_scene_preset`, `api_fx_init_mem`, `api_fx_reset_mem`, `api_fx_update_mem`, `api_fx_project_mem`, `api_fx_explode_mem`, `api_fx_copy_particles`, `api_fx_copy_frame`, `api_fx_stats`, `api_fx_particle_count`.

## Module interfaces (exact signatures)

### render.blood
```blood
pub fn render_new() -> Render
pub fn render_init(mut r: Render, format: u32, info: str, coarse: u32, touch_points: u32, ua_mobile: u32, small_screen: u32) -> bool needs { Host }
pub fn render_resize(mut r: Render, css_w: f32, css_h: f32, dpr: f32) needs { Host }
pub fn render_set_dims(mut r: Render, w: i32, h: i32, d: i32) needs { Host }
pub fn render_update_grid(mut r: Render, grid: [u8]) needs { Host }
pub fn render_frame(mut r: Render, mut fx: FxGpu, sim: u64, cam: CameraView, sel: Selection, time: f32, now_ms: f64) needs { Host }
pub fn render_destroy(mut r: Render) needs { Host }
```
`render_frame` runs the adaptive-resolution logic (using `now_ms`), writes uniforms, runs scene -> bright -> blurH -> blurV (-> blurH2 -> blurV2 when `bloom_passes > 1`) -> composite. If `fx.ready` is true, composite targets `r.final_view` and then calls `fxgpu_render(mut fx, swap_view, r.final_tex, r.final_view, cam, time, r.render_w, r.render_h)`; otherwise composite targets `swap_view`. Ends with `Host.wgpu_submit()`.

### fx_gpu.blood
```blood
pub fn fxgpu_new() -> FxGpu
pub fn fxgpu_init(mut f: FxGpu, format: u32, mobile: bool) -> bool needs { Host }
pub fn fxgpu_resize(mut f: FxGpu, w: u32, h: u32, dpr: f32)
pub fn fxgpu_update(mut f: FxGpu, sim: u64, dt: f32, time: f32, cam: CameraView, width: u32, height: u32) needs { Host }
pub fn fxgpu_render(mut f: FxGpu, swap_view: u32, src_tex: u32, src_view: u32, cam: CameraView, time: f32, width: u32, height: u32) needs { Host }
pub fn fxgpu_explode(mut f: FxGpu, sim: u64, x: f32, y: f32, z: f32, power: f32, kind: u32) -> u32
```

### ui.blood
```blood
pub fn ui_new() -> Ui
pub fn ui_init(mut u: Ui) needs { Host }
pub fn ui_set_selected(mut u: Ui, id: u32) needs { Host }
pub fn ui_set_brush(mut u: Ui, radius: u32) needs { Host }
pub fn ui_set_paused(mut u: Ui, on: bool) needs { Host }
pub fn ui_set_stats(mut u: Ui, fps: f32, particles: u32, tick: u64, frame_ms: f32) needs { Host }
pub fn ui_set_hover(mut u: Ui, hit: bool, mat: u32, x: i32, y: i32, z: i32) needs { Host }
pub fn ui_toast(mut u: Ui, text: str) needs { Host }
pub fn ui_set_audio(mut u: Ui, on: bool) needs { Host }
pub fn ui_set_mode(mut u: Ui, mode: str) needs { Host }
pub fn ui_set_preset_active(mut u: Ui, preset_idx: u32) needs { Host }
pub fn ui_set_preset_name(mut u: Ui, name: str) needs { Host }
pub fn ui_set_material_name(mut u: Ui, name: str) needs { Host }
pub fn ui_set_boot(mut u: Ui, status: str, pct: f32, step: u32) needs { Host }
pub fn ui_hide_boot(mut u: Ui) needs { Host }
pub fn ui_show_error(mut u: Ui, badge: str, title: str, message: str, detail: str) needs { Host }
pub fn ui_hide_error(mut u: Ui) needs { Host }
pub fn ui_toggle_help(mut u: Ui) needs { Host }
pub fn ui_open_help(mut u: Ui) needs { Host }
pub fn ui_close_help(mut u: Ui) needs { Host }
pub fn ui_help_open(u: Ui) -> bool
pub fn ui_set_filter(mut u: Ui, filter: u8) needs { Host }
pub fn ui_set_query(mut u: Ui, q: str) needs { Host }
pub fn ui_handle_click(mut u: Ui, target: u32) -> Click
pub fn ui_tick(mut u: Ui, dt: f32) needs { Host }
pub fn ui_on_timeout_boot(mut u: Ui) needs { Host }
```
`Click` (in state.blood): `{ kind: u8, value: u32 }` — kind 0 none, 1 select material (value=id), 2 preset (value=index 0..5), 3 action (value=`ACT_*`), 4 filter chip (value=filter 0..5), 5 reload, 6 dismiss error, 7 help backdrop close.

### audio.blood
```blood
pub fn audio_new() -> Audio
pub fn audio_init(mut a: Audio)
pub fn audio_unlock(mut a: Audio) -> bool needs { Host }
pub fn audio_set_enabled(mut a: Audio, on: bool) needs { Host }
pub fn audio_toggle(mut a: Audio) -> bool needs { Host }
pub fn audio_click(mut a: Audio) needs { Host }
pub fn audio_pour(mut a: Audio, mat_id: u32) needs { Host }
pub fn audio_fire(mut a: Audio) needs { Host }
pub fn audio_bubble(mut a: Audio) needs { Host }
pub fn audio_explosion(mut a: Audio) needs { Host }
pub fn audio_thump(mut a: Audio) needs { Host }
pub fn audio_frame(mut a: Audio, dt: f32) needs { Host }
```

### game.blood
```blood
pub fn game_new() -> Game
pub fn game_init(mut g: Game, sim: u64, dims_w: i32, dims_h: i32, dims_d: i32, touch: bool, intro: bool) needs { Host }
pub fn game_start(mut g: Game, mut u: Ui, mut a: Audio) needs { Host }
pub fn game_update(mut g: Game, mut u: Ui, mut a: Audio, dt: f32) needs { Host }
pub fn game_select(mut g: Game, mut u: Ui, mut a: Audio, id: u32) needs { Host }
pub fn game_cycle(mut g: Game, mut u: Ui, mut a: Audio, dir: i32) needs { Host }
pub fn game_set_brush(mut g: Game, mut u: Ui, radius: i32) needs { Host }
pub fn game_toggle_pause(mut g: Game, mut u: Ui, mut a: Audio) needs { Host }
pub fn game_toggle_audio(mut g: Game, mut u: Ui, mut a: Audio) needs { Host }
pub fn game_reset(mut g: Game, mut u: Ui, mut a: Audio) needs { Host }
pub fn game_apply_preset(mut g: Game, mut u: Ui, mut a: Audio, preset_idx: u32, intro: bool, silent: bool) needs { Host }
pub fn game_action(mut g: Game, mut u: Ui, mut a: Audio, action: u32) needs { Host }
pub fn game_key_down(mut g: Game, mut u: Ui, mut a: Audio, code: u32, mods: u32, repeat: u32) needs { Host }
pub fn game_key_up(mut g: Game, code: u32)
pub fn game_mouse_down(mut g: Game, mut a: Audio, button: u32) needs { Host }
pub fn game_mouse_up(mut g: Game, button: u32)
pub fn game_mouse_move(mut g: Game, dx: f32, dy: f32)
pub fn game_wheel(mut g: Game, mut u: Ui, delta_y: f32) needs { Host }
pub fn game_pointer_down(mut g: Game, mut a: Audio, x: f32, y: f32, ptype: u32, pid: f64) needs { Host }
pub fn game_pointer_move(mut g: Game, x: f32, y: f32, pid: f64)
pub fn game_pointer_up(mut g: Game, mut u: Ui, mut a: Audio, x: f32, y: f32, pid: f64) needs { Host }
pub fn game_pointer_cancel(mut g: Game, pid: f64)
pub fn game_stick_down(mut g: Game, mut a: Audio, x: f32, y: f32, ptype: u32, pid: f64) needs { Host }
pub fn game_stick_move(mut g: Game, x: f32, y: f32, pid: f64) needs { Host }
pub fn game_stick_up(mut g: Game, pid: f64) needs { Host }
pub fn game_lock_change(mut g: Game, locked: bool)
pub fn game_release_inputs(mut g: Game)
pub fn game_touch_erase(mut g: Game, mut u: Ui, mut a: Audio) needs { Host }
pub fn game_photo(mut g: Game) needs { Host }
```
`game_photo` calls `Host.dom_canvas_to_blob()` (the host downloads the PNG and calls `app_photo_result`).

## Blood syntax notes (0.0.22)
- `let` is mutable; no `let mut`. Params are read borrows unless `mut`/`move`; pass `mut x` at call sites.
- `@export` functions cannot be called from Blood and cannot have `needs { std.Unsafe }`; use `provide { std.Unsafe } { ... }` inside. Plain helpers use `needs { std.Unsafe }`.
- `@export` functions CAN have `needs { Host }`.
- Raw multiline strings: `r#"..."#`. Normal strings interpolate `$name`; literal dollar is `$$`.
- Methods: `pub fn Type.name(x: Type, ...)` (receiver named `x`, not `self`).
- Arrays: `[0.0; 52]` works. `Vec.filled<T>(n, v)`, `.view_of()`, `.view_of_mut()`.
- `std.f32.{sin,cos,tan,atan2,exp,pow,sqrt,abs,min,max,clamp,floor,round,ceil,hypot,to_bits,from_bits}`; `std.num.{min,max,clamp}`.
- `u32` arithmetic overflow traps; use `@overflow(wrap)` on a function or avoid overflow.
- Don't hold a `view_of_mut()` across calls that mutate the same struct.
- `if x is .Some(v)`, `match`, `for i in 0..n`, `while`.
- `std.bytes.of_str(s)` -> `Vec<u8>`; pass `b` directly as `[u8]` to Host imports.
- `std.hot.with_box_mut<T, R>(handle, { x => ... })` for boxed state.
- Host imports are called as `Host.fn(...)`.
