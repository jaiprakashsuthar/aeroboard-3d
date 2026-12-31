import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { BoardScene } from "./three/BoardScene";
import { SoundEngine } from "./three/audio";
import { FlightEngine } from "./sim/bridge";
import { RigidFlight, TsCourse, NO_RIGID_INPUT, type ControlLaw, type RigidInput, type Course } from "./sim/rigid";
import {
  DEFAULT_PARAMS, ZERO_INPUT, THRUST, SPEED, PY, YAW, PITCH, ROLL, FLAGS, TIME,
  RING_COUNT, type FlightParams, type InputState,
} from "./sim/physics";
import { THEMES } from "./sim/themes";
import Telemetry, { INITIAL_TELE, fmtCourseTime, type TelemetryData } from "./components/Telemetry";
import ControlDeck from "./components/ControlDeck";
import { IconBtn, KeyCap } from "./components/ui";
import { cn } from "./utils/cn";

type Phase = "boot" | "ready" | "fly";
type FlightModel = "rigid" | "hover";
type Toast = { id: number; msg: string; tone: "ok" | "warn" | "danger" | "info" };

function readInput(keys: Set<string>, active: boolean): InputState {
  if (!active) return ZERO_INPUT;
  const has = (c: string) => keys.has(c);
  const ix = (has("KeyD") || has("ArrowRight") ? 1 : 0) - (has("KeyA") || has("ArrowLeft") ? 1 : 0);
  const iz = (has("KeyW") || has("ArrowUp") ? 1 : 0) - (has("KeyS") || has("ArrowDown") ? 1 : 0);
  const yawIn = (has("KeyE") ? 1 : 0) - (has("KeyQ") ? 1 : 0);
  const upIn = (has("Space") ? 1 : 0) - (has("ShiftLeft") || has("ShiftRight") ? 1 : 0);
  return { ix, iz, yawIn, upIn };
}

/** Phase 3 keys: Space climb, Shift dive, W/S/A/D tilt-thrust, Q/E yaw, B/F boost. */
function readRigidInput(keys: Set<string>, active: boolean, extraBoost: boolean): RigidInput {
  if (!active) return NO_RIGID_INPUT;
  const has = (c: string) => keys.has(c);
  return {
    lift: (has("Space") ? 1 : 0) - (has("ShiftLeft") || has("ShiftRight") ? 1 : 0),
    fwd: (has("KeyW") || has("ArrowUp") ? 1 : 0) - (has("KeyS") || has("ArrowDown") ? 1 : 0),
    strafe: (has("KeyD") || has("ArrowRight") ? 1 : 0) - (has("KeyA") || has("ArrowLeft") ? 1 : 0),
    yaw: (has("KeyE") ? 1 : 0) - (has("KeyQ") ? 1 : 0),
    boost: extraBoost || has("KeyB") || has("KeyF"),
  };
}

function lawLabel(model: FlightModel, law: ControlLaw): string {
  if (model === "hover") return "HOVER · PHASE 1";
  return law === "amo" ? "AMO AUTO-STAB" : "RAW MANUAL";
}

function snapshot(eng: FlightEngine, fps: number, law: string): TelemetryData {
  const s = eng.state;
  return {
    alt: s[PY], spd: s[SPEED], thrust: s[THRUST],
    rotors: Array.from({ length: 10 }, (_, i) => s[10 + i]),
    yaw: s[YAW], pitch: s[PITCH], roll: s[ROLL],
    fps, score: eng.score, lap: eng.lap, flags: s[FLAGS], time: s[TIME], kind: eng.kind, law,
    boostMix: eng.boostMix, energy: eng.energy,
    hasCourse: eng.hasCourse,
    courseActive: eng.courseActive,
    courseCleared: eng.courseCleared,
    courseTime: eng.courseTime,
    courseBestTime: eng.courseBestTime,
  };
}

const ROTOR_MARK = (
  <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none" aria-hidden>
    <path d="M16 2 28 9v14L16 30 4 23V9L16 2Z" stroke="var(--acc)" strokeWidth="1.6" />
    <circle cx="16" cy="16" r="3" fill="var(--ring-hi)" />
    {[0, 60, 120, 180, 240, 300].map((a) => (
      <rect key={a} x="15.2" y="6.5" width="1.6" height="6" rx="0.8" fill="var(--acc)"
        transform={`rotate(${a} 16 16)`} opacity="0.9" />
    ))}
  </svg>
);

export default function App() {
  const [params, setParams] = useState<FlightParams>(DEFAULT_PARAMS);
  const paramsRef = useRef(params);
  const [tele, setTele] = useState<TelemetryData>(INITIAL_TELE);
  const [phase, setPhase] = useState<Phase>("boot");
  const phaseRef = useRef<Phase>("boot");
  const [muted, setMuted] = useState(false);
  const [deckOpen, setDeckOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [lapBanner, setLapBanner] = useState<{ time: number; best: boolean; lap: number } | null>(null);
  const [webglError, setWebglError] = useState(false);
  const [model, setModel] = useState<FlightModel>("rigid");
  const modelRef = useRef<FlightModel>("rigid");
  const [law, setLaw] = useState<ControlLaw>("amo");
  const lawRef = useRef<ControlLaw>("amo");
  const [boostLock, setBoostLock] = useState(false);
  const boostLockRef = useRef(false);
  const touchSteerRef = useRef(0);
  const touchLiftRef = useRef(0);
  const touchBoostRef = useRef(false);

  const rigidRef = useRef<RigidFlight | null>(null);
  const courseRef = useRef<Course | null>(null);

  const hostRef = useRef<HTMLDivElement>(null);
  const reticleRef = useRef<HTMLDivElement>(null);
  const reticleLabelRef = useRef<HTMLSpanElement>(null);
  const sceneRef = useRef<BoardScene | null>(null);
  const engineRef = useRef<FlightEngine | null>(null);
  const soundRef = useRef<SoundEngine | null>(null);
  const keysRef = useRef<Set<string>>(new Set());
  const toastId = useRef(0);
  const prevLap = useRef(1);

  const theme = THEMES[params.theme];
  const cssVars = {
    "--acc": theme.accent,
    "--acc2": theme.accent2,
    "--ok": theme.ok,
    "--warn": theme.warn,
    "--danger": theme.danger,
    "--ring-hi": theme.ringActive,
    "--bg": theme.bg,
  } as CSSProperties;

  const pushToast = useCallback((msg: string, tone: Toast["tone"] = "info") => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-2), { id, msg, tone }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 2600);
  }, []);

  // Sync hover-hold + target altitude + ring radius into live physics
  const syncPhysicsOptions = useCallback((rb: RigidFlight | null, eng: FlightEngine | null, p: FlightParams) => {
    if (rb) rb.setHoverHold(p.hoverHold && lawRef.current === "amo", p.hoverHeight);
    if (eng) eng.setCourseRadius(p.ringRadius);
  }, []);

  // ---- mount: Blood WASM core + Three.js scene + single RAF loop -----------
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    let raf = 0;
    let scene: BoardScene | null = null;
    const sound = new SoundEngine();
    soundRef.current = sound;

    (async () => {
      const engine = await FlightEngine.create();
      if (cancelled) return;
      engineRef.current = engine;

      // Blood rigid body (starts hovering gracefully at target altitude in AMO mode)
      let rigid: RigidFlight | null = null;
      try {
        rigid = RigidFlight.create();
        rigid.init(paramsRef.current.hoverHeight, lawRef.current, paramsRef.current.hoverHold);
      } catch (err) {
        console.error("[aeroboard] Blood rigid core unavailable; using Phase 1 hover model.", err);
        modelRef.current = "hover";
        setModel("hover");
      }
      rigidRef.current = rigid;

      let course: Course;
      try {
        course = rigid ? rigid.course() : new TsCourse();
      } catch (err) {
        console.error("[aeroboard] Blood course unavailable; using TS course.", err);
        course = new TsCourse();
      }
      courseRef.current = course;
      engine.attachCourse(course);
      engine.setCourseRadius(paramsRef.current.ringRadius);

      try {
        scene = new BoardScene(host, paramsRef.current);
      } catch (err) {
        console.error("[aeroboard] WebGL init failed", err);
        setWebglError(true);
        setPhase("ready");
        return;
      }
      sceneRef.current = scene;

      (window as unknown as { __AEROBOARD__?: unknown }).__AEROBOARD__ = {
        scene, engine, rigid: rigidRef.current, course: courseRef.current,
      };
      setPhase("ready");
      prevLap.current = 1;
      let last = performance.now();
      let acc = 0;

      const loop = (now: number) => {
        raf = requestAnimationFrame(loop);
        const dt = Math.min(0.05, Math.max(0.0001, (now - last) / 1000));
        last = now;
        const p = paramsRef.current;
        const eng = engineRef.current;
        const sc = sceneRef.current;
        if (!eng || !sc) return;

        const flying = phaseRef.current === "fly";
        const rb = rigidRef.current;
        let ev;
        if (rb && modelRef.current === "rigid") {
          const inp = readRigidInput(keysRef.current, flying, boostLockRef.current || touchBoostRef.current);
          if (flying && touchSteerRef.current !== 0) inp.strafe = touchSteerRef.current;
          if (flying && touchLiftRef.current !== 0) inp.lift = touchLiftRef.current;
          ev = eng.stepRigid(dt * p.timeScale, rb, inp);
        } else {
          const inp = readInput(keysRef.current, flying);
          if (flying && touchSteerRef.current !== 0) inp.ix = touchSteerRef.current;
          if (flying && touchLiftRef.current !== 0) inp.upIn = touchLiftRef.current;
          ev = eng.step(dt * p.timeScale, inp, p);
        }

        const st = eng.state;
        if (ev.collected.length > 0) {
          if (ev.courseFinished) {
            sound.lap();
            const isNewBest = eng.courseBestTime > 0 && Math.abs(eng.courseLastSplit - eng.courseBestTime) < 0.05;
            setLapBanner({ time: eng.courseLastSplit, best: isNewBest, lap: eng.lap - 1 });
            window.setTimeout(() => setLapBanner(null), 4200);
            pushToast(
              `COURSE COMPLETE · 8/8 RINGS · ${fmtCourseTime(eng.courseLastSplit)}`,
              "ok"
            );
          } else {
            sound.ring();
            const n = eng.hasCourse ? eng.courseCleared % RING_COUNT : eng.score % RING_COUNT;
            pushToast(
              eng.hasCourse
                ? `RING ${eng.courseCleared} CLEARED · ${n === 0 ? 8 : n}/${RING_COUNT} · ${fmtCourseTime(eng.courseLastSplit)}`
                : `GATE SECURED · SCORE ${String(eng.score).padStart(3, "0")}`,
              "ok"
            );
          }
        }
        if (!eng.hasCourse && eng.lap > prevLap.current) {
          prevLap.current = eng.lap;
          sound.lap();
          pushToast(`LAP ${eng.lap} · CANYON LOOPED`, "info");
        }
        if (ev.flags && flying) sound.thud();

        sc.render(st, eng.rings, dt, ev, eng.boostMix, !flying);
        if (flying) sound.update(st[THRUST], st[SPEED], p.maxSpeed, eng.boostMix);

        // Update 3D active-ring reticle directly on DOM (zero React re-renders)
        const retEl = reticleRef.current;
        const ret = sc.targetReticle;
        if (retEl) {
          if (flying && ret.visible) {
            retEl.style.opacity = "1";
            retEl.style.transform = `translate3d(${(ret.x * 100).toFixed(2)}vw, ${(ret.y * 100).toFixed(2)}vh, 0)`;
            if (reticleLabelRef.current) {
              reticleLabelRef.current.textContent = `R${ret.index + 1} · ${Math.round(ret.dist)}m`;
            }
          } else {
            retEl.style.opacity = "0";
          }
        }

        acc += dt;
        if (acc >= 0.08) {
          acc = 0;
          setTele(snapshot(eng, sc.fps, lawLabel(modelRef.current, lawRef.current)));
        }
      };
      raf = requestAnimationFrame(loop);
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      scene?.dispose();
      sound.dispose();
      sceneRef.current = null;
      rigidRef.current = null;
      courseRef.current = null;
      engineRef.current = null;
    };
  }, [pushToast]);

  useEffect(() => { phaseRef.current = phase; }, [phase]);
  useEffect(() => {
    paramsRef.current = params;
    sceneRef.current?.setParams(params);
    syncPhysicsOptions(rigidRef.current, engineRef.current, params);
  }, [params, syncPhysicsOptions]);

  // ---- actions -------------------------------------------------------------
  const engage = useCallback(() => {
    soundRef.current?.ensure();
    soundRef.current?.click();
    setPhase("fly");
    pushToast("CIRCUIT LIVE · THREAD THE GOLD-GREEN RINGS", "ok");
  }, [pushToast]);

  const setParam = useCallback(<K extends keyof FlightParams>(key: K, value: FlightParams[K]) => {
    setParams((p) => ({ ...p, [key]: value }));
  }, []);

  const resetFlight = useCallback(() => {
    engineRef.current?.reset();
    rigidRef.current?.init(paramsRef.current.hoverHeight, lawRef.current, paramsRef.current.hoverHold);
    sceneRef.current?.resetView();
    setLapBanner(null);
    prevLap.current = 1;
    soundRef.current?.click();
    pushToast("FLIGHT & COURSE TIMER RESET", "warn");
  }, [pushToast]);

  const toggleLaw = useCallback(() => {
    const rb = rigidRef.current;
    if (!rb || modelRef.current !== "rigid") {
      pushToast("CONTROL LAW · BLOOD RIGID MODEL ONLY", "warn");
      return;
    }
    const next = rb.toggleLaw();
    lawRef.current = next;
    setLaw(next);
    rb.setHoverHold(paramsRef.current.hoverHold && next === "amo", paramsRef.current.hoverHeight);
    soundRef.current?.click();
    pushToast(
      next === "amo" ? "AMO AUTO-STABILIZER ENGAGED" : "RAW MANUAL · UNASSISTED INERTIA",
      next === "amo" ? "ok" : "warn"
    );
  }, [pushToast]);

  const chooseLaw = useCallback((l: ControlLaw) => {
    const rb = rigidRef.current;
    if (!rb || modelRef.current !== "rigid") return;
    lawRef.current = rb.setLaw(l);
    setLaw(lawRef.current);
    rb.setHoverHold(paramsRef.current.hoverHold && lawRef.current === "amo", paramsRef.current.hoverHeight);
    soundRef.current?.click();
  }, []);

  const toggleBoost = useCallback(() => {
    boostLockRef.current = !boostLockRef.current;
    setBoostLock(boostLockRef.current);
    soundRef.current?.click();
    pushToast(boostLockRef.current ? "AFTERBURNER BOOST ENGAGED" : "AFTERBURNER STANDBY", boostLockRef.current ? "ok" : "info");
  }, [pushToast]);

  const chooseModel = useCallback((m: FlightModel) => {
    if (m === "rigid" && !rigidRef.current) {
      pushToast("BLOOD RIGID CORE UNAVAILABLE", "danger");
      return;
    }
    modelRef.current = m;
    setModel(m);
    engineRef.current?.reset();
    rigidRef.current?.init(paramsRef.current.hoverHeight, lawRef.current, paramsRef.current.hoverHold);
    sceneRef.current?.resetView();
    prevLap.current = 1;
    soundRef.current?.click();
    pushToast(m === "rigid" ? "BLOOD RIGID CORE ONLINE" : "HOVER CORE ONLINE", "info");
  }, [pushToast]);

  const randomize = useCallback(() => {
    const r = (a: number, b: number) => a + Math.random() * (b - a);
    const themes = ["neon", "ember", "viridian", "solar"] as const;
    const modes = ["chase", "orbit", "deck", "cinematic", "top"] as const;
    setParams((p) => ({
      ...p,
      theme: themes[Math.floor(Math.random() * themes.length)],
      cameraMode: modes[Math.floor(Math.random() * modes.length)],
      hoverHeight: Math.round(r(5, 14) * 2) / 2,
      timeScale: Math.round(r(0.85, 1.35) * 20) / 20,
      bloom: Math.round(r(0.55, 1.35) * 20) / 20,
      fog: Math.round(r(0.0022, 0.0062) * 5000) / 5000,
      rotorGlow: Math.round(r(1.4, 3.2) * 10) / 10,
      camDist: Math.round(r(8, 22) * 2) / 2,
      fov: Math.round(r(54, 78)),
      wireframe: Math.random() < 0.12,
    }));
    soundRef.current?.click();
    pushToast("SCENE & PALETTE RANDOMIZED", "info");
  }, [pushToast]);

  const exportPNG = useCallback(() => {
    const url = sceneRef.current?.exportPNG();
    if (!url) { pushToast("RENDERER NOT READY", "danger"); return; }
    const a = document.createElement("a");
    a.href = url;
    a.download = `aeroboard-phase3-${Date.now()}.png`;
    a.click();
    soundRef.current?.click();
    pushToast("FRAME EXPORTED · PNG SAVED", "ok");
  }, [pushToast]);

  const toggleMute = useCallback(() => {
    soundRef.current?.ensure();
    setMuted((m) => {
      const next = !m;
      soundRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const restoreDefaults = useCallback(() => {
    setParams(DEFAULT_PARAMS);
    boostLockRef.current = false;
    setBoostLock(false);
    soundRef.current?.click();
    pushToast("DEFAULT PARAMETERS RESTORED", "info");
  }, [pushToast]);

  // ---- keyboard ------------------------------------------------------------
  useEffect(() => {
    const camKeys: Record<string, FlightParams["cameraMode"]> = {
      Digit1: "chase",
      Digit2: "orbit",
      Digit3: "deck",
      Digit4: "cinematic",
      Digit5: "top",
    };
    const down = (e: KeyboardEvent) => {
      keysRef.current.add(e.code);
      if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) e.preventDefault();
      if (e.repeat) return;
      if (phaseRef.current === "ready" && (e.code === "Enter" || e.code === "Space")) { engage(); return; }
      if (camKeys[e.code]) {
        setParam("cameraMode", camKeys[e.code]);
        soundRef.current?.click();
        return;
      }
      switch (e.code) {
        case "KeyR": resetFlight(); break;
        case "KeyT": toggleLaw(); break;
        case "KeyM": toggleMute(); break;
        case "KeyH": setHelpOpen((v) => !v); break;
        case "KeyP": exportPNG(); break;
        case "Escape": setHelpOpen(false); setDeckOpen(false); break;
      }
    };
    const up = (e: KeyboardEvent) => keysRef.current.delete(e.code);
    const blur = () => {
      keysRef.current.clear();
      touchSteerRef.current = 0;
      touchLiftRef.current = 0;
      touchBoostRef.current = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [engage, resetFlight, toggleLaw, toggleMute, exportPNG, setParam]);

  const toastColor = (t: Toast["tone"]) =>
    t === "ok" ? "var(--ring-hi)" : t === "warn" ? "var(--warn)" : t === "danger" ? "var(--danger)" : "var(--acc)";

  const clearedInLap = tele.hasCourse ? tele.courseCleared % RING_COUNT : tele.score % RING_COUNT;

  return (
    <div className="font-body fixed inset-0 overflow-hidden bg-[color:var(--bg)] text-slate-200" style={cssVars}>
      {/* 3D viewport */}
      <div ref={hostRef} className="absolute inset-0" />
      <div className="vignette pointer-events-none absolute inset-0 z-[5]" />
      <div className="scanlines pointer-events-none absolute inset-0 z-[5] opacity-20" />
      {tele.flags > 0 && phase === "fly" && (
        <div
          className="pointer-events-none absolute inset-0 z-[6]"
          style={{ boxShadow: "inset 0 0 130px color-mix(in srgb, var(--danger) 52%, transparent)" }}
        />
      )}

      {/* 3D screen-projected active target ring reticle */}
      <div
        ref={reticleRef}
        className="pointer-events-none fixed top-0 left-0 z-[8] opacity-0 transition-opacity duration-150"
        style={{ willChange: "transform" }}
      >
        <div className="relative -translate-x-1/2 -translate-y-1/2">
          <div className="h-8 w-8 rotate-45 border border-[color:var(--ring-hi)]/85 shadow-[0_0_12px_var(--ring-hi)]" />
          <span
            ref={reticleLabelRef}
            className="absolute top-9 left-1/2 -translate-x-1/2 whitespace-nowrap bg-black/75 px-1.5 py-0.5 font-display text-[8.5px] font-bold tracking-[0.16em] text-[color:var(--ring-hi)] border border-[color:var(--ring-hi)]/45"
          >
            R1 · 60m
          </span>
        </div>
      </div>

      {/* ===== top bar ===== */}
      <header className="absolute inset-x-0 top-0 z-30 flex h-[50px] items-center justify-between gap-1.5 border-b border-white/10 bg-gradient-to-b from-black/80 to-black/40 px-2 backdrop-blur-md sm:gap-2 sm:px-3">
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {ROTOR_MARK}
          <div className="leading-none">
            <div className="font-display text-[10px] font-black tracking-[0.12em] text-white sm:text-[13px] sm:tracking-[0.22em]">
              AERO<span className="hidden sm:inline">BOARD</span><span className="text-[color:var(--acc)]">-3D</span>
            </div>
            <div className="mt-0.5 hidden text-[8px] font-bold tracking-[0.28em] text-slate-400 sm:block">
              PHASE 3 · SKYLINE CIRCUIT
            </div>
          </div>
        </div>

        {/* Unified live course counter + status chips */}
        <div className="flex min-w-0 items-center gap-1.5 sm:ml-2">
          <span className="chip chip-ring px-1.5 text-[8px] tracking-[0.06em] sm:px-2.5 sm:text-[9px] sm:tracking-[0.16em]">
            RINGS: {clearedInLap}/{RING_COUNT} · {fmtCourseTime(tele.hasCourse ? tele.courseTime : tele.time)}
          </span>
          <span className={cn("chip hidden md:inline-flex", tele.kind === "wasm" ? "chip-ok" : "chip-warn")}>
            {tele.kind === "wasm" ? "BLOOD WASM32" : tele.kind === "ts" ? "TS CORE" : "BOOT"}
          </span>
          <span className="chip chip-acc hidden lg:inline-flex">{tele.law}</span>
          <span className="chip hidden xl:inline-flex">{Math.round(tele.fps)} FPS</span>
        </div>

        <div className="hidden flex-1 sm:block" />

        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          <IconBtn label={muted ? "Unmute audio (M)" : "Mute audio (M)"} onClick={toggleMute} active={!muted} className="px-1.5 sm:px-2">
            <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="currentColor" aria-hidden>
              <path d="M3 7v6h4l5 4V3L7 7H3Z" />
              {muted ? (
                <path d="M14 7l5 6m0-6l-5 6" stroke="currentColor" strokeWidth="1.6" fill="none" />
              ) : (
                <path d="M14.5 6.5a5 5 0 010 7M16.5 4.5a8 8 0 010 11" stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinecap="round" />
              )}
            </svg>
            <span className="hidden sm:inline">{muted ? "MUTED" : "SOUND"}</span>
          </IconBtn>
          <IconBtn label="Export frame as PNG (P)" onClick={exportPNG} className="hidden px-1.5 sm:flex sm:px-2">
            <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
              <rect x="2.5" y="5.5" width="15" height="11" rx="1.5" />
              <circle cx="10" cy="11" r="3" />
              <path d="M7 5.5 8.5 3h3L13 5.5" />
            </svg>
            <span className="hidden sm:inline">PNG</span>
          </IconBtn>
          <IconBtn label="Help & controls (H)" onClick={() => setHelpOpen(true)} className="px-1.5 sm:px-2">
            <span className="font-display text-[12px] leading-none">?</span>
          </IconBtn>
          <IconBtn label="Reset flight (R)" onClick={resetFlight} className="px-1.5 sm:px-2">
            <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
              <path d="M4 10a6 6 0 106-6" strokeLinecap="round" />
              <path d="M10 1.5 7 4l3 2.5" fill="currentColor" stroke="none" />
            </svg>
          </IconBtn>
        </div>
      </header>

      {/* ===== left telemetry ===== */}
      <aside className="hud-scroll absolute top-[60px] bottom-[54px] left-3 z-10 hidden w-[254px] overflow-y-auto pr-1 md:block">
        <Telemetry tele={tele} />
      </aside>

      {/* ===== right permanently visible flight deck ===== */}
      <aside
        className={cn(
          "absolute top-[50px] right-0 bottom-0 z-30 w-[296px] max-w-[86vw] border-l border-white/10",
          "bg-gradient-to-b from-[#070b18]/92 to-[#04060f]/94 backdrop-blur-md transition-transform duration-300",
          "lg:translate-x-0",
          deckOpen ? "translate-x-0" : "translate-x-full"
        )}
      >
        <div className="flex h-[36px] items-center justify-between border-b border-white/10 px-3">
          <div className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[color:var(--ring-hi)] shadow-[0_0_8px_var(--ring-hi)]" />
            <span className="acc-glow font-display text-[10.5px] font-bold tracking-[0.26em] text-[color:var(--acc)]">
              FLIGHT DECK
            </span>
          </div>
          <button
            type="button"
            aria-label="Close flight deck"
            onClick={() => setDeckOpen(false)}
            className="flex h-6 w-6 items-center justify-center border border-white/15 text-slate-400 hover:text-white lg:hidden"
          >
            ✕
          </button>
        </div>
        <div className="hud-scroll h-[calc(100%-36px)] overflow-y-auto p-2.5">
          <ControlDeck
            params={params}
            onParam={setParam}
            model={model}
            onModel={chooseModel}
            law={law}
            onLaw={chooseLaw}
            onToggleLaw={toggleLaw}
            boosting={boostLock || tele.boostMix > 0.25}
            onToggleBoost={toggleBoost}
            onResetFlight={resetFlight}
            onRandomize={randomize}
            onExport={exportPNG}
            onDefaults={restoreDefaults}
          />
        </div>
      </aside>

      {/* mobile deck drawer tab */}
      <button
        type="button"
        onClick={() => setDeckOpen((v) => !v)}
        className={cn(
          "absolute top-[42%] z-40 border border-white/15 bg-black/75 px-1.5 py-3 backdrop-blur-md transition-all lg:hidden",
          deckOpen ? "text-[color:var(--acc)]" : "text-slate-300"
        )}
        style={{ right: deckOpen ? "min(296px, 86vw)" : 0 }}
        aria-label="Toggle flight deck"
      >
        <span className="font-display text-[9px] font-bold tracking-[0.3em]" style={{ writingMode: "vertical-rl" }}>
          {deckOpen ? "CLOSE ▸" : "◂ DECK"}
        </span>
      </button>

      {/* mobile touch controls */}
      {phase === "fly" && (
        <div className="pointer-events-auto absolute right-3 bottom-3 left-3 z-20 flex items-end justify-between md:hidden">
          <div className="flex gap-2">
            <button
              type="button"
              aria-label="Steer left"
              className="touch-btn flex h-12 w-12 items-center justify-center border border-[color:var(--acc)]/50 bg-black/65 font-display text-base text-[color:var(--acc)] backdrop-blur-md active:bg-[color:var(--acc)]/30"
              onPointerDown={(e) => { e.preventDefault(); touchSteerRef.current = -1; }}
              onPointerUp={() => { touchSteerRef.current = 0; }}
              onPointerCancel={() => { touchSteerRef.current = 0; }}
            >
              ◀
            </button>
            <button
              type="button"
              aria-label="Steer right"
              className="touch-btn flex h-12 w-12 items-center justify-center border border-[color:var(--acc)]/50 bg-black/65 font-display text-base text-[color:var(--acc)] backdrop-blur-md active:bg-[color:var(--acc)]/30"
              onPointerDown={(e) => { e.preventDefault(); touchSteerRef.current = 1; }}
              onPointerUp={() => { touchSteerRef.current = 0; }}
              onPointerCancel={() => { touchSteerRef.current = 0; }}
            >
              ▶
            </button>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              aria-label="Lift up"
              className="touch-btn flex h-12 px-4 items-center justify-center border border-[color:var(--ring-hi)]/55 bg-black/65 font-display text-[10px] font-bold tracking-[0.16em] text-[color:var(--ring-hi)] backdrop-blur-md active:bg-[color:var(--ring-hi)]/30"
              onPointerDown={(e) => { e.preventDefault(); touchLiftRef.current = 1; }}
              onPointerUp={() => { touchLiftRef.current = 0; }}
              onPointerCancel={() => { touchLiftRef.current = 0; }}
            >
              ▲ LIFT
            </button>
            <button
              type="button"
              aria-label="Boost"
              className="touch-btn flex h-12 px-4 items-center justify-center border border-[color:var(--acc2)]/60 bg-black/65 font-display text-[10px] font-bold tracking-[0.16em] text-[color:var(--acc2)] backdrop-blur-md active:bg-[color:var(--acc2)]/30"
              onPointerDown={(e) => { e.preventDefault(); touchBoostRef.current = true; }}
              onPointerUp={() => { touchBoostRef.current = false; }}
              onPointerCancel={() => { touchBoostRef.current = false; }}
            >
              ⚡ BOOST
            </button>
          </div>
        </div>
      )}

      {/* ===== bottom hints (desktop) ===== */}
      <footer className="pointer-events-none absolute right-[296px] bottom-0 left-0 z-10 hidden flex-col items-center gap-1 pb-2.5 md:flex">
        <div className="flex items-center gap-3 text-[10px] text-slate-300">
          <span className="flex items-center gap-1"><KeyCap k="W A S D" /> tilt-thrust</span>
          <span className="flex items-center gap-1"><KeyCap k="SPACE / SHIFT" /> climb/dive</span>
          <span className="flex items-center gap-1"><KeyCap k="B" /> boost</span>
          <span className="flex items-center gap-1"><KeyCap k="T" /> RAW/AMO</span>
          <span className="flex items-center gap-1"><KeyCap k="1–5" /> cameras</span>
          <span className="flex items-center gap-1"><KeyCap k="DRAG" /> orbit</span>
          <span className="flex items-center gap-1"><KeyCap k="R" /> reset</span>
        </div>
      </footer>

      {/* ===== course complete lap banner ===== */}
      {lapBanner && (
        <div className="pointer-events-none absolute top-[62px] right-0 left-0 z-40 flex justify-center px-3 md:right-[296px]">
          <div
            className="anim-rise border border-[color:var(--ring-hi)] bg-black/85 px-6 py-2.5 text-center backdrop-blur-md"
            style={{ boxShadow: "0 0 32px color-mix(in srgb, var(--ring-hi) 45%, transparent)" }}
          >
            <div className="font-display text-[11px] font-black tracking-[0.34em] text-[color:var(--ring-hi)] ring-glow">
              CIRCUIT LAP {String(lapBanner.lap).padStart(2, "0")} COMPLETE · 8/8 RINGS
            </div>
            <div className="mt-1 font-display text-lg font-bold tabular-nums text-white">
              {fmtCourseTime(lapBanner.time)}
              {lapBanner.best && (
                <span className="ml-2 border border-[color:var(--ok)] px-1.5 py-0.5 text-[9px] tracking-[0.2em] text-[color:var(--ok)]">
                  NEW BEST
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===== toasts ===== */}
      <div className="pointer-events-none absolute right-0 bottom-20 left-0 z-40 flex flex-col items-center gap-1.5 px-3 md:right-[296px] md:bottom-12">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="border bg-black/80 px-3 py-1.5 font-display text-[10px] font-bold tracking-[0.18em] backdrop-blur-md"
            style={{
              borderColor: toastColor(t.tone),
              color: toastColor(t.tone),
              boxShadow: `0 0 18px color-mix(in srgb, ${toastColor(t.tone)} 35%, transparent)`,
              animation: "toastIn .25s cubic-bezier(.2,.9,.3,1.4) both",
            }}
          >
            {t.msg}
          </div>
        ))}
      </div>

      {/* ===== boot overlay ===== */}
      {phase === "boot" && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-5 bg-[color:var(--bg)]">
          <div className="animate-[spinRotor_1.6s_linear_infinite]">{ROTOR_MARK}</div>
          <div className="font-display text-sm font-bold tracking-[0.4em] text-[color:var(--acc)]">
            SPOOLING BLOOD WASM CORE
          </div>
          <div className="h-0.5 w-52 overflow-hidden rounded bg-white/10">
            <div
              className="h-full w-full"
              style={{
                background: "linear-gradient(90deg, transparent, var(--acc), var(--ring-hi), transparent)",
                backgroundSize: "200% 100%",
                animation: "shimmer 1.1s linear infinite",
              }}
            />
          </div>
        </div>
      )}

      {/* ===== engage overlay (framed cleanly at top so board + ring stay 100% unobstructed) ===== */}
      {phase === "ready" && !webglError && (
        <div className="pointer-events-none absolute inset-x-0 top-[50px] bottom-0 z-50 flex items-start justify-center bg-gradient-to-b from-black/65 via-transparent to-transparent px-4 pt-5 md:right-[296px] md:left-[264px]">
          <div className="anim-rise pointer-events-auto flex max-w-lg flex-col items-center border border-[color:var(--acc)]/35 bg-[#050915]/82 px-6 py-5 text-center backdrop-blur-md">
            <div className="mb-1.5 flex items-center gap-2.5">
              <span className="h-px w-8 bg-gradient-to-r from-transparent to-[color:var(--acc)]" />
              <span className="text-[9.5px] font-bold tracking-[0.38em] text-[color:var(--ring-hi)]">
                PHASE 3 · 8-RING SKYLINE CIRCUIT
              </span>
              <span className="h-px w-8 bg-gradient-to-l from-transparent to-[color:var(--acc2)]" />
            </div>
            <h1 className="font-display text-4xl font-black tracking-[0.08em] text-white sm:text-5xl">
              AERO<span className="text-[color:var(--acc)] acc-glow">BOARD</span>
            </h1>
            <p className="mt-1.5 max-w-sm text-xs font-medium tracking-wide text-slate-200 sm:text-sm">
              Ten ducted rotors. Blood WASM32 rigid-body flight. Thread all 8 gold-green checkpoint rings.
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
              <span className="chip chip-ok">BLOOD WASM32</span>
              <span className="chip chip-ring">8 CHECKPOINT RINGS</span>
              <span className="chip chip-acc">RAW ↔ AMO</span>
            </div>
            <button
              type="button"
              onClick={engage}
              className="mt-4 border border-[color:var(--ring-hi)] bg-[color:var(--ring-hi)]/15 px-9 py-2.5 font-display text-xs font-black tracking-[0.38em] text-[color:var(--ring-hi)] transition-all hover:bg-[color:var(--ring-hi)]/28 active:scale-95 sm:text-sm"
              style={{ animation: "pulseGlow 2s ease-in-out infinite" }}
            >
              ▶ LAUNCH FLIGHT
            </button>
          </div>
        </div>
      )}

      {/* WebGL failure notice */}
      {webglError && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/85 p-6">
          <div className="hud-panel max-w-md p-6 text-center">
            <h2 className="font-display text-lg font-bold tracking-[0.2em] text-[color:var(--danger)]">
              WEBGL UNAVAILABLE
            </h2>
            <p className="mt-3 text-sm text-slate-300">
              Enable hardware acceleration in Brave (brave://settings/system) or open in a WebGL2 browser.
            </p>
          </div>
        </div>
      )}

      {/* ===== help modal ===== */}
      {helpOpen && (
        <div
          className="absolute inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setHelpOpen(false)}
        >
          <div className="hud-panel anim-rise hud-scroll max-h-[85vh] w-full max-w-lg overflow-y-auto p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="acc-glow font-display text-base font-black tracking-[0.3em] text-[color:var(--acc)]">
                FLIGHT MANUAL
              </h2>
              <button type="button" onClick={() => setHelpOpen(false)} className="border border-white/15 px-2 py-0.5 text-slate-400 hover:text-white">
                ✕
              </button>
            </div>
            <div className="mt-4 space-y-1.5 text-[12px] text-slate-300">
              {(
                [
                  ["W / S · ↑ / ↓", "tilt-thrust forward / reverse"],
                  ["A / D · ← / →", "bank / strafe thrust left / right"],
                  ["SPACE / SHIFT", "climb lift / controlled dive"],
                  ["B / F", "engage afterburner boost"],
                  ["Q / E", "yaw turn left / right"],
                  ["T", "toggle RAW manual / AMO auto-stabilizer"],
                  ["1 / 2 / 3 / 4 / 5", "CHASE / ORBIT / DECK / CINE / TOP camera"],
                  ["DRAG / RIGHT-DRAG", "360° orbit / pan camera"],
                  ["WHEEL / PINCH", "zoom camera"],
                  ["R", "reset flight & course timer"],
                  ["M", "mute / unmute all audio"],
                  ["P", "export current frame as PNG"],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="flex items-center justify-between gap-4 border-b border-white/5 pb-1.5">
                  <KeyCap k={k} />
                  <span className="text-right text-slate-300">{v}</span>
                </div>
              ))}
            </div>
            <div className="mt-4 text-[11px] leading-relaxed text-slate-400">
              <span className="font-bold tracking-[0.2em] text-[color:var(--ring-hi)]">CIRCUIT — </span>
              Thread all 8 glowing neon gold-green checkpoint rings down the canyon skyline. Blood WASM32 owns
              rigid-body lift, tilt thrust, gravity, AMO damping, checkpoint coordinates, pass detection,
              and lap timing.
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
