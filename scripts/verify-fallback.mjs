// Graceful degradation check: with WebAssembly disabled before load,
// the engine must fall back to the mirrored TypeScript core and still fly.
import puppeteer from "puppeteer";
import path from "node:path";

const file = "file://" + path.resolve("dist/index.html");
const browser = await puppeteer.launch({
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"],
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800 });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.evaluateOnNewDocument(() => {
  // eslint-disable-next-line no-undef
  Object.defineProperty(window, "WebAssembly", { value: undefined, configurable: true });
});
await page.goto(file, { waitUntil: "load" });
await new Promise((r) => setTimeout(r, 2200));
await page.evaluate(() => {
  [...document.querySelectorAll("button")].find((b) => b.textContent.includes("ENGAGE"))?.click();
});
await new Promise((r) => setTimeout(r, 800));
const kind = await page.evaluate(() => window.__AEROBOARD__.engine.kind);
// LOW quality so software GL keeps sim-time ≈ real-time; poll engine state.
await page.evaluate(() => {
  [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "LOW")?.click();
});
await new Promise((r) => setTimeout(r, 400));
await page.keyboard.down("KeyW");
let pz = 0;
for (let i = 0; i < 40; i++) {
  await new Promise((r) => setTimeout(r, 500));
  pz = await page.evaluate(() => window.__AEROBOARD__.engine.state[2]);
  if (pz < -12) break;
}
await page.keyboard.up("KeyW");
const badge = await page.evaluate(() => document.body.innerText.includes("TS FALLBACK"));
console.log("engine kind:", kind, kind === "ts" ? "OK" : "FAIL");
console.log("flew under fallback: pz =", pz.toFixed(1), pz < -5 ? "OK" : "FAIL");
console.log("TS FALLBACK badge:", badge ? "OK" : "FAIL");
console.log("page errors:", errors.length, errors.slice(0, 3));
await page.screenshot({ path: "shots/15-fallback.png" });
await browser.close();
process.exit(kind === "ts" && pz < -5 && errors.length === 0 ? 0 : 1);