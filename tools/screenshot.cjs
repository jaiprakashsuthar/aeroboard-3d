/* Visual verification harness for AEROBOARD Phase 01.
 * Usage: serve dist/ on 127.0.0.1:4173, then `node tools/screenshot.cjs`.
 * Outputs PNGs to shots/ and prints renderer / backend diagnostics.
 * Software GL is slow, so each context is closed before the next opens.
 */
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");

const BASE = process.env.AERO_URL || "http://127.0.0.1:4173/";
const OUT = path.join(__dirname, "..", "shots");
fs.mkdirSync(OUT, { recursive: true });

const LAUNCH_ARGS = [
  "--use-gl=angle",
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
  "--ignore-gpu-blocklist",
  "--disable-dev-shm-usage",
];

async function waitReady(page, timeout = 60000) {
  try {
    await page.waitForSelector('main[data-ready="true"]', { timeout });
    await page.waitForTimeout(1200);
    return true;
  } catch {
    return false;
  }
}

async function describe(page) {
  return page.evaluate(() => {
    const main = document.querySelector("main");
    const canvas = document.querySelector("canvas");
    let glVersion = null;
    try {
      const gl = canvas && canvas.getContext("webgl2");
      glVersion = gl ? gl.getParameter(gl.VERSION) : null;
    } catch (error) {
      glVersion = `error: ${String(error)}`;
    }
    const loader = document.querySelector('[aria-hidden="true"].opacity-0');
    return {
      ready: main?.dataset.ready ?? null,
      backend: main?.dataset.backend ?? null,
      webgl: glVersion,
      loaderHidden: Boolean(loader),
      compactText: (document.body.innerText || "").replace(/\s+/g, " ").slice(0, 260),
    };
  });
}

async function shot(page, name) {
  const file = path.join(OUT, name);
  await page.screenshot({ path: file, timeout: 120000 });
  console.log(`saved ${path.relative(process.cwd(), file)}`);
}

function wireLogs(page, label, errors) {
  page.on("console", (message) => {
    if (message.type() === "error") console.log(`[${label} console.error]`, message.text());
  });
  page.on("pageerror", (error) => {
    console.log(`[${label} pageerror]`, error.message);
    errors.push(`${label}: ${error.message}`);
  });
}

(async () => {
  const browser = await chromium.launch({ args: LAUNCH_ARGS });
  const errors = [];

  try {
    // ── Desktop, 1440×900 ────────────────────────────────────────────────
    const desktopContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
    const page = await desktopContext.newPage();
    wireLogs(page, "desktop", errors);
    await page.goto(BASE, { waitUntil: "load" });
    console.log("desktop ready:", await waitReady(page));
    await page.waitForTimeout(1600);
    console.log("desktop state:", await describe(page));
    await shot(page, "desktop-chase.png");

    for (const label of ["DECK", "WIDE"]) {
      const button = page.getByRole("button", { name: new RegExp(label, "i") });
      if ((await button.count()) > 0) {
        await button.first().click();
        await page.waitForTimeout(1700);
        await shot(page, `desktop-${label.toLowerCase()}.png`);
      }
    }

    const chase = page.getByRole("button", { name: /CHASE/i });
    if ((await chase.count()) > 0) {
      await chase.first().click();
      await page.waitForTimeout(1300);
    }

    // Steer right with afterburner held: exercises WASM input + boost + camera.
    await page.keyboard.down("d");
    await page.waitForTimeout(700);
    await page.keyboard.down("Shift");
    await page.waitForTimeout(2600);
    await shot(page, "desktop-boost.png");
    await page.keyboard.up("Shift");
    await page.keyboard.up("d");
    await page.waitForTimeout(600);

    const reset = page.getByRole("button", { name: /reset ride/i });
    if ((await reset.count()) > 0) {
      await reset.first().click();
      await page.waitForTimeout(700);
      console.log("after reset:", await describe(page));
    }
    await desktopContext.close();

    // ── Mobile, 390×844 ──────────────────────────────────────────────────
    const mobileContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const mobile = await mobileContext.newPage();
    wireLogs(mobile, "mobile", errors);
    await mobile.goto(BASE, { waitUntil: "load" });
    console.log("mobile ready:", await waitReady(mobile, 90000));
    await mobile.waitForTimeout(1600);
    console.log("mobile state:", await describe(mobile));
    await shot(mobile, "mobile.png");

    const right = mobile.getByRole("button", { name: "Steer right" });
    const boost = mobile.getByRole("button", { name: "Hold to boost" });
    if ((await right.count()) > 0 && (await boost.count()) > 0) {
      await right.dispatchEvent("pointerdown", { pointerId: 11, pointerType: "touch", isPrimary: true });
      await boost.dispatchEvent("pointerdown", { pointerId: 12, pointerType: "touch", isPrimary: false });
      await mobile.waitForTimeout(1800);
      await shot(mobile, "mobile-touch.png");
      await right.dispatchEvent("pointerup", { pointerId: 11, pointerType: "touch", isPrimary: true });
      await boost.dispatchEvent("pointerup", { pointerId: 12, pointerType: "touch", isPrimary: false });
    }
    await mobileContext.close();

    // ── Small desktop, 1280×800 ──────────────────────────────────────────
    const smallContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
    });
    const small = await smallContext.newPage();
    wireLogs(small, "small", errors);
    await small.goto(BASE, { waitUntil: "load" });
    console.log("small ready:", await waitReady(small));
    await small.waitForTimeout(1600);
    await shot(small, "desktop-1280.png");
    await smallContext.close();

    console.log("page errors:", errors.length ? errors : "none");
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error("capture failed:", error);
  process.exitCode = 1;
});
