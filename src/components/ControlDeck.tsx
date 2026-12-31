import { Panel, Slider, Toggle, Segmented, ActionBtn } from "./ui";
import type { FlightParams, CameraMode, Quality, ThemeId } from "../sim/physics";
import type { ControlLaw } from "../sim/rigid";
import { LIFT_MAX_N, MAX_ATTITUDE_RAD, AMO_MAX_LEAN_RAD } from "../sim/rigid";

type FlightModel = "rigid" | "hover";

const deg = (rad: number) => Math.round((rad * 180) / Math.PI);

export default function ControlDeck({
  params,
  onParam,
  model,
  onModel,
  law,
  onLaw,
  onToggleLaw,
  boosting,
  onToggleBoost,
  onResetFlight,
  onRandomize,
  onExport,
  onDefaults,
}: {
  params: FlightParams;
  onParam: <K extends keyof FlightParams>(key: K, value: FlightParams[K]) => void;
  model: FlightModel;
  onModel: (m: FlightModel) => void;
  law: ControlLaw;
  onLaw: (l: ControlLaw) => void;
  onToggleLaw: () => void;
  boosting: boolean;
  onToggleBoost: () => void;
  onResetFlight: () => void;
  onRandomize: () => void;
  onExport: () => void;
  onDefaults: () => void;
}) {
  const rigid = model === "rigid";
  return (
    <div className="space-y-2">
      <Panel title="FLIGHT MODEL & LAW">
        <div className="space-y-2.5">
          <Segmented<FlightModel>
            label="PHYSICS CORE"
            value={model}
            options={[
              { value: "rigid", label: "BLOOD RIGID" },
              { value: "hover", label: "HOVER CORE" },
            ]}
            onChange={onModel}
          />
          {rigid ? (
            <>
              <Segmented<ControlLaw>
                label="CONTROL LAW  (T)"
                value={law}
                options={[
                  { value: "raw", label: "RAW MANUAL" },
                  { value: "amo", label: "AMO AUTO-STAB" },
                ]}
                onChange={onLaw}
              />
              <div className="grid grid-cols-2 gap-1.5">
                <ActionBtn
                  tone="acc"
                  onClick={onToggleLaw}
                  title="Toggle RAW manual / AMO auto-stabilizer (T)"
                >
                  ⇄ LAW · T
                </ActionBtn>
                <ActionBtn
                  tone={boosting ? "acc2" : "ghost"}
                  onClick={onToggleBoost}
                  title="Engage afterburner boost (B)"
                >
                  ⚡ {boosting ? "BOOST ON" : "BOOST · B"}
                </ActionBtn>
              </div>
              <Toggle
                label="AMO HOVER HOLD"
                value={params.hoverHold}
                onChange={(v) => onParam("hoverHold", v)}
              />
              <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 border-t border-white/8 pt-1.5 text-[9.5px] tracking-[0.12em] text-slate-400">
                <span>MASS / LIFT</span>
                <span className="text-right tabular-nums text-slate-200">1.0 kg · {LIFT_MAX_N} N</span>
                <span>ATTITUDE / LEAN</span>
                <span className="text-right tabular-nums text-slate-200">±{deg(MAX_ATTITUDE_RAD)}° / ±{deg(AMO_MAX_LEAN_RAD)}°</span>
              </div>
            </>
          ) : (
            <div className="space-y-2">
              <Slider label="HOVER ALTITUDE" value={params.hoverHeight} min={2} max={28} step={0.5} unit="m"
                format={(v) => v.toFixed(1)} onChange={(v) => onParam("hoverHeight", v)} />
              <Slider label="MAX AIRSPEED" value={params.maxSpeed} min={10} max={60} step={1} unit="m/s"
                onChange={(v) => onParam("maxSpeed", v)} />
              <Slider label="RESPONSE" value={params.response} min={1} max={10} step={0.1}
                format={(v) => v.toFixed(1)} onChange={(v) => onParam("response", v)} />
            </div>
          )}
        </div>
      </Panel>

      <Panel title="FLIGHT DYNAMICS">
        <div className="space-y-2.5">
          <Slider label="TIME SCALE" value={params.timeScale} min={0.1} max={2} step={0.05} unit="×"
            format={(v) => v.toFixed(2)} onChange={(v) => onParam("timeScale", v)} />
          {rigid && (
            <>
              <Slider label="HOVER TARGET ALT" value={params.hoverHeight} min={3} max={24} step={0.5} unit="m"
                format={(v) => v.toFixed(1)} onChange={(v) => onParam("hoverHeight", v)} />
              <Slider label="RING PASS RADIUS" value={params.ringRadius} min={4} max={11} step={0.25} unit="m"
                format={(v) => v.toFixed(2)} onChange={(v) => onParam("ringRadius", v)} />
            </>
          )}
        </div>
      </Panel>

      <Panel title="CAMERA RIG (1–5)">
        <div className="space-y-2.5">
          <div className="grid grid-cols-5 gap-1">
            {(
              [
                ["chase", "CHASE"],
                ["orbit", "ORBIT"],
                ["deck", "DECK"],
                ["cinematic", "CINE"],
                ["top", "TOP"],
              ] as [CameraMode, string][]
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => onParam("cameraMode", m)}
                className={`seg-btn ${params.cameraMode === m ? "seg-btn-active" : ""}`}
              >
                {label}
              </button>
            ))}
          </div>
          <Slider label="CAM DISTANCE" value={params.camDist} min={5} max={48} step={0.5} unit="m"
            format={(v) => v.toFixed(1)} onChange={(v) => onParam("camDist", v)} />
          <Slider label="FIELD OF VIEW" value={params.fov} min={40} max={95} step={1} unit="°"
            onChange={(v) => onParam("fov", v)} />
        </div>
      </Panel>

      <Panel title="RENDER & PALETTE">
        <div className="space-y-2.5">
          <div className="grid grid-cols-4 gap-1">
            {(
              [
                ["neon", "NEON"],
                ["ember", "EMBER"],
                ["viridian", "VIRID"],
                ["solar", "SOLAR"],
              ] as [ThemeId, string][]
            ).map(([t, label]) => (
              <button
                key={t}
                type="button"
                onClick={() => onParam("theme", t)}
                className={`seg-btn ${params.theme === t ? "seg-btn-active" : ""}`}
              >
                {label}
              </button>
            ))}
          </div>
          <Segmented<Quality>
            label="QUALITY"
            value={params.quality}
            options={[
              { value: "low", label: "LOW" },
              { value: "medium", label: "MED" },
              { value: "high", label: "HIGH" },
            ]}
            onChange={(v) => onParam("quality", v)}
          />
          <Slider label="BLOOM INTENSITY" value={params.bloom} min={0} max={1.8} step={0.05}
            format={(v) => v.toFixed(2)} onChange={(v) => onParam("bloom", v)} />
          <Slider label="FOG DENSITY" value={params.fog} min={0.0005} max={0.01} step={0.0002}
            format={(v) => (v * 1000).toFixed(1)} onChange={(v) => onParam("fog", v)} />
          <Slider label="ROTOR GLOW" value={params.rotorGlow} min={0.5} max={4} step={0.1}
            format={(v) => v.toFixed(1)} onChange={(v) => onParam("rotorGlow", v)} />
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1">
            <Toggle label="GRID" value={params.grid} onChange={(v) => onParam("grid", v)} />
            <Toggle label="WIREFRAME" value={params.wireframe} onChange={(v) => onParam("wireframe", v)} />
            <Toggle label="PARTICLES" value={params.particles} onChange={(v) => onParam("particles", v)} />
            <Toggle label="ION TRAIL" value={params.trail} onChange={(v) => onParam("trail", v)} />
            <Toggle label="PILLARS" value={params.lightPillars} onChange={(v) => onParam("lightPillars", v)} />
          </div>
        </div>
      </Panel>

      <Panel title="ACTIONS">
        <div className="grid grid-cols-2 gap-1.5">
          <ActionBtn tone="danger" onClick={onResetFlight} title="Reset flight & course timer (R)">
            ⟲ RESET · R
          </ActionBtn>
          <ActionBtn tone="acc2" onClick={onRandomize} title="Randomize look & camera">
            ⚄ RANDOMIZE
          </ActionBtn>
          <ActionBtn tone="acc" onClick={onExport} title="Export frame as PNG (P)">
            ⬇ EXPORT PNG
          </ActionBtn>
          <ActionBtn tone="ghost" onClick={onDefaults} title="Restore default parameters">
            ◇ DEFAULTS
          </ActionBtn>
        </div>
      </Panel>
    </div>
  );
}
