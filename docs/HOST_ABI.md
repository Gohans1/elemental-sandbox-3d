# Elemental Sandbox 3D — Browser Host ABI (Blood app ↔ JS shim)

The game is a Blood package in `app/` compiled to `web/public/app.wasm` (wasm32-unknown-unknown cdylib). Blood owns **all** logic: simulation, chemistry, effects simulation, scene/presets, material table, WGSL shader text, WebGPU command encoding, HUD state and DOM mutations, input state machines, camera, game rules and audio synthesis.

The only JavaScript is `web/host.js`, a thin browser host shim that implements the `env` imports below (raw WebGPU calls, DOM mutations/events, WebAudio PCM output, rAF, wasm instantiation). It contains no game logic.

## Calling convention

- **JS → Blood exports** (flat C ABI): `u32`/pointers as numbers, `u64` as BigInt, `f32/f64` as numbers, `bool` as 0/1. Slices cross as `(ptr, len)` where `len` is the **element count** (`[u8]` bytes, `[f32]` floats, `[u32]` words).
- **Blood → JS imports** (`extern service Host`, module `env`): flat scalar args only. Handles are `u32` IDs minted by the shim. Slices are `(ptr, len)` in wasm memory.
- **One entry point per frame:** JS rAF calls `app_frame(handle, now_ms)`; Blood drives the whole frame and calls host imports as needed.
- **Memory:** JS refreshes views over `memory.buffer` whenever it changes; Blood never holds JS views.

## JS → Blood exports

```text
app_boot(seed: u32, gpu_status: u32) -> u64
    gpu_status: 0 ok, 1 no navigator.gpu, 2 adapter failed, 3 device failed, 4 no canvas context.
    Builds the world, renderer, HUD, audio state. Returns the App handle (0 on failure).
app_frame(handle: u64, now_ms: f64) -> u32
    Whole frame: input -> sim -> fx -> audio -> render -> HUD. Calls dom_raf() to schedule the next frame.
app_event(handle: u64, kind: u32, a: f64, b: f64, c: f64, d: f64, e: f64, f: f64)
    DOM/input/timer event. Payload depends on kind (see Event kinds).
app_photo_result(handle: u64, ok: u32)
    Result of dom_canvas_to_blob() (1 ok, 0 failed).
app_debug_json(handle: u64, out_ptr: u32, cap: u32) -> u32
    Writes a JSON snapshot (stats, game state, counts) for tests/console; returns byte length.
```

## Event kinds (`app_event`)

```text
1  EV_POINTER_DOWN   a=clientX b=clientY c=button d=buttons e=pointerType(0 mouse,1 touch,2 pen) f=pointerId
2  EV_POINTER_MOVE   a=clientX b=clientY c=button d=buttons e=pointerType f=pointerId
3  EV_POINTER_UP     a=clientX b=clientY c=button d=buttons e=pointerType f=pointerId
4  EV_POINTER_CANCEL a=clientX b=clientY c=button d=buttons e=pointerType f=pointerId
5  EV_MOUSE_DOWN     a=clientX b=clientY c=button d=buttons
6  EV_MOUSE_MOVE     a=movementX b=movementY c=clientX d=clientY
7  EV_MOUSE_UP       a=clientX b=clientY c=button d=buttons
8  EV_WHEEL          a=deltaY b=deltaX c=deltaMode
9  EV_KEY_DOWN       a=keyCode b=modifiers(ctrl=1,shift=2,alt=4,meta=8) c=repeat(0/1) d=charCode(0 if none)
10 EV_KEY_UP         a=keyCode b=modifiers c=repeat d=charCode
11 EV_CLICK          a=target handle
12 EV_INPUT          a=target handle
13 EV_RESIZE         a=innerWidth b=innerHeight c=devicePixelRatio
14 EV_LOCK_CHANGE    a=locked(0/1)
15 EV_VISIBILITY     a=hidden(0/1)
16 EV_BLUR           (no payload)
18 EV_PHOTO          a=ok(0/1)
19 EV_ERROR          a=0
20 EV_STICK_DOWN     a=clientX b=clientY c=button d=buttons e=pointerType f=pointerId
21 EV_STICK_MOVE     same payload
22 EV_STICK_UP       same payload
23 EV_STICK_CANCEL   same payload
24 EV_STICK_LOST     same payload
25 EV_TIMEOUT_BOOT   a=0 (boot overlay hidden after fade)
26 EV_TIMEOUT_PHOTO  a=0 (one rAF before canvas.toBlob)
```

Key code enum (`a` in EV_KEY_DOWN / EV_KEY_UP):
```text
0 other, 1 KeyW, 2 KeyA, 3 KeyS, 4 KeyD, 5 ArrowUp, 6 ArrowDown, 7 ArrowLeft, 8 ArrowRight,
9 Space, 10 KeyC, 11 ControlLeft, 12 ControlRight, 13 ShiftLeft, 14 ShiftRight, 15 Escape,
16 BracketLeft, 17 BracketRight, 18 Enter, 19 Tab,
20..28 Digit1..Digit9, 30 KeyR, 31 KeyP, 32 KeyH, 33 KeyM, 34 KeyE, 35 KeyQ
```

## Host imports (module `env`)

### WebGPU (`wgpu_*`)

The shim initializes WebGPU asynchronously **before** `app_boot` (requestAdapter high-performance, requestDevice, canvas.getContext('webgpu'), configure with preferred format, adapter info string). All imports below are synchronous.

```text
wgpu_format() -> u32                 // 0 = swapchain preferred format, 1 = rgba8unorm, 2 = rgba16float
wgpu_info(out: [u8]) -> u32          // UTF-8 adapter description -> memory; returns length
wgpu_create_shader(code: [u8]) -> u32
wgpu_create_buffer(size, usage) -> u32
wgpu_create_texture(w, h, format, usage) -> u32
wgpu_create_view(tex) -> u32
wgpu_create_sampler(mag, min, addr_u, addr_v) -> u32   // 0 nearest, 1 linear; addr 0 clamp, 1 repeat
wgpu_create_bgl(entries: [u32]) -> u32                 // entries: u32[4] {binding, visibility, kind, 0}
wgpu_create_pl(bgls: [u32]) -> u32
wgpu_create_pipeline(shader, vs: [u8], fs: [u8], layout, format, blend, cull) -> u32
wgpu_create_bg(layout, entries: [u32]) -> u32          // entries: u32[3] {binding, kind, handle}
wgpu_write_buffer(buf, offset, data: [u8])
wgpu_write_buffer_f32(buf, offset, data: [f32])
wgpu_write_buffer_u32(buf, offset, data: [u32])
wgpu_write_texture(tex, data: [u8], bytes_per_row, w, h)
wgpu_begin_frame() -> u32            // getCurrentTexture().createView() -> view handle (0 on failure)
wgpu_begin_pass(target_view, load_op, r, g, b, a)      // load_op 0 clear, 1 load; r,g,b,a f32
wgpu_set_pipeline(pipeline)
wgpu_set_bind_group(index, bg)
wgpu_draw(vertex_count, instance_count)
wgpu_end_pass()
wgpu_submit()                        // finish encoder + queue.submit + onSubmittedWorkDone flag
wgpu_on_submitted() -> u32           // 1 if the last submit completed
wgpu_pipelines_ready() -> u32        // 0 pipelines still compiling, 1 all ready, 2 a pipeline failed
wgpu_take_error(out: [u8]) -> u32    // last validation/uncaptured error message (0 if none), clears it
wgpu_lost() -> u32                   // 1 if device lost
wgpu_lost_msg(out: [u8]) -> u32
wgpu_destroy_buffer(h) / wgpu_destroy_texture(h) / wgpu_destroy_view(h) / wgpu_destroy_pipeline(h)
wgpu_destroy_bg(h) / wgpu_destroy_bgl(h) / wgpu_destroy_pl(h) / wgpu_destroy_shader(h) / wgpu_destroy_sampler(h)
wgpu_canvas_size(w, h)               // canvas.width = w; canvas.height = h
wgpu_destroy()                       // context.unconfigure() + device.destroy()
```

Enums:
- BGL entry kind: 0 uniform buffer, 1 read-only storage buffer, 2 storage buffer, 3 texture float, 4 sampler filtering.
- Bind group entry kind: 0 buffer, 1 texture view, 2 sampler.
- Pipeline blend: 0 none, 1 alpha (src-alpha / one-minus-src-alpha; alpha one / one-minus-src-alpha), 2 additive (one / one).
- Pipeline cull: 0 none, 1 back, 2 front.
- Texture format: 0 swapchain preferred, 1 rgba8unorm, 2 rgba16float.
- Buffer usage bits (WebGPU): COPY_SRC 4, COPY_DST 8, INDEX 16, VERTEX 32, UNIFORM 64, STORAGE 128.
- Texture usage bits: COPY_SRC 1, COPY_DST 2, TEXTURE_BINDING 4, STORAGE_BINDING 8, RENDER_ATTACHMENT 16.
- Shader stage visibility: VERTEX 1, FRAGMENT 2.

### DOM (`dom_*`)

```text
dom_el(id: [u8]) -> u32
dom_create(tag: [u8], parent, before) -> u32   // before=0 appends; else insertBefore
dom_remove(el)
dom_clear(el)                                         // replaceChildren()
dom_set_text(el, s: [u8])                             // textContent
dom_set_html(el, s: [u8])                             // innerHTML
dom_set_class(el, name: [u8], on)                     // classList.toggle(name, !!on)
dom_set_attr(el, name: [u8], val: [u8])
dom_set_style(el, prop: [u8], val: [u8])              // style.setProperty(prop, val)
dom_set_hidden(el, hidden)
dom_set_value(el, s: [u8])                            // el.value = str
dom_get_value(el, out: [u8]) -> u32                   // el.value -> memory; returns byte length
dom_get_data(el, key: [u8], out: [u8]) -> u32         // el.dataset[key] -> memory
dom_set_data(el, key: [u8], val: [u8])                // el.dataset[key] = str
dom_closest(el, sel: [u8]) -> u32                     // el.closest(sel) -> handle (0 if none)
dom_query(sel: [u8]) -> u32                           // document.querySelector -> handle
dom_query_all(sel: [u8]) -> u32                       // list handle
dom_list_len(list) -> u32
dom_list_get(list, i) -> u32
dom_list_free(list)
dom_listen(el, event: [u8], kind, flags)              // addEventListener(event, ev => app_event(kind, ...))
                                                      // flags bit0: preventDefault always; bit1: passive:false; bit2: pointer capture
dom_focus(el)
dom_blur(el)
dom_scroll_left(el, x)
dom_measure(el) -> u32                                // measures getBoundingClientRect into host scratch
dom_measure_get(i) -> f32                             // 0 x, 1 y, 2 width, 3 height
dom_body_class(name: [u8], on)                        // document.body.classList.toggle(name, !!on)
dom_pointer_lock(on)                                  // on=1 canvas.requestPointerLock(); on=0 document.exitPointerLock()
dom_pointer_locked() -> u32                           // document.pointerLockElement === canvas
dom_canvas_to_blob()                                  // async PNG download; calls app_photo_result(ok)
dom_reload()
dom_set_timeout(ms, kind)                             // setTimeout(() => app_event(kind, 0,0,0,0,0,0), ms)
dom_raf()                                             // requestAnimationFrame(now => app_frame(handle, now))
dom_viewport(i) -> f32                                // 0 innerWidth, 1 innerHeight, 2 dpr, 3 coarse(0/1), 4 touchPoints, 5 reducedMotion(0/1), 6 uaMobile(0/1), 7 smallScreen(0/1)
dom_canvas() -> u32                                   // the #game-canvas element handle
dom_document() -> u32                                 // the document element handle
dom_window() -> u32                                   // the window element handle
```

### Audio (`audio_*`)

```text
audio_unlock() -> u32              // create/resume AudioContext on a user gesture; returns sample rate (0 if unsupported)
audio_set_enabled(on)              // master gain target (0 or 1)
audio_submit(pcm: [f32], channels) // interleaved f32 PCM from wasm memory -> scheduled playback
audio_state() -> u32               // 0 none, 1 suspended, 2 running, 3 unavailable
```

### Misc (`host_*`)

```text
host_log(level, msg: [u8])         // console.log/warn/error
host_now_ms() -> f64               // performance.now()
host_storage_get(key: [u8], out: [u8]) -> u32
host_storage_set(key: [u8], val: [u8])
```

## Boot sequence (web/host.js)

1. Fetch `./public/app.wasm`, instantiate with `env` imports, call `__wasm_call_ctors()`.
2. Initialize WebGPU (adapter, device, context, format, adapter info); record status 0..4.
3. Call `app_boot(seed, gpu_status)`; keep the returned App handle.
4. Blood calls `dom_raf()` to start the frame loop; each `app_frame(handle, now_ms)` schedules the next frame via `dom_raf()`.
5. DOM listeners registered via `dom_listen` call `app_event(handle, kind, a, b, c, d, e, f)`.
