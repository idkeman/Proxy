import { chromium } from "playwright";

const base = "https://idkeman.github.io/Proxy/";
const target = "https://example.com/";
const browser = await chromium.launch({ headless: true });

async function assertScramjetReady(page) {
  await page.waitForFunction(() => {
    const status = document.querySelector("#status")?.textContent?.trim();
    return status === "Ready" || status?.startsWith("Error:");
  }, { timeout: 60000 });

  const state = await page.evaluate(() => ({
    status: document.querySelector("#status")?.textContent?.trim(),
    core: window.$scramjet?.versionInfo?.version,
    controller: window.$scramjetController?.versionInfo?.version,
    workerControlled: Boolean(navigator.serviceWorker.controller)
  }));

  if (state.status !== "Ready") throw new Error("Deployed Scramjet did not initialize: " + JSON.stringify(state));
  if (state.core !== "2.1.0") throw new Error("Deployed core is not Scramjet 2.1.0: " + state.core);
  if (state.controller !== "0.1.0") throw new Error("Deployed controller is not 0.1.0: " + state.controller);
  if (!state.workerControlled) throw new Error("The deployed Scramjet service worker did not take control.");
}

try {
  const page = await browser.newPage();
  const runtimeErrors = [];
  const failedRequests = [];

  page.on("pageerror", (error) => runtimeErrors.push(error.stack || error.message));
  page.on("console", (message) => {
    if (message.type() === "error") runtimeErrors.push(message.text());
  });
  page.on("requestfailed", (request) => {
    failedRequests.push(request.url() + " :: " + request.failure()?.errorText);
  });

  let ready = false;
  let lastError;
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      await page.goto(base, { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForSelector("#searchbar", { timeout: 10000 });
      await assertScramjetReady(page);
      ready = true;
      break;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 8000));
    }
  }
  if (!ready) throw new Error("Deployed Scramjet did not become ready: " + (lastError?.stack || lastError?.message));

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
  }, { timeout: 60000 }).catch(async (error) => {
    const details = await page.locator("#browser").evaluate((frame) => {
      let body = "(unavailable)";
      try { body = frame.contentDocument?.body?.innerText || "(empty)"; }
      catch (readError) { body = String(readError); }
      return { src: frame.src, readyState: frame.contentDocument?.readyState, body: body.slice(0, 1200) };
    }).catch(() => null);
    throw new Error("Scramjet did not render Example Domain: " + JSON.stringify(details) + "; " + error.message);
  });

  if (runtimeErrors.length) throw new Error("Runtime errors: " + runtimeErrors.join("\n"));
  console.log("LIVE TEST PASSED: Scramjet 2.1.0 rendered example.com through the deployed Epoxy/Wisp transport.");
  await page.close();
} catch (error) {
  console.error("LIVE SCRAMJET TEST FAILED:", error.stack || error.message);
  throw error;
} finally {
  await browser.close();
}
