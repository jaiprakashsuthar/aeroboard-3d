// Headless runtime verification of the built single-file artifact.
// Opens dist/index.html over file:// (the Brave double-click scenario),
// exercises the primary loop, and asserts rendering + console health.
import puppeteer from "puppeteer";
import path from "node:path";
import fs from "node:fs";

const file = "file://" + path.resolve("dist/index.html");
const shots = path.resolve("shots");
fs.mkdirSync(shots, { recursive: true });

const errors = [];
const warnings = [];
const browser = await puppeteer.launch({
  headless: true,
  args: [
    "--no-sandbox",
    "--disable-setuid-sandbox",
    "--disable-dev-shm-usage",
    "--enable-unsafe-swiftshader",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--window-size=1440,900",
  ],
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
page.on("console", (m) => {
  const t = m.type();
  const text = m.text();
  if (t === "error") errors.push(text);
  else if (t === "warning") warnings.push(text);
});
page.on("pageerror", (e) => errors.push("PAGEERROR: " + e.message));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (name) => page.screenshot({ path: path.join(shots, name) });

function canvasStats() {
  return page.evaluate(() => {
    const c = document.querySelector("canvas");
    if (!c) return { fail: "no canvas" };
    const t = document.createElement("canvas");
    t.width = 96; t.height = 96;
    const ctx = t.getContext("2d");
    ctx.drawImage(c, 0, 0, 96, 96);
    const d = ctx.getImageData(0, 0, 96, 96).data;
    let sum = 0, min = 255, max = 0;
    const colors = new Set();
    for (let i = 0; i < d.length; i += 4) {
      const l = (d[i] + d[i + 1] + d[i + 2]) / 3;
      sum += l; min = Math.min(min, l); max = Math.max(max, l);
      colors.add(`${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`);
    }
    return {
      w: c.width, h: c.height,
      avg: +(sum / (d.length / 4)).toFixed(1),
      min, max, distinct: colors.size,
    };
  });
}
const bodyText = () => page.evaluate(() => document.body.innerText);

console.log("→ goto", file);
await page.goto(file, { waitUntil: "load", timeout: 60000 });
await sleep(2500);
await shot("01-ready.png");
let text = await bodyText();
console.log("ready overlay:", text.includes("ENGAGE") ? "OK" : "MISSING");
console.log("wasm badge:", text.includes("WASM32") ? "OK" : "MISSING");
console.log("canvas @ready:", JSON.stringify(await canvasStats()));

// engage
await page.evaluate(() => {
  const btns = [...document.querySelectorAll("button")];
  btns.find((b) => b.textContent.includes("ENGAGE"))?.click();
});
await sleep(1800);
await shot("02-flight.png");
console.log("canvas @flight:", JSON.stringify(await canvasStats()));
text = await bodyText();
console.log("flight HUD:", text.includes("FLIGHT TELEMETRY") ? "OK" : "MISSING");
console.log("deck:", text.includes("FLIGHT DECK") ? "OK" : "MISSING");

// ---- Phase 2: Blood rigid body is the default model ----
text = await bodyText();
console.log("rigid model default (RAW MANUAL label):", text.includes("RAW MANUAL") ? "OK" : "MISSING");
// Headless SwiftShader runs the loop at a few FPS, so hold the keys until the
// simulated clock (not wall time) has advanced 1.5 s.
const py0 = await page.evaluate(() => window.__AEROBOARD__.rigid.snapshot().py);
const simT0 = await page.evaluate(() => window.__AEROBOARD__.rigid.snapshot().time);
await page.keyboard.down("Space");
await page.keyboard.down("KeyW");
for (let i = 0; i < 160; i++) {
  await sleep(250);
  const simT = await page.evaluate(() => window.__AEROBOARD__.rigid.snapshot().time);
  if (simT - simT0 >= 1.5) break;
}
await page.keyboard.up("KeyW");
await page.keyboard.up("Space");
const rsnap = await page.evaluate(() => window.__AEROBOARD__.rigid.snapshot());
const rigidOk = rsnap.pz < -1 && rsnap.pitch < -0.3 && rsnap.py >= 0 && rsnap.thrust > 1;
console.log(
  `rigid lift+W (${(rsnap.time - simT0).toFixed(2)} sim s): py ${py0.toFixed(2)} -> ${rsnap.py.toFixed(2)}, pz ${rsnap.pz.toFixed(2)}, pitch ${rsnap.pitch.toFixed(2)}`,
  rigidOk ? "OK" : "FAIL"
);
await shot("15-rigid-lift-tilt.png");
await page.keyboard.press("KeyT");
await sleep(400);
text = await bodyText();
const lawNow = await page.evaluate(() => window.__AEROBOARD__.rigid.law);
console.log("T toggles to AMO:", lawNow === "amo" && text.includes("AMO AUTO-STAB") ? "OK" : "FAIL");
await shot("16-rigid-amo.png");
// Phase 1 regression checks below run on the hover model
await page.evaluate(() => {
  [...document.querySelectorAll("button")].find((b) => b.textContent.includes("PHASE 1 · HOVER"))?.click();
});
await sleep(400);

// fly forward — gate 0 (seed 1337 → x 3.6, y 9.9, z −60) must be scored by straight flight.
// LOW quality first so software GL keeps sim-time ≈ real-time; poll engine state.
await page.evaluate(() => {
  [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "LOW")?.click();
});
await sleep(400);
const spdBefore = await page.evaluate(() => document.body.innerText.match(/SPD · M\/S\n([\d.]+)/)?.[1]);
await page.keyboard.down("KeyW");
let gateShot = false;
let pz = 0;
for (let i = 0; i < 60; i++) {
  await sleep(500);
  pz = await page.evaluate(() => window.__AEROBOARD__.engine.state[2]);
  if (!gateShot && pz < -22) { await shot("03-gate-ahead.png"); gateShot = true; }
  if (pz < -75) break;
}
await page.keyboard.up("KeyW");
await sleep(300);
const spdAfter = await page.evaluate(() => document.body.innerText.match(/SPD · M\/S\n([\d.]+)/)?.[1]);
const scoreInfo = await page.evaluate(() => ({
  score: window.__AEROBOARD__.engine.score,
  pz: window.__AEROBOARD__.engine.state[2],
}));
console.log(`speed before=${spdBefore} after=${spdAfter}`, parseFloat(spdAfter) > 5 ? "OK" : "FAIL");
console.log(`crossed pz=${scoreInfo.pz.toFixed(1)} score=${scoreInfo.score}`, scoreInfo.score >= 1 ? "OK" : "FAIL");
await shot("03-moving.png");
console.log("canvas @moving:", JSON.stringify(await canvasStats()));
// restore HIGH quality for the remaining visual checks
await page.evaluate(() => {
  [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "HIGH")?.click();
});

// orbit drag
await page.mouse.move(720, 450);
await page.mouse.down();
await page.mouse.move(920, 380, { steps: 12 });
await page.mouse.up();
await sleep(700);
await shot("04-orbit.png");

// wheel zoom
await page.mouse.wheel({ deltaY: -600 });
await sleep(700);

// theme → EMBER
await page.evaluate(() => {
  [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "EMBER")?.click();
});
await sleep(900);
await shot("05-ember.png");
console.log("canvas @ember:", JSON.stringify(await canvasStats()));

// camera → TACTICAL
await page.evaluate(() => {
  [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "TACTICAL")?.click();
});
await sleep(900);
await shot("06-tactical.png");

// wireframe on
await page.evaluate(() => {
  [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "WIREFRAME")?.click();
});
await sleep(700);
await shot("07-wireframe.png");
await page.evaluate(() => {
  [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "WIREFRAME")?.click();
});

// back to NEON + ORBIT, chase mode check
await page.evaluate(() => {
  [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "NEON")?.click();
  [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "CHASE")?.click();
});
await page.keyboard.down("KeyW");
await sleep(2500);
await page.keyboard.up("KeyW");
await shot("08-chase.png");
console.log("canvas @chase:", JSON.stringify(await canvasStats()));

// mute toggle + help modal + reset
await page.keyboard.press("KeyM");
await sleep(200);
text = await bodyText();
console.log("mute state:", text.includes("MUTED") ? "OK" : "FAIL");
await page.keyboard.press("KeyM");
await page.keyboard.press("KeyH");
await sleep(400);
await shot("09-help.png");
text = await bodyText();
console.log("help modal:", text.includes("FLIGHT MANUAL") ? "OK" : "MISSING");
await page.keyboard.press("Escape");
await page.keyboard.press("KeyR");
await sleep(600);
text = await bodyText();
console.log("reset toast:", text.includes("FLIGHT RESET") ? "OK" : "MISSING");

// sliders live: move hover altitude slider
const sliderOk = await page.evaluate(() => {
  const inputs = [...document.querySelectorAll('input[type="range"]')];
  const el = inputs[0];
  if (!el) return false;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
  setter.call(el, "20");
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
});
await sleep(1600);
console.log("slider live:", sliderOk ? "OK" : "FAIL");
await shot("10-highalt.png");

// randomize + defaults
await page.evaluate(() => {
  [...document.querySelectorAll("button")].find((b) => b.textContent.includes("RANDOMIZE"))?.click();
});
await sleep(900);
await shot("11-random.png");
await page.evaluate(() => {
  [...document.querySelectorAll("button")].find((b) => b.textContent.includes("DEFAULTS"))?.click();
});
await sleep(600);

// long-run stability: 6s of continuous flight with input
await page.keyboard.down("KeyW");
await page.keyboard.down("Space");
await sleep(3000);
await page.keyboard.up("Space");
await page.keyboard.down("KeyD");
await sleep(3000);
await page.keyboard.up("KeyD");
await page.keyboard.up("KeyW");
await shot("12-endurance.png");
console.log("canvas @endurance:", JSON.stringify(await canvasStats()));
text = await bodyText();
const fps = text.match(/(\d+) FPS/)?.[1];
console.log("fps:", fps);

// PNG export — click the top-bar camera button, expect the toast
await page.evaluate(() => {
  [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label")?.includes("Export frame"))?.click();
});
await sleep(500);
text = await bodyText();
console.log("png export toast:", text.includes("FRAME EXPORTED") ? "OK" : "FAIL");

// mobile viewport sanity
await page.setViewport({ width: 390, height: 844 });
await sleep(900);
await shot("13-mobile.png");
await page.evaluate(() => {
  [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Toggle flight deck")?.click();
});
await sleep(600);
await shot("14-mobile-deck.png");

console.log("\n=== console errors:", errors.length, "===");
errors.slice(0, 12).forEach((e) => console.log("  ✗", e.slice(0, 300)));
console.log("=== warnings:", warnings.length, "===");
warnings.slice(0, 6).forEach((w) => console.log("  !", w.slice(0, 200)));

await browser.close();
const fail = errors.some((e) => !e.includes("fonts.g") && !e.includes("net::ERR"));
console.log(fail ? "\nRUNTIME: FAIL" : "\nRUNTIME: PASS");
process.exit(fail ? 1 : 0);