// End-to-end visual + interactive verification for AEROBOARD-3D Phase 3.
import puppeteer from "puppeteer";
import path from "node:path";
import fs from "node:fs";

const file = "file://" + path.resolve("dist/index.html");
const shots = path.resolve("shots");
fs.mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];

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

async function runDesktop() {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  page.on("pageerror", (e) => errors.push("desktop PAGEERROR: " + e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push("desktop console.error: " + m.text());
  });

  await page.goto(file, { waitUntil: "load", timeout: 60000 });
  await sleep(1600);
  await page.screenshot({ path: path.join(shots, "v2-01-landing.png") });

  const landing = await page.evaluate(() => {
    const A = window.__AEROBOARD__;
    return {
      hasEngage: document.body.innerText.includes("LAUNCH FLIGHT"),
      backend: A?.rigid?.kind ?? null,
      courseKind: A?.course?.kind ?? null,
      py: A?.rigid?.snapshot().py ?? 0,
      ring0: A?.course?.ring(0) ?? null,
    };
  });
  console.log("landing:", JSON.stringify(landing));

  // Launch flight
  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((b) => b.textContent.includes("LAUNCH FLIGHT"))?.click();
  });
  await sleep(1200);
  await page.screenshot({ path: path.join(shots, "v2-02-hover-chase.png") });

  const hover = await page.evaluate(() => {
    const A = window.__AEROBOARD__;
    return {
      py: +A.rigid.snapshot().py.toFixed(2),
      courseTime: +A.course.time.toFixed(2),
      ringsHud: /RINGS:\s*\d\/8/.test(document.body.innerText),
      law: A.rigid.law,
    };
  });
  console.log("hover:", JSON.stringify(hover));

  // Fly straight into Ring 01 with W + Boost!
  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "LOW")?.click();
  });
  await page.keyboard.down("KeyW");
  await page.keyboard.down("KeyB");
  let cleared = 0;
  for (let i = 0; i < 320; i++) {
    await sleep(100);
    const st = await page.evaluate(() => ({
      cleared: window.__AEROBOARD__.course.cleared,
      pz: +window.__AEROBOARD__.engine.state[2].toFixed(1),
      py: +window.__AEROBOARD__.engine.state[1].toFixed(1),
      spd: +window.__AEROBOARD__.engine.state[20].toFixed(1),
      active: window.__AEROBOARD__.course.active,
    }));
    if (st.cleared > cleared) {
      cleared = st.cleared;
      console.log("RING 01 PASSED LIVE:", JSON.stringify(st));
      break;
    }
  }
  await page.keyboard.up("KeyB");
  await page.keyboard.up("KeyW");

  // Restore HIGH quality for crisp screenshots
  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "HIGH")?.click();
  });
  await sleep(900);
  await page.screenshot({ path: path.join(shots, "v2-03-ring-cleared.png") });

  // Test orbit drag + wheel zoom + DECK camera + EMBER theme
  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "ORBIT")?.click();
  });
  await sleep(700);
  await page.mouse.move(700, 460);
  await page.mouse.down();
  await page.mouse.move(860, 390, { steps: 10 });
  await page.mouse.up();
  await page.mouse.wheel({ deltaY: -240 });
  await sleep(700);
  await page.screenshot({ path: path.join(shots, "v2-04-orbit-drag.png") });

  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "DECK")?.click();
    [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "EMBER")?.click();
  });
  await sleep(900);
  await page.screenshot({ path: path.join(shots, "v2-05-deck-ember.png") });

  // Toggle T (AMO -> RAW -> AMO) + Mute + Reset
  await page.keyboard.press("KeyT");
  await sleep(250);
  const lawRaw = await page.evaluate(() => window.__AEROBOARD__.rigid.law);
  await page.keyboard.press("KeyT");
  await sleep(250);
  const lawAmo = await page.evaluate(() => window.__AEROBOARD__.rigid.law);
  await page.keyboard.press("KeyM");
  await sleep(200);
  const mutedText = await page.evaluate(() => document.body.innerText.includes("MUTED"));
  await page.keyboard.press("KeyR");
  await sleep(300);
  const resetCleared = await page.evaluate(() => window.__AEROBOARD__.course.cleared);
  console.log("controls:", JSON.stringify({ clearedLive: cleared, lawRaw, lawAmo, mutedText, resetCleared }));
  await page.close();
  return cleared >= 1 && hover.py > 5 && lawRaw === "raw" && lawAmo === "amo" && mutedText && resetCleared === 0;
}

async function runMobile() {
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  page.on("pageerror", (e) => errors.push("mobile PAGEERROR: " + e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push("mobile console.error: " + m.text());
  });
  await page.goto(file, { waitUntil: "load", timeout: 60000 });
  await sleep(1400);
  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((b) => b.textContent.includes("LAUNCH FLIGHT"))?.click();
  });
  await sleep(900);
  await page.screenshot({ path: path.join(shots, "v2-06-mobile.png") });
  const mobileCheck = await page.evaluate(() => ({
    hasRings: /RINGS:\s*\d\/8/.test(document.body.innerText),
    hasTouchControls: !!document.querySelector('[aria-label="Steer left"]') && !!document.querySelector('[aria-label="Boost"]'),
    overflowX: document.documentElement.scrollWidth > window.innerWidth,
  }));
  console.log("mobile:", JSON.stringify(mobileCheck));
  await page.close();
  return mobileCheck.hasRings && mobileCheck.hasTouchControls && !mobileCheck.overflowX;
}

try {
  const okDesk = await runDesktop();
  const okMob = await runMobile();
  console.log("errors:", errors.length ? errors : "none");
  const allOk = okDesk && okMob && errors.length === 0;
  console.log(allOk ? "VERIFY FINAL: PASS" : "VERIFY FINAL: FAIL");
  process.exitCode = allOk ? 0 : 1;
} finally {
  await browser.close();
}
