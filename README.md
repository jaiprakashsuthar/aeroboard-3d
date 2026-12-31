# AEROBOARD-3D · Phase 1 — Canyon Grid

A 10-rotor hoverboard flying an endless futuristic canyon/skyline. The flight
core is **real WebAssembly (wasm32)** compiled from AssemblyScript, bridged
cleanly to a Three.js renderer with a mirrored TypeScript fallback. One
self-contained HTML file — no server required.

## Phase 2 — rigid-body flight (Blood)

The default flight model is now a rigid body written in Blood
(`blood/physics.blood`), compiled to `out/aeroboard_3d.wasm`, and embedded in the
single-file app.

- **Space** lifts (rotor thrust, spool-up inertia). Release it and gravity takes over.
- **W / S** tilt the rotor thrust forward or back. **A / D** tilt it left or right.
  Tilt pushes the board sideways; there is no separate strafe key.
- **T** toggles the control law:
  - **RAW MANUAL**: tilt keys apply torque directly. The board keeps its lean and
    drifts after release.
  - **AMO AUTO-STAB**: a PD attitude loop holds the lean command, returns the board
    to level on release, and bleeds off horizontal drift.
- The deck's FLIGHT MODEL switch returns to the Phase 1 hover model.

Rebuild and verify the Blood core (WSL):

```bash
wsl bash -lc 'export PATH="$HOME/.blood/bin:$PATH" && cd /mnt/c/Projects/aeroboard-3d && bash scripts/build-blood.sh'
```

The script runs `blood check`, `blood test` (20 physics tests covering lift,
tilt, AMO damping, walls, limits, and mode toggle), the wasm build, and the embed.
Clang 16+ and wasm-ld are required (`sudo apt install clang lld`, or LLVM 18 from apt.llvm.org).

## Open it in Brave

### Option A — double-click the file (verified working)

```
dist/index.html
```

The production build inlines the JS, CSS, fonts fallback and the **wasm binary
itself** (base64). It was verified headlessly over `file://` — no server, no
CORS, no fetch. Double-click it in Brave (or `start brave dist/index.html` from
WSL / `explorer.exe dist/index.html`).

### Option B — local URL

```bash
npm run dev       # → http://localhost:5173   (hot reload, edit + refresh)
npm run preview   # → http://localhost:4173   (serves the built dist/)
```

Open the printed URL in Brave.

## On the WSL box (`/mnt/c/Projects/aeroboard-3d`)

This build was produced and verified in a Linux container where `wsl`,
`blood` and `~/.hermes/skills/blood/SKILL.md` do not exist, so the blood CLI
could not be invoked here. The equivalent gate (`tsc --noEmit` → `vitest run`
→ `vite build` → headless Chrome) ran with **zero errors**. On your machine,
run the same pipeline through blood exactly as requested:

```bash
wsl bash -lc 'export PATH="$HOME/.blood/bin:$PATH" && cd /mnt/c/Projects/aeroboard-3d && blood check'
wsl bash -lc 'export PATH="$HOME/.blood/bin:$PATH" && cd /mnt/c/Projects/aeroboard-3d && blood test'
wsl bash -lc 'export PATH="$HOME/.blood/bin:$PATH" && cd /mnt/c/Projects/aeroboard-3d && npm run build'
```

If blood is not yet wired to this project, the raw equivalents are:

```bash
npx tsc --noEmit     # strict typecheck — 0 errors
npx vitest run       # 19 tests — 0 failures (incl. wasm↔TS parity)
npm run build        # single-file dist/index.html
```

Rebuild the wasm core after editing `assembly/physics.ts`:

```bash
bash scripts/build-wasm.sh
# = npx asc assembly/physics.ts -O3 --runtime stub --noAssert → base64 embed
```

## Phase 1 scope (all live)

- **World** — obsidian canyon with terraced energy walls (collision-matched
  `canyonHalfWidth`), instanced skyline towers with lit windows + beacons,
  holo billboards, sunset horizon, stars, drifting particles, exponential fog,
  bloom post-processing, soft shadows that follow the board.
- **Board** — 10-rotor mesh (5 port / 5 starboard): spinning blades, blur
  discs, emissive rings that brighten with thrust, downwash cones, ion trail,
  magenta thrusters, underglow, nose light. Attitude (pitch/roll/yaw) comes
  straight from the sim state.
- **Camera rig** — damped ORBIT (drag/wheel/pinch), CHASE, TACTICAL top-down;
  portrait screens auto-widen FOV.
- **Flight core** — wasm32: thrust/strafe/yaw/lift dynamics, hover spring,
  wall/floor/ceiling collisions with momentum reflection, per-rotor thrust
  differential, endless-canyon wrap inside the fog wall.
- **Game loop** — 8 amber gates always ahead; thread them to score, every 8
  advances the lap and loops the world. Ring chimes, collision thuds, lap
  fanfare; rotor hum + turbine whine + wind tied to live telemetry.
- **Flight deck (14 live controls)** — hover altitude, max airspeed, control
  response, time scale, camera mode/distance/FOV, theme (NEON/EMBER/VIRIDIAN),
  quality (LOW/MED/HIGH), bloom, fog, rotor glow, grid/wireframe/particles/
  trail toggles, reset flight, randomize, export PNG, defaults.
- **HUD** — altitude/speed/thrust, artificial horizon, 10-channel rotor array,
  yaw/pitch/roll, score/lap/gates, session clock, WASM/TS core badge, FPS,
  collision flash, toasts, flight manual (H).
- **Audio** — one visible SOUND control mutes everything (M). Starts on ENGAGE.

## Controls

| Key | Action |
|---|---|
| W/S · ↑/↓ | forward / reverse thrust |
| A/D · ←/→ | strafe |
| Q/E | yaw |
| SPACE/SHIFT | climb / sink |
| drag / wheel / pinch | orbit / zoom |
| R | reset flight |
| M | mute all audio |
| P | export frame as PNG |
| H / ESC | flight manual / close |

## Verification (all green)

- `npx tsc --noEmit` — 0 errors (strict, noUnusedLocals).
- `npx vitest run` — **19/19 passed**: reset/integration, hover convergence,
  yaw-frame math, wall/floor/ceiling collisions, rotor bounds + differential,
  determinism, **wasm32↔TS parity < 5 cm over 900 mixed steps**, bridge
  scoring/respawn/laps, miss detection, endless wrap, reset, wasm/ts score
  equality.
- `npm run build` — single-file `dist/index.html` (~927 KB, wasm embedded).
- `node scripts/verify-runtime.mjs` — headless Chrome over `file://`: boot →
  ENGAGE → fly → **gate scored (pz −75.7, score 1)** → orbit/zoom → theme →
  camera modes → wireframe → mute → manual → reset → live slider → randomize →
  defaults → PNG export → 6 s endurance → mobile portrait + deck. **0 console
  errors, 0 warnings.** Screenshots in `shots/`.
- `node scripts/verify-fallback.mjs` — WebAssembly disabled before load →
  engine reports `ts`, badge shows TS FALLBACK, board still flies.

> Headless CI uses SwiftShader (software GL, ~20 FPS at 1440×900). On a real
> GPU in Brave expect 60 FPS at HIGH. The sim clamps `dt ≤ 0.05`, so slow
> machines slow-motion instead of tunneling through gates.

## Dev bridge

From Brave DevTools: `window.__AEROBOARD__` exposes `{ scene, engine }` —
inspect live state (`engine.state` is the 24-float wasm view), rings, camera,
or force `engine.reset()`.