import { chromium } from "playwright";

const base = "https://idkeman.github.io/Proxy/";
const target = "https://example.com/";
const browser = await chromium.launch({ headless: true });
const runtimeAssets = [
  "sw.js?v=2.1.0",
  "scramjet-runtime/versions.txt",
  "scramjet-runtime/scramjet/scramjet.js?v=2.1.0",
  "scramjet-runtime/scramjet/scramjet.wasm?v=2.1.0",
  "scramjet-runtime/controller/controller.api.js?v=2.1.0",
  "scramjet-runtime/controller/controller.inject.js?v=2.1.0",
  "scramjet-runtime/controller/controller.sw.js?v=2.1.0",
  "scramjet-runtime/epoxy/index.mjs?v=3.0.2",
  "scramjet-runtime/utils/scramjet-utils.mjs?v=0.1.0"
];

for (const asset of runtimeAssets) {
  const response = await fetch(new URL(asset, base));
  console.log("DEPLOYED ASSET", response.status, asset);
  if (!response.ok) throw new Error("Deployed Scramjet asset returned HTTP " + response.status + ": " + asset);
}

async function assertScramjetReady(page) {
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
    sharedArrayBuffer: typeof SharedArrayBuffer === "function",
    activeTransport: document.documentElement.getAttribute("data-active-transport"),
    activeTransportDetails: document.documentElement.getAttribute("data-active-transport-raw")
  }));

  if (state.status !== "Ready") throw new Error("Deployed Scramjet did not initialize: " + JSON.stringify(state));
  if (state.core !== "2.1.0") throw new Error("Deployed core is not Scramjet 2.1.0: " + state.core);
  if (state.controller !== "0.1.0") throw new Error("Deployed controller is not 0.1.0: " + state.controller);
  if (!state.workerControlled) throw new Error("The deployed Scramjet service worker did not take control.");
  if (!state.crossOriginIsolated || !state.sharedArrayBuffer) {
    throw new Error("The proxy shell is not cross-origin isolated; SharedArrayBuffer is unavailable: " + JSON.stringify(state));
  }
  if (state.activeTransport !== "epoxy") throw new Error("The deployed page did not verify Epoxy as the active transport: " + state.activeTransport);
  if (!state.activeTransportDetails?.includes("wss://")) throw new Error("The deployed page did not report its active secure Wisp endpoint.");
}

try {
  const page = await browser.newPage();
  const runtimeErrors = [];
  const failedRequests = [];
  const badResponses = [];

  page.on("response", (response) => {
    if (response.status() >= 400) badResponses.push({ status: response.status(), url: response.url(), headers: response.headers(), body: response.text().then(text => text.slice(0, 3000)).catch(error => String(error)) });
  });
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

  // The proxy's one-time release-notes modal is a full-screen overlay.
  // Dismiss it in the clean CI browser so it cannot intercept game clicks.
  await page.evaluate(() => {
    const overlay = document.querySelector("#release-overlay");
    overlay?.classList.remove("visible");
    if (overlay) overlay.style.pointerEvents = "none";
  });
  console.log("PROXY RELEASE OVERLAY CLEARED FOR TEST",
    await page.evaluate(() => document.querySelector("#release-overlay")?.className || "missing"));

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

  // Live game compatibility smoke test: clear the proxy's one-time
  // release modal, launch Snokido's real player, and require its game canvas.
  await page.evaluate(() => {
    const overlay = document.querySelector("#release-overlay");
    if (overlay) {
      overlay.classList.remove("visible");
      overlay.style.display = "none";
      overlay.style.pointerEvents = "none";
    }
  });

  const snokidoTarget = "https://www.snokido.com/game/fnf-nocturnal-protocol";
  await page.locator("#searchbar").fill(snokidoTarget);
  await page.locator("#proxy-search-form").evaluate(form => form.requestSubmit());

  await page.waitForFunction(() => {
    const doc = document.querySelector("#browser")?.contentDocument;
    return doc?.readyState === "complete" &&
      doc.title.toLowerCase().includes("nocturnal protocol") &&
      Boolean(doc.querySelector("#playGame .playBT"));
  }, { timeout: 90000 });

  await page.frameLocator("#browser").locator("#playGame .playBT").click({ timeout: 15000 });

  await page.waitForFunction(() => {
    try {
      const pageDoc = document.querySelector("#browser")?.contentDocument;
      const embedDoc = pageDoc?.querySelector("#game iframe")?.contentDocument;
      const gameDoc = embedDoc?.querySelector("iframe")?.contentDocument;
      return Boolean(gameDoc?.querySelector("canvas"));
    } catch { return false; }
  }, { timeout: 90000 });

  const actualGameFrame = page.frames().find(frame =>
    frame.url().includes("nocturnal-myths") || frame.url().includes("index2.html")
  );
  if (!actualGameFrame) throw new Error("Snokido did not create its actual HTML5 game frame through Scramjet.");

  const gameCanvasState = await actualGameFrame.evaluate(() => {
    const canvas = document.querySelector("canvas");
    return {
      title: document.title,
      readyState: document.readyState,
      canvas: canvas ? { width: canvas.width, height: canvas.height } : null,
      crossOriginIsolated: window.crossOriginIsolated,
      sharedArrayBuffer: typeof SharedArrayBuffer === "function",
      webgl2: Boolean(canvas && canvas.getContext("webgl2"))
    };
  });

  if (!gameCanvasState.canvas || gameCanvasState.canvas.width < 1 ||
      gameCanvasState.canvas.height < 1 || !gameCanvasState.webgl2) {
    throw new Error("Snokido game frame loaded without a usable WebGL2 canvas: " +
      JSON.stringify(gameCanvasState));
  }

  console.log("SNOKIDO GAME CANVAS READY", JSON.stringify(gameCanvasState));

  await page.close();
} catch (error) {
  console.error("LIVE SCRAMJET TEST FAILED:", error.stack || error.message);
  console.error("HTTP errors:", badResponses.join("\\n"));
  console.error("Failed requests:", failedRequests.join("\\n"));
  throw error;
} finally {
  await browser.close();
}
