// Visual smoke check: captures screenshots across pages and breakpoints.
// Usage: node scripts/visual-check.mjs [baseUrl] [outDir]
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const baseUrl = process.argv[2] ?? process.env.PULSEGUARD_URL ?? "http://localhost:3100";
const outDir = resolve(process.argv[3] ?? "screenshots");
mkdirSync(outDir, { recursive: true });

const chromeCandidates = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter(Boolean);

const routes = [
  { name: "overview", path: "/dashboard" },
  { name: "alerts", path: "/dashboard/alerts" },
  { name: "device", path: "/dashboard/device" },
  { name: "settings", path: "/dashboard/settings" },
  { name: "live", path: "/live/hamim-home" },
  { name: "login", path: "/login" },
];

const viewports = [
  { name: "1440", width: 1440, height: 1000 },
  { name: "1024", width: 1024, height: 900 },
  { name: "768", width: 768, height: 1000 },
  { name: "390", width: 390, height: 844 },
];

const only = process.env.ONLY ? process.env.ONLY.split(",") : null;

const browser = await chromium.launch({ executablePath: chromeCandidates[0], headless: true });
const issues = [];

for (const route of routes) {
  if (only && !only.includes(route.name)) continue;
  for (const vp of viewports) {
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 1,
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(`console: ${message.text()}`);
    });
    await page.goto(`${baseUrl}${route.path}`, { waitUntil: "networkidle", timeout: 60000 });
    await page.waitForTimeout(350);
    const overflow = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
    }));
    const file = join(outDir, `${route.name}-${vp.name}.png`);
    await page.screenshot({ path: file, fullPage: true });
    if (overflow.scrollW > overflow.clientW + 1) {
      issues.push(`${route.name}@${vp.name}: horizontal overflow ${overflow.scrollW} > ${overflow.clientW}`);
    }
    for (const error of errors) issues.push(`${route.name}@${vp.name}: ${error}`);
    console.log(`captured ${file}`);
    await context.close();
  }
}

await browser.close();
if (issues.length > 0) {
  console.log("\nIssues:");
  for (const issue of issues) console.log(`- ${issue}`);
  process.exitCode = 1;
} else {
  console.log("\nNo console errors or horizontal overflow detected.");
}
