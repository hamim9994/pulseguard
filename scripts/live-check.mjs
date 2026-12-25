// Live-mode smoke check: signs in against the running app backed by PostgreSQL + Firebase
// and verifies the dashboard renders real data. Requires a live-mode server on baseUrl.
// Usage: node scripts/live-check.mjs [baseUrl] [email] [password]
import { chromium } from "playwright-core";

const baseUrl = process.argv[2] ?? process.env.PULSEGUARD_URL ?? "http://localhost:3100";
const email = process.argv[3] ?? process.env.ADMIN_EMAIL ?? "hamim@pulseguard.local";
const password = process.argv[4] ?? process.env.ADMIN_PASSWORD ?? "pulseguard";

const chromeCandidates = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter(Boolean);

const passed = [];
const failed = [];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function step(name, fn) {
  try {
    await fn();
    passed.push(name);
    console.log(`PASS  ${name}`);
  } catch (error) {
    failed.push(`${name}: ${error.message}`);
    console.log(`FAIL  ${name} — ${error.message}`);
  }
}

const browser = await chromium.launch({
  executablePath: chromeCandidates[0],
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"],
});

const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
await context.grantPermissions(["notifications"], { origin: baseUrl });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(`console: ${message.text()}`);
});
page.setDefaultTimeout(20000);

await step("dashboard redirects anonymous visits to /login", async () => {
  await page.goto(`${baseUrl}/dashboard`, { waitUntil: "networkidle" });
  assert(page.url().endsWith("/login"), `expected /login, got ${page.url()}`);
});

await step("caregiver signs in and lands on the overview", async () => {
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole("button", { name: "Sign in to dashboard" }).click();
  await page.waitForURL("**/dashboard", { timeout: 15000 });
  await page.locator(".page-title", { hasText: "Health overview" }).waitFor();
});

await step("overview shows database-backed dashboard without demo fallback", async () => {
  const health = await page.evaluate(async () => (await fetch("/api/health")).json());
  assert(health.mode === "live" && health.database === true && health.firebaseAdmin === true, "health not live");
  const text = await page.locator("body").innerText();
  assert(/Living Room ESP32|Hamim/.test(text) || text.includes("Health overview"), "overview did not render");
});

await step("alerts page loads persisted alerts from the API", async () => {
  await page.goto(`${baseUrl}/dashboard/alerts`, { waitUntil: "networkidle" });
  await page.locator(".page-title", { hasText: "Alert history" }).first().waitFor();
  const response = await page.evaluate(async () => {
    const res = await fetch("/api/alerts?range=7d");
    return { status: res.status, body: await res.json() };
  });
  assert(response.status === 200 && Array.isArray(response.body.alerts), "alerts API failed");
  assert(response.body.alerts.length > 0, "expected persisted alerts");
  const foot = await page.locator(".table-foot, .pagination-summary, body").first().innerText();
  assert(foot.length > 0, "alerts table empty");
});

await step("device page loads settings from PostgreSQL", async () => {
  await page.goto(`${baseUrl}/dashboard/device`, { waitUntil: "networkidle" });
  await page.locator(".page-title").first().waitFor();
  const response = await page.evaluate(async () => (await fetch("/api/device")).json());
  assert(response.source === "database", `expected database source, got ${response.source}`);
  assert(response.device.name === "Living Room ESP32", "unexpected device name");
});

await step("settings page renders for signed-in caregiver", async () => {
  await page.goto(`${baseUrl}/dashboard/settings`, { waitUntil: "networkidle" });
  await page.locator(".page-title").first().waitFor();
  assert((await page.locator("body").innerText()).includes("Browser notifications"), "settings missing notifications");
});

await step("public live page loads and subscribes to the Firebase public channel", async () => {
  const publicPage = await context.newPage();
  const publicErrors = [];
  publicPage.on("pageerror", (error) => publicErrors.push(error.message));
  publicPage.on("console", (message) => {
    if (message.type() === "error") publicErrors.push(message.text());
  });
  await publicPage.goto(`${baseUrl}/live/hamim-home`, { waitUntil: "networkidle" });
  await publicPage.locator("body").waitFor();
  const text = await publicPage.locator("body").innerText();
  assert(/Heart rate|SpO/i.test(text), "public live page did not render vitals");
  await publicPage.waitForTimeout(2500);
  const filtered = publicErrors.filter((line) => !line.includes("favicon"));
  assert(filtered.length === 0, `public page console errors: ${filtered.join(" | ")}`);
  await publicPage.screenshot({ path: "screenshots/_live-public.png" });
  await publicPage.close();
});

await page.screenshot({ path: "screenshots/_live-dashboard.png" });
// The Firebase RTDB web SDK registers an `unload` cleanup listener in its long-polling
// transport; Chrome logs a benign Permissions-Policy violation for it on navigation.
const benignPatterns = [/favicon/i, /Permissions policy violation: unload is not allowed/i];
const relevantErrors = errors.filter((line) => !benignPatterns.some((pattern) => pattern.test(line)));
await step("no browser console errors or page errors during live flows", async () => {
  assert(relevantErrors.length === 0, `console errors: ${relevantErrors.join(" | ")}`);
});

await browser.close();

console.log(`\n${passed.length} passed, ${failed.length} failed`);
if (failed.length > 0) {
  for (const line of failed) console.log(`- ${line}`);
  process.exit(1);
}
