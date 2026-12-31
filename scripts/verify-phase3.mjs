// Focused Phase 3 runtime check: course attached, ring pass, HUD counter.
// The Blood suite (25 tests) already verifies the physics; this checks the
// JS wiring: course attached, engine stepping it, ring-pass detection, HUD.
import puppeteer from "puppeteer";
import path from "node:path";
import fs from "node:fs";

const file = "file://" + path.resolve("dist/index.html");
const shots = path.resolve("shots");
fs.mkdirSync(shots, { recursive: true });
const errors = [];
const browser = await puppeteer.launch({
  headless: true,
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage",
    "--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader", "--window-size=1440,900"],
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
page.on("pageerror", (e) => errors.push("PAGEERROR: " + e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (n) => page.screenshot({ path: path.join(shots, n) });
const bodyText = () => page.evaluate(() => document.body.innerText);

console.log("→ goto", file);
await page.goto(file, { waitUntil: "load", timeout: 60000 });
await sleep(2000);
await shot("p3-01-ready.png");
let text = await bodyText();
console.log("ready overlay:", text.includes("ENGAGE") ? "OK" : "MISSING");
console.log("phase3 label:", text.includes("PHASE 3") ? "OK" : "MISSING");

// engage
await page.evaluate(() => { [...document.querySelectorAll("button")].find((b) => b.textContent.includes("ENGAGE"))?.click(); });
await sleep(1200);
await shot("p3-02-flight.png");
text = await bodyText();
console.log("checkpoint panel:", text.includes("CHECKPOINT COURSE") ? "OK" : "MISSING");
console.log("RINGS counter:", /RINGS:?\s*\d+\/8/.test(text) ? "OK" : "MISSING");

// course attached?
const courseInfo = await page.evaluate(() => {
  const c = window.__AEROBOARD__?.course;
  return c ? { kind: c.kind, active: c.active, cleared: c.cleared, radius: c.radius,
    ring0: c.ring(0), ring7: c.ring(7) } : null;
});
console.log("course attached:", courseInfo ? "OK" : "FAIL", JSON.stringify(courseInfo));

// engine is stepping the course every frame? (course time advances)
const t0 = await page.evaluate(() => window.__AEROBOARD__.course.time);
await sleep(700);
const t1 = await page.evaluate(() => window.__AEROBOARD__.course.time);
console.log(`engine steps course: time ${t0.toFixed(2)} -> ${t1.toFixed(2)}`, t1 > t0 ? "OK" : "FAIL");

// ring-pass detection through the JS wrapper: place the board at ring 0 and step.
const pass = await page.evaluate(() => {
  const c = window.__AEROBOARD__.course;
  const r = c.ring(0);
  const before = c.cleared;
  // a miss first (far away)
  const miss = c.step(1 / 60, 500, 500, 500);
  // then a hit at ring 0
  const hit = c.step(1 / 60, r.x, r.y, r.z);
  return { before, miss, hit, after: c.cleared, active: c.active };
});
console.log("ring-pass detection:", JSON.stringify(pass),
  pass.miss === false && pass.hit === true && pass.after === pass.before + 1 ? "OK" : "FAIL");

// HUD reflects the cleared count (engine getter reads the same course object)
await sleep(400);
text = await bodyText();
const hudOk = new RegExp(`RINGS:?\\s*${pass.after % 8}/8`).test(text);
console.log("HUD shows cleared:", hudOk ? "OK" : "MISSING");
await shot("p3-03-ring-cleared.png");

// realistic flight: Space (lift) + W (tilt) moves the rigid body
const p0 = await page.evaluate(() => ({ py: window.__AEROBOARD__.rigid.snapshot().py, pz: window.__AEROBOARD__.rigid.snapshot().pz }));
await page.keyboard.down("Space");
await page.keyboard.down("KeyW");
await sleep(2500);
await page.keyboard.up("KeyW");
await page.keyboard.up("Space");
const p1 = await page.evaluate(() => ({ py: window.__AEROBOARD__.rigid.snapshot().py, pz: window.__AEROBOARD__.rigid.snapshot().pz, pitch: window.__AEROBOARD__.rigid.snapshot().pitch }));
console.log(`rigid flight: py ${p0.py.toFixed(2)}->${p1.py.toFixed(2)}, pz ${p0.pz.toFixed(2)}->${p1.pz.toFixed(2)}, pitch ${p1.pitch.toFixed(2)}`,
  p1.pz < -0.5 && p1.py > p0.py ? "OK" : "FAIL");
await shot("p3-04-flight.png");

// active-ring highlight present in scene?
const hiCount = await page.evaluate(() => {
  const s = window.__AEROBOARD__.scene;
  let n = 0;
  s.scene.traverse((o) => { if (o.isGroup && o.children.some((c) => c.isSprite)) n++; });
  return n;
});
console.log("ring groups with glow sprites:", hiCount);

console.log("page errors:", errors.length ? errors.slice(0, 5) : "none");
await browser.close();
const ok = pass.hit && pass.after === pass.before + 1 && hudOk && p1.pz < -0.5 && errors.length === 0;
console.log(ok ? "PHASE3 RUNTIME: PASS" : "PHASE3 RUNTIME: FAIL");
process.exit(ok ? 0 : 1);
