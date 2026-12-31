# AGENTS.md — AEROBOARD-3D

> Read this before touching the code. Phase 1 = canyon/skyline grid + 10-rotor
> hoverboard mesh + camera rig + wasm32 flight core, bridged to a Three.js HUD.

## Ground rules

1. **Physics truth lives in one place.** `assembly/physics.ts` (AssemblyScript,
   compiled to `wasm32`) is the canonical flight core. `src/sim/physics.ts` is a
   line-for-line f64 mirror used for tests and as a runtime fallback. If you
   change the math, change **both**, then re-run the parity test.
2. **The renderer never owns physics.** `BoardScene.render(state, rings, dt, ev)`
   reads the `FlightEngine` state view (24 f32 — see the layout comment at the
   top of `assembly/physics.ts`). Visual-only offsets (hover bob, attitude
   smoothing) must stay inside the renderer.
3. **No new runtime dependencies without a reason.** three + react + tailwind
   only. AssemblyScript/vitest/puppeteer are dev tools.
4. **Single-file build.** `vite-plugin-singlefile` inlines everything into
   `dist/index.html`. Anything the app needs at runtime (including the wasm
   binary) must be embedded in the bundle — never fetched from `public/`.
5. **No placeholders.** Every control in the flight deck applies live; every
   HUD number comes from the sim state. If you add a control, wire it through
   `FlightParams` → `BoardScene.setParams` (or the engine) in the same commit.

## Phase 2 — Blood rigid-body core (blood/, out/)

- `blood/physics.blood` is the Phase 2 flight physics (Blood 0.0.28 → wasm32).
  `blood/package.blood` declares the `@export` symbols. Edit both together.
- The `@export` functions are thin wrappers over plain helpers (`init_body`,
  `advance`). Blood only allows exports to be called from tests, `main`, or a
  library root, so helpers, not exports, are what tests and other code call.
- Pipeline (one command, also the WSL gate):
  `bash scripts/build-blood.sh` runs `blood check` → `blood test` →
  `blood build --target wasm32-unknown-unknown --emit cdylib -o out/aeroboard_3d.wasm`
  → `scripts/embed-blood-wasm.mjs` (base64 into `src/generated/`).
- Native test engine and wasm linking need Clang 16+ and wasm-ld. The script
  points `BLOOD_CC` at `/usr/lib/llvm-18/bin/clang` when present.
- State is a 17-field `@repr(C)` struct of f64, owned by JS and passed by
  pointer. Field order is `RIGID_FIELD_NAMES` in `src/sim/rigid.ts`; the wasm
  reports its count via `aero_field_count()` and the wrapper checks it.
- `src/sim/rigid.ts` wraps the module. `FlightEngine.stepRigid` (bridge.ts)
  mirrors the body into the 24-float renderer view, so the renderer is unchanged.
  Ring gates and the endless-canyon wrap are shared with the Phase 1 path.
- Control law: `T` toggles RAW (mode 0) and AMO auto-stabilizer (mode 1). The
  deck's FLIGHT MODEL switch selects Phase 2 rigid or the Phase 1 hover model.
- Gotchas: Blood has no `let mut` (locals are mutable until borrowed), no `abs`
  (use `std.f64.max(x, -x)`), and no mutable globals. Call-site `mut` is
  required for mut params. Blood caches test results, so `executed=0 cached=N`
  means no physics changed, not that tests were skipped.

## Commands (from the project root)

```bash
# rebuild the wasm32 core after editing assembly/physics.ts
bash scripts/build-wasm.sh          # or: npx asc assembly/physics.ts -o /tmp/aeroboard-physics.wasm --optimize -O3 --runtime stub --noAssert

# verification gate — all three must be green before you finish
npx tsc --noEmit                    # strict typecheck (zero errors)
npx vitest run                      # 19 tests incl. wasm↔ts parity (zero failures)
npm run build                       # single-file dist/index.html

# headless runtime verification (needs Chrome deps; puppeteer is a devDep)
node scripts/verify-runtime.mjs     # full interaction loop + screenshots → shots/
node scripts/verify-fallback.mjs    # WebAssembly disabled → TS fallback must fly

# dev server
npm run dev                         # http://localhost:5173
npm run preview                     # serves dist/ at http://localhost:4173
```

On the maintainer's WSL box the same gate runs through blood:

```bash
wsl bash -lc 'export PATH="$HOME/.blood/bin:$PATH" && cd /mnt/c/Projects/aeroboard-3d && blood check && blood test && npm run build'
```

## Architecture map

```
assembly/physics.ts            wasm32 flight core (state layout, step, collisions)
src/sim/physics.ts             f64 mirror + FlightParams + ring layout + defaults
src/sim/bridge.ts              FlightEngine: wasm loader (base64) → TS fallback,
                               endless-canyon wrap, ring scoring, lap logic
src/sim/themes.ts              3 scene+UI palettes (neon / ember / viridian)
src/three/BoardScene.ts        Three.js: canyon, skyline, 10-rotor board, rings,
                               camera rig (orbit/chase/tactical), bloom, particles
src/three/audio.ts             WebAudio: rotor hum/whine/wind + chimes/thuds, 1 master mute
src/components/                HUD: Telemetry, ControlDeck, ui primitives
src/App.tsx                    render loop, input, toasts, overlays, __AEROBOARD__ dev bridge
src/generated/physics.wasm.b64.ts  AUTO-GENERATED — do not hand-edit
scripts/                       build-wasm.sh, verify-runtime.mjs, verify-fallback.mjs
```

## State layout (24 × f32)

| idx | field | idx | field |
|---|---|---|---|
| 0–2 | position xyz | 10–19 | rotor speeds [10] |
| 3–5 | velocity xyz | 20 | horizontal speed |
| 6 | yaw | 21 | collision flags (1 wall · 2 floor · 4 ceiling) |
| 7–8 | pitch / roll (visual) | 22 | sim time |
| 9 | smoothed thrust | 23 | input magnitude |

## Gotchas

- Forward is **−Z**. Ring visibility cutoff is `r.z < PZ + 40` (hide once
  *behind*). Getting this inequality backwards hides every gate ahead.
- `WebAssembly.instantiate` overloads differ across TS libs — the bridge uses
  synchronous `new WebAssembly.Module/Instance` (4.6 KB binary) with an
  `env.abort` host import. Keep both when refactoring.
- AssemblyScript typed-array data pointer is `S.dataStart`, **not**
  `changetype<usize>(S)` (that returns the object header).
- `tsconfig` has `noUnusedLocals/Parameters` — remove, don't prefix, unused
  symbols. The wasm source lives in `assembly/` so `tsc` never sees it.
- SwiftShader (headless CI) runs ~20 FPS at 1440×900; the sim clamps
  `dt ≤ 0.05` so it slow-motions instead of tunneling. Browser checks must poll
  `window.__AEROBOARD__.engine.state`, not wall-clock sleeps.
- StrictMode double-mounts: the mount effect must dispose scene/audio/raf and
  guard async engine creation with a `cancelled` flag.