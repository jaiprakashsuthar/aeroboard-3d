// Focused check: are the ring gates actually visible on screen at spawn?
import puppeteer from "puppeteer";
import path from "node:path";

const file = "file://" + path.resolve("dist/index.html");
const browser = await puppeteer.launch({
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"],
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
await page.goto(file, { waitUntil: "load" });
await new Promise((r) => setTimeout(r, 2200));
await page.evaluate(() => {
  [...document.querySelectorAll("button")].find((b) => b.textContent.includes("ENGAGE"))?.click();
});
await new Promise((r) => setTimeout(r, 1200));

const info = await page.evaluate(() => {
  const { scene, engine } = window.__AEROBOARD__;
  const cam = scene.camera;
  return {
    pz: engine.state[2],
    camPos: cam.position.toArray().map((n) => +n.toFixed(1)),
    rings: engine.rings.slice(0, 3).map((r) => ({
      x: +r.x.toFixed(1), y: +r.y.toFixed(1), z: +r.z.toFixed(1),
    })),
    groups: scene.ringGroups.slice(0, 3).map((g) => {
      const v = g.position.clone().project(cam);
      return {
        visible: g.visible,
        ndc: [ +v.x.toFixed(2), +v.y.toFixed(2), +v.z.toFixed(3) ],
        screen: [ Math.round((v.x * 0.5 + 0.5) * 1440), Math.round((-v.y * 0.5 + 0.5) * 900) ],
        children: g.children.length,
      };
    }),
  };
});
console.log(JSON.stringify(info, null, 1));
await page.screenshot({ path: "shots/ring-check.png" });
await browser.close();