import type { ThemeId } from "./physics";

export interface SceneTheme {
  id: ThemeId;
  label: string;
  bg: string;
  fog: string;
  skyZenith: string;
  skyMid: string;
  skyHorizon: string;
  gridA: string;
  gridB: string;
  wall: string;
  wallEdge: string;
  cityBody: string;
  cityWindow: string;
  boardBody: string;
  boardGlow: string;
  rotor: string;
  ring: string;
  ringActive: string;
  ringActiveGlow: string;
  trail: string;
  key: string;
  rim: string;
  accent: string;   // primary UI / scene accent
  accent2: string;  // secondary UI / scene accent
  warn: string;
  danger: string;
  ok: string;
}

export const THEMES: Record<ThemeId, SceneTheme> = {
  neon: {
    id: "neon",
    label: "NEON APEX",
    bg: "#040610",
    fog: "#0b081b",
    skyZenith: "#030512",
    skyMid: "#130b2e",
    skyHorizon: "#3c1138",
    gridA: "#00e8ff",
    gridB: "#ff2e97",
    wall: "#0e1730",
    wallEdge: "#00e8ff",
    cityBody: "#14203d",
    cityWindow: "#35eeff",
    boardBody: "#1e2c44",
    boardGlow: "#00f0ff",
    rotor: "#00f0ff",
    ring: "#ffae1a",
    ringActive: "#c8ff2e",
    ringActiveGlow: "#2eff9a",
    trail: "#ff2a9d",
    key: "#c8ebff",
    rim: "#ff2a9d",
    accent: "#00f0ff",
    accent2: "#ff2a9d",
    warn: "#ffae1a",
    danger: "#ff385c",
    ok: "#2eff9a",
  },
  ember: {
    id: "ember",
    label: "EMBER DUSK",
    bg: "#0c0408",
    fog: "#1c090f",
    skyZenith: "#08030d",
    skyMid: "#2a0c1b",
    skyHorizon: "#611d15",
    gridA: "#ff6d1f",
    gridB: "#18e0d5",
    wall: "#241019",
    wallEdge: "#ff7a2b",
    cityBody: "#301b26",
    cityWindow: "#ffc05c",
    boardBody: "#311e2a",
    boardGlow: "#ff6b2b",
    rotor: "#ff7b29",
    ring: "#ff3b6b",
    ringActive: "#ffd84d",
    ringActiveGlow: "#a3ff2e",
    trail: "#ff2457",
    key: "#ffdeb8",
    rim: "#ff2457",
    accent: "#ff7a2b",
    accent2: "#ff2e63",
    warn: "#ffd84d",
    danger: "#ff2e55",
    ok: "#a3ff2e",
  },
  viridian: {
    id: "viridian",
    label: "VIRIDIAN GRID",
    bg: "#030f0b",
    fog: "#061f18",
    skyZenith: "#020b0a",
    skyMid: "#09261f",
    skyHorizon: "#14443b",
    gridA: "#2eff9a",
    gridB: "#29b6ff",
    wall: "#0b211a",
    wallEdge: "#2eff9a",
    cityBody: "#112e26",
    cityWindow: "#7dffb0",
    boardBody: "#19332a",
    boardGlow: "#9dff1f",
    rotor: "#9dff1f",
    ring: "#ffd026",
    ringActive: "#ffd833",
    ringActiveGlow: "#00ffc4",
    trail: "#00ffc4",
    key: "#d8ffd6",
    rim: "#00ffc4",
    accent: "#9dff1f",
    accent2: "#00ffc4",
    warn: "#ffd026",
    danger: "#ff3b5c",
    ok: "#2eff9a",
  },
  solar: {
    id: "solar",
    label: "SOLAR HYPER",
    bg: "#050514",
    fog: "#0d0b26",
    skyZenith: "#040412",
    skyMid: "#151042",
    skyHorizon: "#471e4d",
    gridA: "#3b82ff",
    gridB: "#ffc82c",
    wall: "#131433",
    wallEdge: "#5ceeff",
    cityBody: "#1b1e45",
    cityWindow: "#7ec8ff",
    boardBody: "#22264d",
    boardGlow: "#5ceeff",
    rotor: "#5ceeff",
    ring: "#ff4f8b",
    ringActive: "#ffc82c",
    ringActiveGlow: "#7cff47",
    trail: "#a855ff",
    key: "#e0eaff",
    rim: "#a855ff",
    accent: "#5ceeff",
    accent2: "#a855ff",
    warn: "#ffc82c",
    danger: "#ff3d5a",
    ok: "#7cff47",
  },
};

export const THEME_LIST = [THEMES.neon, THEMES.ember, THEMES.viridian, THEMES.solar];
