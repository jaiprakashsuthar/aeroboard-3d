import { Panel } from "./ui";
import { cn } from "../utils/cn";
import { RING_COUNT } from "../sim/physics";

export interface TelemetryData {
  alt: number;
  spd: number;
  thrust: number;
  rotors: number[];
  yaw: number;
  pitch: number;
  roll: number;
  fps: number;
  score: number;
  lap: number;
  flags: number;
  time: number;
  kind: "wasm" | "ts" | "loading";
  /** Active control law label, e.g. "RAW MANUAL", "AMO AUTO-STAB", "HOVER · PHASE 1". */
  law: string;
  boostMix: number;
  energy: number;
  /** Phase 3 checkpoint course. */
  hasCourse: boolean;
  courseActive: number;
  courseCleared: number;
  courseTime: number;
  courseBestTime: number;
}

export const INITIAL_TELE: TelemetryData = {
  law: "AMO AUTO-STAB",
  alt: 8,
  spd: 0,
  thrust: 0.55,
  rotors: new Array(10).fill(0.65),
  yaw: 0,
  pitch: 0,
  roll: 0,
  fps: 60,
  score: 0,
  lap: 1,
  flags: 0,
  time: 0,
  kind: "loading",
  boostMix: 0,
  energy: 1,
  hasCourse: false,
  courseActive: 0,
  courseCleared: 0,
  courseTime: 0,
  courseBestTime: 0,
};

export function fmtCourseTime(t: number): string {
  const safe = Math.max(0, t);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  const d = Math.floor((safe * 10) % 10);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${d}`;
}

function Attitude({ pitch, roll }: { pitch: number; roll: number }) {
  const dy = Math.max(-24, Math.min(24, pitch * 48));
  return (
    <div className="relative h-[68px] w-[68px] shrink-0 overflow-hidden rounded-full border border-white/25 bg-black/70 shadow-[inset_0_0_16px_rgba(0,240,255,0.18)]">
      <div
        className="absolute inset-[-28px] transition-transform duration-75"
        style={{ transform: `translateY(${dy}px) rotate(${(-roll * 180) / Math.PI}deg)` }}
      >
        <div className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-sky-400/55 to-cyan-400/20" />
        <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-b from-fuchsia-600/30 to-indigo-950/60" />
        <div className="absolute inset-x-0 top-1/2 h-px bg-white/85" />
      </div>
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="h-px w-8 bg-[color:var(--acc)] shadow-[0_0_8px_var(--acc)]" />
        <div className="absolute h-1.5 w-1.5 rounded-full border border-[color:var(--ring-hi)]" />
      </div>
      <div className="absolute top-0.5 left-1/2 h-2 w-px -translate-x-1/2 bg-white/60" />
      <div className="absolute bottom-0.5 left-1/2 h-2 w-px -translate-x-1/2 bg-white/60" />
    </div>
  );
}

export default function Telemetry({ tele }: { tele: TelemetryData }) {
  const collision = tele.flags > 0;
  const clearedInLap = tele.hasCourse ? tele.courseCleared % RING_COUNT : tele.score % RING_COUNT;
  const active = tele.hasCourse ? tele.courseActive : -1;
  const spdKmh = Math.round(tele.spd * 3.6);
  const energyPct = Math.round(Math.max(0, Math.min(1, tele.energy)) * 100);

  return (
    <div className="space-y-2">
      {/* Unified Checkpoint Course + Flight Telemetry */}
      <Panel
        title="FLIGHT TELEMETRY"
        right={
          <span className="font-display text-[10px] tabular-nums text-slate-400">
            {Math.round(tele.fps)} <span className="text-slate-600">FPS</span>
          </span>
        }
      >
        {/* Primary Course Counter — RINGS: X/8 · TIME */}
        <div className="mb-3 border border-[color:var(--ring-hi)]/45 bg-[color:var(--ring-hi)]/[0.07] px-2.5 py-2">
          <div className="flex items-baseline justify-between">
            <span className="font-display text-[11px] font-bold tracking-[0.14em] text-[color:var(--ring-hi)] ring-glow tabular-nums">
              RINGS: {clearedInLap}/{RING_COUNT}
            </span>
            <span className="font-display text-[13px] font-bold tabular-nums text-[color:var(--warn)]">
              {fmtCourseTime(tele.hasCourse ? tele.courseTime : tele.time)}
            </span>
          </div>
          <div className="mt-1.5 flex items-center gap-1">
            {Array.from({ length: RING_COUNT }, (_, i) => {
              const done = i < clearedInLap;
              const isActive = i === active;
              return (
                <span
                  key={i}
                  className={cn(
                    "h-2 flex-1 rounded-[1px] border transition-all",
                    done
                      ? "border-[color:var(--ok)] bg-[color:var(--ok)] shadow-[0_0_6px_var(--ok)]"
                      : isActive
                        ? "border-[color:var(--ring-hi)] bg-[color:var(--ring-hi)]/50 shadow-[0_0_8px_var(--ring-hi)]"
                        : "border-white/20 bg-transparent"
                  )}
                />
              );
            })}
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[8.5px] font-bold tracking-[0.15em] text-slate-400">
            <span>
              {active >= 0 ? `TARGET · RING 0${active + 1}` : "ENDLESS GATES"}
            </span>
            <span className="tabular-nums text-slate-300">
              {tele.courseBestTime > 0
                ? `BEST ${fmtCourseTime(tele.courseBestTime)}`
                : `LAP ${String(tele.lap).padStart(2, "0")}`}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="grid flex-1 grid-cols-2 gap-2">
            <div>
              <div className="text-[9px] font-bold tracking-[0.2em] text-slate-500">ALT · M</div>
              <div className="acc-glow font-display text-[24px] leading-none font-bold tabular-nums text-[color:var(--acc)]">
                {tele.alt.toFixed(1)}
              </div>
            </div>
            <div>
              <div className="text-[9px] font-bold tracking-[0.2em] text-slate-500">SPD · KM/H</div>
              <div className="acc2-glow font-display text-[24px] leading-none font-bold tabular-nums text-[color:var(--acc2)]">
                {spdKmh}
              </div>
              <div className="mt-0.5 text-[9px] font-semibold tabular-nums text-slate-500">
                {tele.spd.toFixed(1)} m/s
              </div>
            </div>
          </div>
          <Attitude pitch={tele.pitch} roll={tele.roll} />
        </div>

        {/* Master thrust & boost lift cell */}
        <div className="mt-3 space-y-2">
          <div>
            <div className="mb-1 flex justify-between text-[8.5px] font-bold tracking-[0.2em] text-slate-500">
              <span>ROTOR LIFT</span>
              <span className="tabular-nums text-[color:var(--acc)]">{Math.round(tele.thrust * 100)}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-sm border border-white/10 bg-white/5">
              <div
                className="h-full transition-[width] duration-100"
                style={{
                  width: `${Math.min(100, tele.thrust * 100)}%`,
                  background: "linear-gradient(90deg, var(--acc), var(--acc2))",
                  boxShadow: "0 0 8px var(--acc)",
                }}
              />
            </div>
          </div>

          <div>
            <div className="mb-1 flex justify-between text-[8.5px] font-bold tracking-[0.2em] text-slate-500">
              <span>{tele.boostMix > 0.2 ? "AFTERBURNER ACTIVE" : "BOOST CELL"}</span>
              <span className="tabular-nums text-[color:var(--warn)]">{energyPct}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-sm border border-white/10 bg-white/5">
              <div
                className="h-full transition-[width] duration-100"
                style={{
                  width: `${energyPct}%`,
                  background: "linear-gradient(90deg, var(--warn), var(--ring-hi))",
                  boxShadow: "0 0 8px var(--warn)",
                }}
              />
            </div>
          </div>
        </div>

        <div className="mt-2.5 grid grid-cols-3 gap-1 text-center">
          {(
            [
              ["YAW", tele.yaw],
              ["PITCH", tele.pitch],
              ["ROLL", tele.roll],
            ] as const
          ).map(([label, v]) => (
            <div key={label} className="border border-white/8 bg-white/[0.03] py-1">
              <div className="text-[8px] font-bold tracking-[0.2em] text-slate-500">{label}</div>
              <div className="font-display text-[11px] tabular-nums text-slate-200">
                {((v * 180) / Math.PI).toFixed(0)}°
              </div>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="ROTOR ARRAY · 10×">
        <div className="flex h-[60px] items-end justify-between gap-[3px]">
          {tele.rotors.map((r, i) => (
            <div key={i} className="flex flex-1 flex-col items-center gap-1">
              <div className="relative h-[44px] w-full overflow-hidden rounded-[2px] border border-white/10 bg-white/[0.04]">
                <div
                  className="absolute bottom-0 left-0 right-0 transition-[height] duration-100"
                  style={{
                    height: `${Math.min(100, (r / 1.25) * 100)}%`,
                    background:
                      i < 5
                        ? "linear-gradient(180deg, var(--acc), color-mix(in srgb, var(--acc) 30%, transparent))"
                        : "linear-gradient(180deg, var(--acc2), color-mix(in srgb, var(--acc2) 30%, transparent))",
                    boxShadow: i < 5 ? "0 0 8px var(--acc)" : "0 0 8px var(--acc2)",
                  }}
                />
              </div>
              <span className="text-[8px] font-bold tabular-nums text-slate-500">{i + 1}</span>
            </div>
          ))}
        </div>
        <div className="mt-1 flex justify-between text-[8px] font-bold tracking-[0.18em]">
          <span className="text-[color:var(--acc)]">PORT · 1–5</span>
          <span className="text-[color:var(--acc2)]">STBD · 6–10</span>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-1.5">
          <div
            className={cn(
              "border px-2 py-1 text-[8.5px] font-bold tracking-[0.12em]",
              tele.kind === "wasm"
                ? "border-[color:var(--ok)]/50 bg-[color:var(--ok)]/10 text-[color:var(--ok)]"
                : "border-[color:var(--warn)]/50 bg-[color:var(--warn)]/10 text-[color:var(--warn)]"
            )}
          >
            {tele.kind === "wasm" ? "◈ BLOOD WASM32" : tele.kind === "ts" ? "◈ TS FALLBACK" : "◈ BOOT…"}
          </div>
          <div
            className={cn(
              "border px-2 py-1 text-[8.5px] font-bold tracking-[0.12em]",
              collision
                ? "border-[color:var(--danger)] bg-[color:var(--danger)]/20 text-[color:var(--danger)]"
                : "border-white/10 bg-white/[0.03] text-slate-400"
            )}
            style={collision ? { animation: "blinkDanger .3s linear infinite" } : undefined}
          >
            {collision ? "⚠ HULL IMPACT" : "◇ HULL NOMINAL"}
          </div>
        </div>
      </Panel>
    </div>
  );
}
