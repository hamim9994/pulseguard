// Interaction smoke check: drives the demo flows end-to-end in installed Chrome.
// Usage: node scripts/interaction-check.mjs [baseUrl]
import { chromium } from "playwright-core";

const baseUrl = process.argv[2] ?? process.env.PULSEGUARD_URL ?? "http://localhost:3100";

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

async function newPage(browser, viewport) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, reducedMotion: "reduce" });
  await context.grantPermissions(["notifications"], { origin: baseUrl });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text()}`);
  });
  page.setDefaultTimeout(15000);
  return { context, page, errors };
}

const browser = await chromium.launch({
  executablePath: chromeCandidates[0],
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"],
});

const allErrors = [];

/* ------------------------------- Desktop flows ------------------------------ */
{
  const { context, page, errors } = await newPage(browser, { width: 1440, height: 1000 });

  await step("overview renders KPIs, donut and range switch 7d↔24h", async () => {
    await page.goto(`${baseUrl}/dashboard`, { waitUntil: "networkidle" });
    await page.locator(".page-title", { hasText: "Health overview" }).waitFor();
    assert((await page.locator(".donut__value").first().innerText()).trim() === "13", "donut total should start at 13");
    await page.getByRole("button", { name: "24 hours" }).click();
    await page.waitForFunction(() => document.querySelector(".donut__value")?.textContent?.trim() === "4");
    await page.getByRole("button", { name: "7 days" }).click();
    await page.waitForFunction(() => document.querySelector(".donut__value")?.textContent?.trim() === "13");
    const bars = await page.locator(".bar-chart__group").count();
    assert(bars === 7, `expected 7 bar groups, found ${bars}`);
  });

  await step("command palette opens with Ctrl+K and deep-links to an alert", async () => {
    await page.keyboard.press("Control+K");
    const palette = page.locator(".palette");
    await palette.waitFor();
    await palette.locator("input").fill("fall");
    await palette.getByText("Fall detected").first().waitFor();
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/dashboard\/alerts\?focus=demo-alert-01/);
    const dialog = page.locator(".detail-dialog");
    await dialog.waitFor();
    assert((await dialog.locator("#alert-detail-title").innerText()).includes("Fall detected"), "detail dialog title");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
  });

  await step("alerts page pagination, filters, search and selection", async () => {
    const foot = page.locator(".table-foot__count");
    await foot.waitFor();
    assert((await foot.innerText()).includes("Showing 1–8 of 13 alerts"), `unexpected foot: ${await foot.innerText()}`);
    await page.getByRole("button", { name: "Next page" }).click();
    assert((await foot.innerText()).includes("Showing 9–13 of 13 alerts"), "page 2 range");
    await page.getByRole("tab", { name: /^Active/ }).click();
    await page.waitForFunction(() => document.querySelector(".table-foot__count")?.textContent?.includes("Showing 1–1 of 1"));
    assert((await page.locator(".data-table tbody tr").count()) === 1, "active filter should show 1 row");
    await page.getByRole("button", { name: "Clear filters" }).click();
    await page.getByPlaceholder("Search alerts…").fill("oxygen");
    await page.waitForFunction(() => document.querySelector(".table-foot__count")?.textContent?.includes("of 3 alerts"));
    await page.getByRole("button", { name: "Clear filters" }).click();
    await page.waitForFunction(() => document.querySelector(".table-foot__count")?.textContent?.includes("of 13 alerts"));
    await page.getByLabel("Select all alerts on this page").check();
    await page.locator(".table-foot__selected", { hasText: "8 selected" }).waitFor();
    await page.getByLabel("Select all alerts on this page").uncheck();
    await page.locator(".row-actions button").first().click();
    await page.locator(".detail-dialog").waitFor();
    await page.locator(".detail-dialog").getByRole("button", { name: "Close", exact: true }).click();
    await page.locator(".detail-dialog").waitFor({ state: "detached" });
  });

  await step("alert row actions acknowledge and resolve update status", async () => {
    await page.getByRole("tab", { name: /^Active/ }).click();
    await page.waitForFunction(() => document.querySelector(".table-foot__count")?.textContent?.includes("of 1 alerts"));
    await page.locator(".row-actions").getByRole("button", { name: /Acknowledge/ }).click();
    await page.getByText("Alert acknowledged").first().waitFor();
    await page.waitForFunction(() => document.querySelector(".table-foot__count")?.textContent?.includes("No alerts"));
    // The acknowledged alert moved out of the Active tab; resolve it from the Acknowledged tab.
    await page.getByRole("tab", { name: /^Acknowledged/ }).click();
    await page.waitForFunction(() => document.querySelector(".table-foot__count")?.textContent?.includes("of 3 alerts"));
    await page.locator(".row-actions").first().getByRole("button", { name: /^Resolve/ }).click();
    await page.getByText("Alert resolved").first().waitFor();
    await page.waitForFunction(() => document.querySelector(".table-foot__count")?.textContent?.includes("of 2 alerts"));
  });

  await step("device page: simulate fall and SOS drills open overlay and acknowledge", async () => {
    await page.goto(`${baseUrl}/dashboard/device`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Simulate a fall/ }).click();
    const overlay = page.locator(".alert-dialog");
    await overlay.waitFor();
    assert((await overlay.locator("#alert-dialog-title").innerText()).trim() === "Fall detected", "fall overlay title");
    await overlay.getByRole("button", { name: "Acknowledge alert" }).click();
    await overlay.waitFor({ state: "detached" });
    await page.getByText("Alert acknowledged").first().waitFor();

    await page.getByRole("button", { name: /Simulate SOS button/ }).click();
    await overlay.waitFor();
    assert((await overlay.locator("#alert-dialog-title").innerText()).trim() === "SOS button pressed", "SOS overlay title");
    await overlay.getByRole("button", { name: "Acknowledge alert" }).click();
    await overlay.waitFor({ state: "detached" });
  });

  await step("device thresholds: dirty state, save clears dirty, discard restores", async () => {
    const saveBtn = page.getByRole("button", { name: "Save changes" });
    const hrHigh = page.locator("label.threshold-field", { hasText: "Heart rate high" }).locator("input");
    assert(await saveBtn.isDisabled(), "save should start disabled");
    await hrHigh.fill("130");
    await page.getByText("Unsaved changes").first().waitFor();
    assert(await saveBtn.isEnabled(), "save should enable when dirty");
    await saveBtn.click();
    await page.getByText("Device settings saved").first().waitFor();
    await page.waitForFunction(() => !document.querySelector(".pill--warning"));
    assert(await saveBtn.isDisabled(), "save should disable after saving");
    await hrHigh.fill("126");
    await page.getByRole("button", { name: "Discard" }).click();
    assert((await hrHigh.inputValue()) === "130", "discard should restore saved value");
    await hrHigh.fill("120");
    await saveBtn.click();
    await page.getByText("Device settings saved").first().waitFor();
    await page.waitForFunction(() => !document.querySelector(".pill--warning"));
  });

  await step("notification popover deep-links to focused alert dialog", async () => {
    await page.goto(`${baseUrl}/dashboard`, { waitUntil: "networkidle" });
    await page.locator('.topbar button[aria-haspopup="menu"]').first().click();
    const popover = page.locator(".popover--notifications");
    await popover.waitFor();
    await popover.locator(".notification-item").first().click();
    await page.waitForURL(/\/dashboard\/alerts\?focus=/);
    await page.locator(".detail-dialog").waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".detail-dialog").waitFor({ state: "detached" });
  });

  await step("profile menu opens and links to settings", async () => {
    await page.goto(`${baseUrl}/dashboard`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Open profile menu" }).click();
    await page.locator(".popover--profile").waitFor();
    await page.locator(".popover--profile").getByRole("menuitem", { name: "Settings" }).click();
    await page.waitForURL(/\/dashboard\/settings$/);
    await page.locator(".page-title", { hasText: "Settings" }).waitFor();
  });

  await step("settings: browser notifications switch pauses and re-enables", async () => {
    await page.goto(`${baseUrl}/dashboard/settings`, { waitUntil: "networkidle" });
    const sw = page.getByRole("switch", { name: "Browser notifications" });
    // Notification permission is granted for the test context, so the provider enables notifications on load.
    assert((await sw.getAttribute("aria-checked")) === "true", "notifications switch should be on when permission is granted");
    await sw.click();
    await page.getByText("Notifications paused").first().waitFor();
    await page.waitForFunction(() => document.querySelector('[aria-label="Browser notifications"]')?.getAttribute("aria-checked") === "false");
    await sw.click();
    await page.getByText("Browser notifications on").first().waitFor();
    await page.waitForFunction(() => document.querySelector('[aria-label="Browser notifications"]')?.getAttribute("aria-checked") === "true");
  });

  await step("public live page: vitals render, siren toggle and test siren", async () => {
    await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
    await page.locator(".public-title").waitFor();
    assert((await page.locator(".public-title").innerText()).includes("live vitals"), "public title");
    assert((await page.locator(".live-card__value--lead").innerText()).trim().length > 0, "heart rate value");
    const sirenSwitch = page.getByRole("switch", { name: "Enable emergency siren" });
    await sirenSwitch.click();
    await page.getByText("Emergency sound on").first().waitFor();
    await page.waitForFunction(() => document.querySelector('[aria-label="Enable emergency siren"]')?.getAttribute("aria-checked") === "true");
    await sirenSwitch.click();
    await page.getByText("Emergency sound off").first().waitFor();
    await page.waitForFunction(() => document.querySelector('[aria-label="Enable emergency siren"]')?.getAttribute("aria-checked") === "false");
    await page.getByRole("button", { name: "Play short test" }).click();
    await page.getByText("Test siren playing").first().waitFor();
  });

  await step("login form redirects to dashboard in demo mode", async () => {
    await page.goto(`${baseUrl}/login`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Sign in to dashboard/ }).click();
    await page.waitForURL(/\/dashboard$/, { timeout: 10000 });
    await page.locator(".page-title", { hasText: "Health overview" }).waitFor();
  });

  allErrors.push(...errors.map((error) => `desktop: ${error}`));
  await context.close();
}

/* ------------------------------- Mobile flows ------------------------------- */
{
  const { context, page, errors } = await newPage(browser, { width: 390, height: 844 });

  await step("mobile drawer opens, navigates and closes", async () => {
    await page.goto(`${baseUrl}/dashboard`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Open navigation" }).click();
    const drawer = page.locator(".mobile-drawer");
    await drawer.waitFor();
    await drawer.getByRole("link", { name: /Alerts/ }).click();
    await page.waitForURL(/\/dashboard\/alerts$/);
    await drawer.waitFor({ state: "detached" });
    await page.locator(".page-title", { hasText: "Alert history" }).waitFor();
  });

  await step("mobile search icon opens palette and Escape closes it", async () => {
    await page.locator(".topbar__search-mobile").click();
    const palette = page.locator(".palette");
    await palette.waitFor();
    await palette.locator("input").fill("device");
    await palette.getByText("Device & sensors").first().waitFor();
    await page.keyboard.press("Escape");
    await palette.waitFor({ state: "detached" });
  });

  await step("mobile alert table scrolls horizontally inside its wrapper", async () => {
    const dims = await page.evaluate(() => {
      const wrap = document.querySelector(".table-wrap");
      return {
        docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
        wrapScrollable: wrap ? wrap.scrollWidth > wrap.clientWidth : false,
      };
    });
    assert(!dims.docOverflow, "document should not overflow horizontally on mobile");
    assert(dims.wrapScrollable, "table wrapper should scroll horizontally on mobile");
  });

  allErrors.push(...errors.map((error) => `mobile: ${error}`));
  await context.close();
}

await browser.close();

await step("no browser console errors or page errors during flows", async () => {
  assert(allErrors.length === 0, allErrors.join(" | "));
});

console.log(`\n${passed.length} passed, ${failed.length} failed`);
if (failed.length > 0) {
  for (const failure of failed) console.log(`- ${failure}`);
  process.exitCode = 1;
}
