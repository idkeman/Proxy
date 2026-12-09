import { chromium } from "playwright";

const base = "http://127.0.0.1:8080/";
const target = "https://example.com/";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const errors = [];
const failedRequests = [];

page.on("pageerror", (error) => errors.push(error.stack || error.message));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});
page.on("requestfailed", (request) => {
  failedRequests.push(request.url() + " :: " + request.failure()?.errorText);
});
page.on("response", (response) => {
  if (response.status() >= 400) errors.push("HTTP " + response.status() + " " + response.url());
});

async function assertScramjetLoaded() {
  await page.waitForFunction(() => {
    const status = document.querySelector("#status")?.textContent?.trim();
    return status === "Ready" || status?.startsWith("Error:");
  }, { timeout: 60000 });

  const state = await page.evaluate(() => ({
    status: document.querySelector("#status")?.textContent?.trim(),
    core: window.$scramjet?.versionInfo?.version,
    controller: window.$scramjetController?.versionInfo?.version,
    workerControlled: Boolean(navigator.serviceWorker.controller),
    crossOriginIsolated,
    sharedArrayBuffer: typeof SharedArrayBuffer === "function"
  }));

  if (state.status !== "Ready") throw new Error("Scramjet did not initialize: " + JSON.stringify(state));
  if (state.core !== "2.1.0") throw new Error("Expected Scramjet 2.1.0, got " + state.core);
  if (state.controller !== "0.1.0") throw new Error("Expected controller 0.1.0, got " + state.controller);
  if (!state.workerControlled) throw new Error("The Scramjet service worker did not take control.");
  if (!state.crossOriginIsolated || !state.sharedArrayBuffer) {
    throw new Error("The proxy shell is not cross-origin isolated; SharedArrayBuffer is unavailable: " + JSON.stringify(state));
  }
}

try {
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 30000 });
  await assertScramjetLoaded();

  await page.locator("#searchbar").fill(target);
  await page.locator("#proxy-search-form").evaluate((form) => form.requestSubmit());
  await page.waitForFunction(() => document.querySelector("#browser")?.classList.contains("visible"), { timeout: 15000 });

  await page.waitForFunction(() => {
    const frame = document.querySelector("#browser");
    try {
      const doc = frame?.contentDocument;
      return doc?.readyState === "complete" && (
        doc.title?.includes("Example Domain") ||
        doc.body?.innerText?.includes("This domain is for use in documentation examples")
      );
    } catch {
      return false;
    }
  }, { timeout: 60000 });

  if (errors.length) throw new Error("Browser runtime errors: " + errors.join("\n"));
  console.log("Browser smoke test passed: Scramjet 2.1.0 rendered example.com through Epoxy/Wisp.");
} catch (error) {
  console.error("Scramjet browser smoke test failed.");
  console.error("Page URL:", page.url());
  console.error("Status:", await page.locator("#status").textContent().catch(() => "(unavailable)"));
  console.error("Runtime errors:", errors.join("\n"));
  console.error("Failed requests:", failedRequests.join("\n"));
  throw error;
} finally {
  await browser.close();
}
