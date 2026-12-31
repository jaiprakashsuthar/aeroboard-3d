# AGENTS.md — aeroboard-3d

Phase 1: 3D futuristic canyon/skyline grid, a 10-rotor hoverboard mesh, and a
camera rig. Read `README.md` for the tour; this file is the short contract.

## Hard boundaries

- **Blood owns physics and state.** `blood-core/src/core.blood` is the only
  place time advances. The renderer consumes a `Telemetry` snapshot; it never
  integrates motion, clamps the lane, or invents rotor values.
- **One source of truth for the rotor count.** Ten ducts (indices 0–9, left rail
  0–4, right rail 5–9 nose-to-tail). The mesh, the WASM getters, the HUD dials
  and the tests all use 10; do not hard-code a different count anywhere.
- **No `unsafe`, no mutable globals.** State lives behind `std.hot` box handles;
  the WASM module has zero imports and no WASI.
- **The WASM artifact is a build product.** `src/core/aeroboard_core.wasm` is
  committed so `npm run build` works without Blood. Rebuild it after any
  `.blood` change; never hand-edit it.
- **`src/core/bridgeCore.ts` mirrors `src/core/core.blood`.** Change both
  together, or the fallback and the WASM backend will disagree.
- **No external assets or network at runtime.** Geometry, textures and banners
  are generated in code; fonts are inlined by Vite from `@fontsource-variable`.
  The built `dist/index.html` is self-contained.

## Commands

Toolchain: Blood 0.0.28+, Clang 16+ (opaque-pointer IR), `wasm-ld`, Node 20+.

```sh
# Everything at once (from Windows, as specified):
wsl bash -lc 'export PATH="$HOME/.blood/bin:$PATH" && cd /mnt/c/Projects/aeroboard-3d && sh scripts/verify.sh'

# Individually:
cd blood-core && blood check
cd blood-core && blood test
cd blood-core && blood build aeroboard.core --target wasm32 --emit cdylib -o ../src/core/aeroboard_core.wasm
npm run build
node tools/screenshot.cjs     # needs an HTTP server on 127.0.0.1:4173 for dist/
```

`blood test` exits 2 when no tests match; that is not a pass.

## Blood conventions (enforced by this package)

- `pub` on items that cross files; `priv` on helpers. Nothing bare.
- `let` is mutable by default — never `let mut`. `mut` is for parameters and
  call sites.
- `@repr(C)` on the state struct; state fields are private to `aeroboard.core`.
- `std.os` math is called as methods: `x.to_f32()`, `f32.sin(x)`. No `as` casts.
- Exports are `@export("ab_…")`, no `fails`, no `needs`, non-generic. Every
  exported symbol must be covered by `ffi: Ffi { symbols: ["ab_*"] }` in
  `blood-core/package.blood`.
- Do not rename exports without updating `Abi` in `src/core/bloodCore.ts` and
  the ABI table in `README.md`.
- Tests live beside the code as `test "…"` blocks. Keep the deterministic
  two-handle test: it is the guard against hidden state or time dependence.

### Tuning

Flight constants live at the top of `blood-core/src/core.blood` (route
amplitudes, lane/altitude limits, cruise speed, boost drain/regen). Camera
presets live in `src/scene/cameraRig.ts`. Colors and geometry of the board live
in `src/scene/board.ts`; world fog and density in `src/scene/world.ts`.
After tuning the flight model, rerun `blood test`; the hover/boost/steer tests
assert bounds that depend on those constants.

## Definition of done for a change

1. `blood check` → `ok: check`.
2. `blood test` → `failed=0`, `refused=0`.
3. `blood build … --target wasm32 --emit cdylib` succeeds.
4. `npm run build` succeeds (TypeScript strict, `noUnusedLocals`).
5. `node tools/screenshot.cjs` (or a manual open of `dist/index.html`) reports
   `backend: blood-wasm` and no page errors.
6. `README.md` / this file updated if a control, export, or command changed.

## Out of scope for Phase 1

Goals/scoring, collisions, rider mesh, audio, persistence, multiplayer, Bevy or
Rust renderers, and any texture/model downloads. Do not add a second physics
implementation in TypeScript for features the flight cell does not provide.
