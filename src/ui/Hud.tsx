import type { PointerEvent as ReactPointerEvent } from "react";
import { ROTOR_COUNT, type BackendKind, type Telemetry } from "../core/types";
import { CAMERA_LABELS, CAMERA_MODES, type CameraMode } from "../scene/cameraRig";
import { cn } from "../utils/cn";

interface HudProps {
  telemetry: Telemetry;
  backend: BackendKind | "loading";
  ready: boolean;
  error: string | null;
  cameraMode: CameraMode;
  onCameraMode: (mode: CameraMode) => void;
  onReset: () => void;
  onTouchSteer: (value: number) => void;
  onTouchBoost: (active: boolean) => void;
}

const clampNum = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60) % 100;
  const secs = total % 60;
  return `${minutes.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}

/** Interpolate two RGB triples into a CSS `r, g, b` string. */
function mixColor(a: [number, number, number], b: [number, number, number], t: number): string {
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * clampNum(t, 0, 1)));
  return `${c[0]}, ${c[1]}, ${c[2]}`;
}

function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={cn("h-11 w-11 shrink-0", className)} aria-hidden="true">
      <defs>
        <linearGradient id="ab-logo-edge" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="rgba(103,232,255,0.8)" />
          <stop offset="0.55" stopColor="rgba(255,255,255,0.16)" />
          <stop offset="1" stopColor="rgba(255,177,94,0.72)" />
        </linearGradient>
      </defs>
      <rect
        x="1.2"
        y="1.2"
        width="45.6"
        height="45.6"
        rx="13"
        fill="rgba(6,9,17,0.68)"
        stroke="url(#ab-logo-edge)"
        strokeWidth="1.2"
      />
      {Array.from({ length: 10 }, (_, index) => {
        const row = index < 5 ? 0 : 1;
        const col = index % 5;
        const hot = row === 1 && col === 2;
        return (
          <circle
            key={index}
            cx={12 + col * 6}
            cy={19 + row * 10}
            r="2.15"
            fill={hot ? "#ffb15e" : "#67e8ff"}
            fillOpacity={row === 0 ? 0.9 : hot ? 1 : 0.62}
          />
        );
      })}
      <path d="M12 35.5h24" stroke="rgba(255,255,255,0.16)" strokeWidth="1" strokeLinecap="round" />
    </svg>
  );
}

function ResetIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 8a5.5 5.5 0 1 0 1.8-4.05" />
      <path d="M2.2 2.2v3.3h3.3" />
    </svg>
  );
}

function SteerIcon({ direction }: { direction: "left" | "right" }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={cn("h-4 w-4", direction === "right" && "-scale-x-100")}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9.5 3 4.5 8l5 5" />
    </svg>
  );
}

function BoltIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="currentColor" aria-hidden="true">
      <path d="M9.3 1.4 3.7 9.1h3.5l-.8 5.5 6-8.3H8.7l.6-4.9Z" />
    </svg>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <span className="inline-flex items-baseline gap-2 whitespace-nowrap">
      <span className="text-white/35">{label}</span>
      <span className={cn("text-[11px] tracking-[0.1em] tabular-nums", accent ? "text-[#ffcb96]" : "text-white/85")}>
        {value}
      </span>
    </span>
  );
}

function Hint({ keys, label }: { keys: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span className="inline-flex h-[21px] items-center rounded-[5px] border border-white/15 bg-white/[0.05] px-1.5 text-[9px] tracking-[0.06em] text-white/70 shadow-[inset_0_-1px_0_rgba(0,0,0,0.4)]">
        {keys}
      </span>
      <span>{label}</span>
    </span>
  );
}

function RotorDial({ label, value }: { label: string; value: number }) {
  const fill = clampNum((value - 0.25) / (1.48 - 0.25), 0, 1);
  const heat = clampNum((value - 1.0) / 0.42, 0, 1);
  const rgb = mixColor([104, 232, 255], [255, 178, 100], heat);
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className="relative flex h-[42px] w-[42px] items-center justify-center">
        <svg viewBox="0 0 44 44" className="absolute inset-0 h-full w-full -rotate-90" aria-hidden="true">
          <circle cx="22" cy="22" r="18" fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="2.5" />
          <circle
            cx="22"
            cy="22"
            r="18"
            fill="none"
            stroke={`rgb(${rgb})`}
            strokeWidth="2.5"
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={`${(fill * 100).toFixed(1)} 100`}
            style={{ filter: `drop-shadow(0 0 4px rgba(${rgb}, 0.55))`, transition: "stroke-dasharray 120ms linear, stroke 160ms linear" }}
          />
        </svg>
        <span className="font-mono text-[8.5px] tracking-[0.06em] text-white/70">{label}</span>
      </div>
      <span className="font-mono text-[9px] leading-none tracking-[0.02em] text-white/40 tabular-nums" title="Rotor thrust (units)">
        {value.toFixed(2)}
      </span>
    </div>
  );
}

function CameraDock({
  mode,
  onSelect,
  onReset,
}: {
  mode: CameraMode;
  onSelect: (mode: CameraMode) => void;
  onReset: () => void;
}) {
  return (
    <div className="glass flex items-center gap-0.5 rounded-full p-1">
      {CAMERA_MODES.map((item, index) => {
        const active = mode === item;
        return (
          <button
            key={item}
            type="button"
            onClick={() => onSelect(item)}
            aria-pressed={active}
            className={cn(
              "rounded-full px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.18em] transition-colors duration-200 sm:px-3.5 sm:text-[10px]",
              active
                ? "bg-white/[0.1] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
                : "text-white/45 hover:text-white/80"
            )}
          >
            <span className={cn("mr-1.5 hidden tabular-nums sm:inline", active ? "text-[#67e8ff]" : "text-white/20")}>
              {index + 1}
            </span>
            {CAMERA_LABELS[item]}
          </button>
        );
      })}
      <span className="mx-0.5 h-4 w-px bg-white/10" />
      <button
        type="button"
        onClick={onReset}
        aria-label="Reset ride"
        title="Reset ride (R)"
        className="flex h-8 w-8 items-center justify-center rounded-full text-white/55 transition-colors duration-200 hover:bg-white/[0.08] hover:text-white"
      >
        <ResetIcon />
      </button>
    </div>
  );
}

function LoadingOverlay({ show, error }: { show: boolean; error: string | null }) {
  return (
    <div
      className={cn(
        "absolute inset-0 z-50 flex items-center justify-center transition-opacity duration-700 ease-out",
        show ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"
      )}
      aria-hidden={!show}
    >
      <div className="absolute inset-0 bg-[#04050b]" />
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(75% 60% at 50% 64%, rgba(255,120,80,0.16), transparent 65%), radial-gradient(60% 50% at 50% 28%, rgba(80,190,255,0.12), transparent 70%)",
        }}
      />
      <div
        className="absolute inset-0 opacity-[0.14]"
        style={{
          backgroundImage:
            "linear-gradient(rgba(255,255,255,0.22) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.22) 1px, transparent 1px)",
          backgroundSize: "72px 72px",
          maskImage: "radial-gradient(60% 55% at 50% 55%, black, transparent 75%)",
          WebkitMaskImage: "radial-gradient(60% 55% at 50% 55%, black, transparent 75%)",
        }}
      />
      <div className="relative flex flex-col items-center px-6 text-center">
        <LogoMark className="h-16 w-16" />
        <div className="mt-5 text-[15px] font-semibold uppercase tracking-[0.42em] text-white/95">Aeroboard</div>
        <div className="mt-2 font-mono text-[10px] uppercase tracking-[0.3em] text-white/40">
          Canyon run <span className="text-white/20">/</span> Phase 01
        </div>
        <div className="mt-8 h-[2px] w-60 overflow-hidden rounded-full bg-white/10">
          <div
            className={cn(
              "h-full w-full rounded-full bg-gradient-to-r from-[#67e8ff] via-[#a7ecff] to-[#ffb15e]",
              error ? "opacity-40" : "loader-bar"
            )}
          />
        </div>
        <div className="mt-4 font-mono text-[9px] uppercase tracking-[0.26em] text-white/35">
          {error ? "Renderer unavailable" : "Spooling ten rotors"}
        </div>
        {error ? (
          <div className="mt-4 max-w-sm text-xs leading-relaxed text-white/50">
            This flight deck needs WebGL2. {error}
          </div>
        ) : (
          <div className="mt-1.5 font-mono text-[9px] uppercase tracking-[0.24em] text-white/20">
            Blood core · Three.js · 10-rotor mesh
          </div>
        )}
      </div>
    </div>
  );
}

export function Hud({
  telemetry,
  backend,
  ready,
  error,
  cameraMode,
  onCameraMode,
  onReset,
  onTouchSteer,
  onTouchBoost,
}: HudProps) {
  const t = telemetry;
  const speedKph = Math.round(t.speed * 3.6);
  const gaugePct = clampNum(speedKph / 200, 0, 1) * 100;
  const cellPct = Math.round(clampNum(t.energy, 0, 1) * 100);
  const rotors = Array.from({ length: ROTOR_COUNT }, (_, index) => t.rotors[index] ?? 0.86);
  const rpmAvg = Math.round(t.rpm.reduce((sum, value) => sum + value, 0) / Math.max(t.rpm.length, 1));
  const isWasm = backend === "blood-wasm";
  const backendDot =
    backend === "loading" ? "bg-white/40" : isWasm ? "live-dot bg-[#7dffb0]" : "bg-[#ffb15e]";

  const capture = (element: HTMLButtonElement, pointerId: number) => {
    try {
      element.setPointerCapture(pointerId);
    } catch {
      // Synthetic or already-released pointers have nothing to capture.
    }
  };

  const beginSteer = (value: number) => (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    capture(event.currentTarget, event.pointerId);
    onTouchSteer(value);
  };
  const endSteer = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    onTouchSteer(0);
  };
  const beginBoost = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    capture(event.currentTarget, event.pointerId);
    onTouchBoost(true);
  };
  const endBoost = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    onTouchBoost(false);
  };

  return (
    <>
      <h1 className="sr-only">Aeroboard — Canyon Run, Phase 01</h1>

      <div className="pointer-events-none absolute inset-0 z-20" aria-hidden={!ready}>
        {/* Brand + core status */}
        <header className="absolute inset-x-0 top-0 flex items-start justify-between gap-3 px-4 pt-5 sm:gap-4 sm:px-7 sm:pt-6">
          <div className="reveal reveal-1 flex items-center gap-3 sm:gap-3.5">
            <LogoMark className="h-10 w-10 sm:h-11 sm:w-11" />
            <div className="leading-none">
              <div className="text-[1.02rem] font-semibold uppercase tracking-[0.24em] text-white/95 sm:text-[1.15rem] sm:tracking-[0.28em]">
                Aeroboard
              </div>
              <div className="mt-1.5 font-mono text-[9px] uppercase tracking-[0.22em] text-white/45 sm:mt-2 sm:text-[10px] sm:tracking-[0.28em]">
                Flight deck <span className="mx-1 text-white/25">/</span> Phase 01
              </div>
            </div>
          </div>

          <div className="reveal reveal-2 flex items-center gap-2">
            <span className="glass-soft hidden items-center gap-2 rounded-full px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.2em] text-white/55 sm:inline-flex">
              <span className="live-dot inline-block h-1.5 w-1.5 rounded-full bg-[#67e8ff]" />
              Auto-assist
            </span>
            <span
              className="glass-soft inline-flex items-center gap-2 rounded-full px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-white/70 sm:text-[10px]"
              title="Flight-cell backend"
            >
              <span className={cn("inline-block h-1.5 w-1.5 shrink-0 rounded-full", backendDot)} />
              {backend === "loading" ? (
                "Loading core"
              ) : (
                <>
                  <span className="hidden sm:inline">{isWasm ? "Blood · " : ""}</span>
                  {isWasm ? "WASM32" : "JS bridge"}
                </>
              )}
            </span>
          </div>
        </header>

        {/* Camera dock, top right beneath the status pill */}
        <div className="reveal reveal-3 pointer-events-auto absolute right-4 top-[4.5rem] sm:right-7 sm:top-[5.2rem]">
          <CameraDock mode={cameraMode} onSelect={onCameraMode} onReset={onReset} />
        </div>

        {/* Centre ribbon on wide screens */}
        <div className="reveal reveal-3 absolute left-1/2 top-7 hidden -translate-x-1/2 items-center gap-4 font-mono text-[10px] uppercase tracking-[0.26em] text-white/45 xl:flex">
          <span className="h-px w-8 bg-white/15" />
          Sector 07 <span className="text-white/20">/</span> <span className="text-white/75">Neon Canyon Run</span>
          <span className="h-px w-8 bg-white/15" />
        </div>

        {/* Ground speed + flight stats */}
        <div className="reveal reveal-4 absolute bottom-[8.6rem] left-4 origin-bottom-left scale-[0.84] sm:left-7 sm:scale-100 lg:bottom-7">
          <div className="flex items-center gap-2.5 font-mono text-[9px] uppercase tracking-[0.26em] text-white/50 sm:text-[10px]">
            <span className="h-px w-6 bg-[#67e8ff]/70" />
            Ground speed
          </div>
          <div className="mt-2 flex items-end gap-2.5 sm:mt-2.5">
            <span className="text-[clamp(4.1rem,8vw,7.9rem)] font-medium leading-[0.8] tracking-[-0.065em] text-white tabular-nums [text-shadow:0_10px_40px_rgba(0,0,0,0.45)]">
              {speedKph}
            </span>
            <span className="mb-0.5 flex flex-col gap-1.5 font-mono text-[9px] uppercase tracking-[0.22em] text-white/45 sm:text-[10px]">
              <span className="text-white/70">km/h</span>
              <span>T+{formatClock(t.time)}</span>
            </span>
          </div>
          <div className="mt-4 flex w-[min(66vw,360px)] items-center gap-3">
            <div className="relative h-[2px] flex-1 overflow-hidden rounded-full bg-white/10">
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-[#3edcff]/80 via-[#9af0ff] to-[#ffc27a] transition-[width] duration-100 ease-linear"
                style={{ width: `${gaugePct}%` }}
              />
            </div>
            <span className="font-mono text-[9px] uppercase tracking-[0.2em] text-white/40 tabular-nums">
              {Math.round(gaugePct).toString().padStart(2, "0")}%
            </span>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 font-mono text-[9px] uppercase tracking-[0.18em] text-white/40 sm:mt-5 sm:gap-x-6 sm:text-[10px]">
            <Stat label="Alt" value={`${t.altitude.toFixed(1)} m`} />
            <Stat label="G-load" value={t.gLoad.toFixed(2)} />
            <Stat label="Cell" value={`${cellPct}%`} accent />
            <span className="hidden items-center gap-2 xl:inline-flex">
              <span className="h-1 w-1 rounded-full bg-[#ffb15e]" /> Auto-assist
            </span>
          </div>
        </div>

        {/* Ten-rotor array */}
        <aside className="glass reveal reveal-5 pointer-events-auto absolute bottom-7 right-7 hidden w-[318px] rounded-[24px] p-4 lg:block">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.24em] text-white/55">
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#67e8ff]" />
              Rotor array
            </div>
            <span className="font-mono text-[9px] uppercase tracking-[0.16em] text-white/35">10 / 10 online</span>
          </div>

          <div className="mt-4 grid grid-cols-5 gap-x-1 gap-y-3">
            {rotors.map((value, index) => (
              <RotorDial
                key={index}
                label={`${index < 5 ? "L" : "R"}${(index % 5) + 1}`}
                value={value}
              />
            ))}
          </div>

          <div className="mt-4 border-t border-white/10 pt-3.5">
            <div className="flex items-baseline justify-between font-mono text-[10px] uppercase tracking-[0.2em] text-white/40">
              <span>Lift cell</span>
              <span className="text-[11px] tracking-[0.12em] text-[#ffcb96] tabular-nums">{cellPct}%</span>
            </div>
            <div className="mt-2 h-[3px] overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#67e8ff] to-[#ffb15e] transition-[width] duration-150 ease-linear"
                style={{ width: `${cellPct}%` }}
              />
            </div>
            <div className="mt-3 flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.18em] text-white/35">
              <span>{t.boost > 0.5 ? "Afterburner engaged" : "Afterburner ready"}</span>
              <span className="tabular-nums">{rpmAvg} rpm avg</span>
            </div>
          </div>
        </aside>

        {/* Keyboard hints, wide desktops */}
        <div className="reveal reveal-6 absolute bottom-7 left-1/2 hidden -translate-x-1/2 items-center gap-4 font-mono text-[9px] uppercase tracking-[0.18em] text-white/40 xl:flex">
          <Hint keys="A / D" label="Steer" />
          <Hint keys="W / S" label="Throttle" />
          <Hint keys="Shift" label="Boost" />
          <Hint keys="1–3" label="Camera" />
          <Hint keys="R" label="Reset" />
        </div>

        {/* Touch controls: shown on small screens and coarse pointers */}
        <div className="touch-controls pointer-events-auto absolute bottom-4 right-4 z-30 items-end gap-2.5">
          <button
            type="button"
            className="control-btn glass-soft flex h-12 w-12 items-center justify-center rounded-full text-white/80 transition-colors duration-150 active:bg-white/20 active:text-white"
            aria-label="Steer left"
            onPointerDown={beginSteer(-1)}
            onPointerUp={endSteer}
            onPointerCancel={endSteer}
            onLostPointerCapture={endSteer}
            onContextMenu={(event) => event.preventDefault()}
          >
            <SteerIcon direction="left" />
          </button>
          <button
            type="button"
            className="control-btn glass-soft flex h-12 w-12 items-center justify-center rounded-full text-white/80 transition-colors duration-150 active:bg-white/20 active:text-white"
            aria-label="Steer right"
            onPointerDown={beginSteer(1)}
            onPointerUp={endSteer}
            onPointerCancel={endSteer}
            onLostPointerCapture={endSteer}
            onContextMenu={(event) => event.preventDefault()}
          >
            <SteerIcon direction="right" />
          </button>
          <button
            type="button"
            className="control-btn flex h-12 items-center gap-2 rounded-full border border-[#ffb15e]/40 bg-[#ffb15e]/15 px-5 font-mono text-[10px] uppercase tracking-[0.2em] text-[#ffd3a1] backdrop-blur-md transition-colors duration-150 active:bg-[#ffb15e]/25 active:text-white"
            aria-label="Hold to boost"
            onPointerDown={beginBoost}
            onPointerUp={endBoost}
            onPointerCancel={endBoost}
            onLostPointerCapture={endBoost}
            onContextMenu={(event) => event.preventDefault()}
          >
            <BoltIcon />
            Boost
          </button>
        </div>
      </div>

      <LoadingOverlay show={!ready || error !== null} error={error} />
    </>
  );
}
