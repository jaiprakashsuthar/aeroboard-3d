import { useEffect, useRef, useState } from "react";
import { createCore } from "./core/bloodCore";
import { INITIAL_TELEMETRY, type BackendKind, type Telemetry } from "./core/types";
import { AeroEngine } from "./scene/AeroEngine";
import type { CameraMode } from "./scene/cameraRig";
import { Hud } from "./ui/Hud";

type BackendState = BackendKind | "loading";

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<AeroEngine | null>(null);
  const [telemetry, setTelemetry] = useState<Telemetry>(INITIAL_TELEMETRY);
  const [backend, setBackend] = useState<BackendState>("loading");
  const [ready, setReady] = useState(false);
  const [cameraMode, setCameraMode] = useState<CameraMode>("chase");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let engine: AeroEngine | null = null;

    const boot = async () => {
      try {
        const { core, warning } = await createCore();
        if (warning) console.info("[aeroboard] Using JS bridge fallback:", warning);

        // The gate banners bake these faces into canvas textures.
        await Promise.all([
          document.fonts.ready,
          document.fonts.load('700 142px "Space Grotesk Variable"'),
          document.fonts.load('500 27px "JetBrains Mono Variable"'),
        ]);

        if (cancelled) {
          core.dispose();
          return;
        }
        const canvas = canvasRef.current;
        if (!canvas) {
          core.dispose();
          return;
        }

        engine = new AeroEngine(canvas, core, {
          onTelemetry: (snapshot) => setTelemetry(snapshot),
          onCameraMode: (mode) => setCameraMode(mode),
          onReady: () => setReady(true),
          onError: (message) => setError(message),
        });
        engineRef.current = engine;
        setBackend(core.backend);
        engine.start();
      } catch (bootError) {
        if (!cancelled) {
          setError(bootError instanceof Error ? bootError.message : String(bootError));
        }
      }
    };

    void boot();

    return () => {
      cancelled = true;
      engine?.dispose();
      if (engineRef.current === engine) engineRef.current = null;
    };
  }, []);

  const handleCameraMode = (mode: CameraMode) => {
    setCameraMode(mode);
    engineRef.current?.setCameraMode(mode);
  };
  const handleReset = () => engineRef.current?.resetRide();
  const handleTouchSteer = (value: number) => engineRef.current?.setTouchSteer(value);
  const handleTouchBoost = (active: boolean) => engineRef.current?.setTouchBoost(active);

  return (
    <main
      data-ready={ready}
      data-backend={backend}
      className="relative h-dvh w-full select-none overflow-hidden bg-[#04050b] text-[#f3f0e9]"
    >
      <canvas
        ref={canvasRef}
        className="absolute inset-0 h-full w-full"
        role="img"
        aria-label="A ten-rotor hoverboard flying through a neon canyon grid at sunset"
      />

      {/* Cinematic grade: top/bottom scrims, vignette and a light film grain. */}
      <div
        className="pointer-events-none absolute inset-0 z-10"
        style={{
          background:
            "linear-gradient(to bottom, rgba(2,3,9,0.72) 0%, rgba(2,3,9,0) 22%, rgba(2,3,9,0) 56%, rgba(2,3,9,0.84) 100%)",
        }}
      />
      <div
        className="pointer-events-none absolute inset-0 z-10"
        style={{ background: "radial-gradient(120% 95% at 50% 46%, transparent 48%, rgba(2,3,8,0.58) 100%)" }}
      />
      <div className="grain pointer-events-none absolute inset-0 z-10" aria-hidden="true" />

      <Hud
        telemetry={telemetry}
        backend={backend}
        ready={ready}
        error={error}
        cameraMode={cameraMode}
        onCameraMode={handleCameraMode}
        onReset={handleReset}
        onTouchSteer={handleTouchSteer}
        onTouchBoost={handleTouchBoost}
      />
    </main>
  );
}
