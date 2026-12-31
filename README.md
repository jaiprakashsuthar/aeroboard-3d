# AEROBOARD — Canyon Run · Phase 01

A ten-rotor hoverboard flying a neon canyon: a procedural Three.js skyline and
sky shader, a fully procedural ten-duct hoverboard mesh, a spring-damped camera
rig, and a flight cell written in [Blood](https://blood-lang.org) and compiled
to freestanding `wasm32-unknown-unknown` WebAssembly.

This is **Phase 1**: flight, world, camera rig, and HUD. There are no goals,
collisions, or audio yet.

![Chase camera over the neon canyon](shots/desktop-chase.png)

## Open it

**Simplest (`file://`):** open **`dist/index.html`** in Brave. It is one
self-contained 1.2 MB file: the renderer, CSS, fonts, and the Blood WASM module
are all inlined, so it needs no server and no network.

**Local server (recommended if your Brave blocks local files):**

```sh
python3 -m http.server 4173 --directory dist
# or from WSL:  python3 -m http.server 4173 --directory /mnt/c/Projects/aeroboard-3d/dist
```

Then open **<http://localhost:4173/>**.

## Controls

| Input | Action |
| --- | --- |
| `A` / `D` or `←` / `→` | Steer left / right (bank, yaw, lane offset; auto-assist holds the route) |
| `W` / `S` or `↑` / `↓` | Throttle up / down |
| `Shift` or `Space` | Afterburner (drains the lift cell, then recovers when released) |
| `1` / `2` / `3`, or click the dock | Camera: CHASE / DECK / WIDE |
| `C` | Cycle cameras |
| `R` or the ↺ button | Reset the ride |
| Touch | On-screen ◀ ▶ and BOOST pads (small screens and coarse pointers) |

The camera also leans slightly with the pointer (desktop) and opens its field of
view with speed and boost. Rendering is `requestAnimationFrame`-driven, with
delta time clamped so a dropped frame never launches the board out of the canyon.

## Architecture

```
blood-core/src/core.blood     10-rotor flight cell, autopilot, boost, tests
        │  blood build aeroboard.core --target wasm32 --emit cdylib
        ▼
src/core/aeroboard_core.wasm  handle-based ABI, zero host imports
        │  src/core/bloodCore.ts (fetch → WebAssembly.instantiate)
        ▼
src/core/types.ts  Telemetry — the single render-ready snapshot
        │
        ├─► src/scene/board.ts    board pose, rotor RPM, thrust, afterburners
        ├─► src/scene/cameraRig.ts spring-damped CHASE / DECK / WIDE rig
        ├─► src/scene/world.ts    streaming canyon, shaders, gates, banners
        └─► src/ui/Hud.tsx        speed, cell, ten rotor dials, camera dock
```

**The sim is authoritative.** `AeroEngine` steps the Blood flight cell once per
frame and every moving object reads that snapshot. The renderer never
integrates physics, and every rotor duct in the mesh has a matching state index,
so thrust/RPM shown in the HUD is the same data spinning the blades and driving
the plasma discs.

`src/core/bridgeCore.ts` is a TypeScript port of the same model. It is used only
if the WASM module cannot be instantiated (for example, with WebAssembly
disabled); the HUD then shows `JS BRIDGE` instead of `BLOOD · WASM32`.

### What the Blood flight cell owns

- Forward travel with a breathing autopilot pace, manual throttle, and boost.
- Lateral spring toward the sinusoidal route line plus steering offset, clamped
  to a ±8.4 m lane.
- Hover height as a damped spring toward a drifting ceiling line, clamped to
  4.6–10.8 m.
- Yaw, bank (roll), and pitch from velocity/control, with exponential lag.
- Lift-cell energy: drains under boost, recovers when released, boost spools.
- Ten rotors: common lift demand, roll differential per rail, fore/aft pitch
  trim, per-rotor ripple, plus a first-order spool and RPM lag.
- Afterburner and G-load values consumed by the plume and HUD.

### WASM ABI

Opaque `u64` handles from `std.hot.box_new`, no mutable globals, no `unsafe`.
Handles arrive in JS as `bigint`; every other value is `f32`/`u32` as a number.

| Export | Signature | Notes |
| --- | --- | --- |
| `ab_new` | `() -> u64` | Allocate a flight cell |
| `ab_drop` | `(u64) -> ()` | Free it |
| `ab_step` | `(u64, f32 dt, f32 steer, f32 throttle, f32 boost) -> f32` | Advance one frame; returns speed |
| `ab_distance`, `ab_lateral`, `ab_lateral_vel`, `ab_altitude`, `ab_vertical_vel`, `ab_speed`, `ab_yaw`, `ab_roll`, `ab_pitch`, `ab_energy`, `ab_boost`, `ab_thruster`, `ab_gload`, `ab_time` | `(u64) -> f32` | State getters |
| `ab_rotor`, `ab_rpm` | `(u64, u32 index) -> f32` | Per-rotor thrust (0.25–1.48 units) and shaft speed (rad/s); `0.0` when index > 9 |

## Verification

`blood check` and `blood test` both pass, and the module has **zero imports**
(no WASI, no host functions) and only the `ab_*` exports above plus the
runtime's `memory`, `blood_alloc`, `blood_free`, `__wasm_call_ctors` and
`__blood_last_trap_ptr`.

```sh
# From Windows (WSL), as specified for this project:
wsl bash -lc 'export PATH="$HOME/.blood/bin:$PATH" && cd /mnt/c/Projects/aeroboard-3d && sh scripts/verify.sh'

# Equivalent on Linux/macOS:
sh scripts/verify.sh
```

`scripts/verify.sh` runs `blood check`, `blood test`, rebuilds
`src/core/aeroboard_core.wasm` with `--target wasm32 --emit cdylib`, then runs
`npm run build`. Requirements: Blood 0.0.28+, Clang 16+ (for opaque-pointer IR),
`wasm-ld`, and Node 20+. If the toolchain is not on `PATH`, the script also looks
in `$HOME/.blood/bin`; set `BLOOD_CC` / `BLOOD_WASM_LD` for non-standard Clang
and wasm-ld locations.

Headless Chromium smoke test (needs `npm install -D playwright` and
`npx playwright install chromium`):

```sh
python3 -m http.server 4173 --directory dist &
node tools/screenshot.cjs        # writes shots/*.png, checks backend + page errors
```

Screens captured from the built file: `desktop-chase.png`, `desktop-deck.png`,
`desktop-wide.png`, `desktop-boost.png`, `desktop-1280.png`, `mobile.png`,
`mobile-touch.png`, plus `file-url.png` (opened straight from `file://`) and
`fallback-js-bridge.png` (with WebAssembly disabled).

## Working on it

```sh
npm install
npm run dev        # Vite dev server (also rebuilds the WASM import via Vite)
```

After changing `.blood` files, rebuild the WASM artifact (or run
`scripts/verify.sh`) — `npm run build` embeds whatever
`src/core/aeroboard_core.wasm` currently contains. Vite inlines it as a
`data:application/wasm;base64` URL, which the adapter instantiates without a
network request.

### Project layout

```
blood-core/                 Blood package (own store, its own package.blood)
  package.blood             entry aeroboard.core, ffi symbols ab_*
  src/core.blood            flight cell + 6 tests
src/
  App.tsx                   boot: load core, wait for fonts, create engine
  core/
    aeroboard_core.wasm     compiled artifact (54.7 KB, committed for builds)
    bloodCore.ts            WASM adapter + loader + fallback
    bridgeCore.ts           equivalent TypeScript model
    types.ts                Telemetry + shared FlightCore contract
  scene/
    AeroEngine.ts           renderer, bloom pipeline, input, frame loop
    board.ts                procedural ten-rotor hoverboard
    world.ts                canyon chunks, grid floor, sky, skyline
    cameraRig.ts            CHASE / DECK / WIDE presets + spring rig
    textures.ts             canvas-generated glow, rotor and banner textures
  ui/Hud.tsx                glass HUD, rotor dials, camera dock, touch pads
  index.css                 Tailwind v4 theme, glass, reveal, grain
index.html                  page shell, meta, title, inline SVG favicon
tools/screenshot.cjs        Playwright visual harness
scripts/verify.sh           Blood + WASM + web build gate
docs/reference/             Blood skill, repo AGENTS.md, language reference
shots/                      captures from the built app
```

### Rendering notes

- **World:** five 100 m chunks wrap through a 500 m ring while the board stays
  near the origin; chunks only translate, so merged geometry never drifts from
  the origin and culling stays predictable. Tower facades are one merged,
  unlit mesh per chunk with world-space-to-facade window coordinates computed in
  the fragment shader; neon trims, gates, masts and beacons are one vertex-
  coloured unlit mesh per chunk.
- **Floor:** a single shader plane with screen-space anti-aliased grid lines
  (minification fade for distant flooring), pulse-chased shoulder rails, and
  fog that matches the horizon colour.
- **Board:** procedural, no imported models or textures. Deck from a beveled
  lathe-free extrusion of a hand-authored planform; 10 ducted rotors (5 per
  outrigger rail), 3 blades each, per-rotor counter-rotation, additive plasma
  discs whose opacity and colour follow thrust, a neon lip, wingtips, deck-edge
  strips, and a spine that shift cyan → amber with boost. Twin afterburners use
  a small additive cone shader whose length and power follow `ab_thruster`.
- **Post:** MSAA half-float render target → `UnrealBloomPass` (threshold 0.8,
  low strength) → `OutputPass` with ACES tone mapping.
- **Performance:** pixel ratio capped at 1.75 (1.5 under 900 px wide), MSAA
  reduced to 2 samples on narrow canvases, geometry merged per chunk/material,
  textures generated once. HUD state updates at 20 Hz.

## Phase 1 boundaries

In scope: flight cell + WASM ABI, procedural canyon/skyline/grid, ten-rotor
hoverboard, three-camera rig, HUD and touch controls, verification.

Not in scope yet (Phase 2+): goals and scoring, collisions and crash states,
rider/rig character, audio, saved settings or leaderboards, multiplayer,
texture/model assets, and any Rust/Bevy renderer.

The model is tuned to feel good and stay inside its lane/altitude bounds rather
than to match a physical rotor-craft simulation; rotor thrust is in normalised
units, and "autopilot" is a deterministic function of distance and inputs.

## Environment note

This Phase 1 was authored and verified on a Linux x86-64 sandbox where the
requested `wsl`, `/mnt/c/Projects/aeroboard-3d`, `~/.hermes/skills/blood`, and
`AGENTS.md` did not exist. The Blood toolchain was installed natively, the skill
and repo `AGENTS.md` were fetched from the upstream `anomalyco/blood` repository
(copies under `docs/reference/`), and every build/test was run with the
equivalent of the requested command. `scripts/verify.sh` is ready for the WSL
path above, so rerun it there once the repo is copied to
`C:\Projects\aeroboard-3d`.
