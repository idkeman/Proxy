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

  // Exercise a real game portal through the same deployed proxy, not just
  // a static text page. Record its nested player frames and loading state.
  await page.evaluate(() => {
    const overlay = document.querySelector("#release-overlay");
    overlay?.classList.remove("visible");
    if (overlay) overlay.style.pointerEvents = "none";
  });
  const snokidoTarget = "https://www.snokido.com/game/fnf-nocturnal-protocol";
  await page.locator("#searchbar").fill(snokidoTarget);
  await page.locator("#proxy-search-form").evaluate((form) => form.requestSubmit());
  await page.waitForFunction(() => {
    const frame = document.querySelector("#browser");
    try {
      const doc = frame?.contentDocument;
      return doc?.readyState === "complete" &&
        (doc.title?.toLowerCase().includes("nocturnal protocol") ||
         doc.body?.innerText?.toLowerCase().includes("nocturnal protocol"));
    } catch { return false; }
  }, { timeout: 90000 });

  const portalState = await page.locator("#browser").evaluate((frame) => {
    const doc = frame.contentDocument;
    return {
      title: doc?.title || "",
      body: (doc?.body?.innerText || "").slice(0, 900),
      frames: [...(doc?.querySelectorAll("iframe") || [])].map((child) => ({
        id: child.id, name: child.name, title: child.title,
        src: child.getAttribute("src"),
        sandbox: child.getAttribute("sandbox"),
        allow: child.getAttribute("allow")
      })),
      canvases: doc?.querySelectorAll("canvas").length || 0,
      scripts: [...(doc?.scripts || [])].map((script) => script.src).filter(Boolean).slice(0, 20),
      controls: [...(doc?.querySelectorAll("button, a, [role=button], input[type=button], input[type=submit]") || [])].map((el) => ({
        tag: el.tagName, id: el.id, className: String(el.className || "").slice(0, 180),
        text: (el.innerText || el.getAttribute("aria-label") || el.title || "").trim().slice(0, 100),
        href: el.getAttribute("href"), onclick: el.getAttribute("onclick")
      })).slice(0, 80),
      gameNodes: [...(doc?.querySelectorAll("*") || [])].filter((el) =>
        /game|player|embed|play|start|loader/i.test(String(el.id || "") + " " + String(el.className || ""))
      ).slice(0, 80).map((el) => ({
        tag: el.tagName, id: el.id, className: String(el.className || "").slice(0, 180),
        text: (el.children.length === 0 ? el.textContent : "").trim().slice(0, 100),
        html: el.children.length === 0 ? el.outerHTML.slice(0, 400) : ""
      }))
    };
  });
  console.log("SNOKIDO PORTAL DIAGNOSTICS", JSON.stringify(portalState));

  // Try the portal's explicit Play control when present, then observe
  // whether the nested game frame appears. A missing player is reported
  // with the portal DOM snapshot above rather than silently called a pass.
  const snokidoFrame = page.frameLocator("#browser");
  // Snokido's page-level "Play Now" link is not the game launcher. The
  // actual launcher is #playGame / .playBT and reveals the hidden #game node.
  const launcherProbe = await page.locator("#browser").evaluate((frame) => {
    const doc = frame.contentDocument;
    const el = doc?.querySelector("#playGame .playBT");
    if (!el) return { found: false };
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    const hit = doc.elementFromPoint(x, y);
    const events = [];
    for (const type of ["pointerdown", "mousedown", "mouseup", "click"]) {
      doc.addEventListener(type, event => {
        if (event.target === el || el.contains(event.target)) events.push({type, trusted:event.isTrusted, target:event.target.tagName});
      }, {capture:true, once:true});
    }
    return {
      found: true, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      display: style.display, visibility: style.visibility, pointerEvents: style.pointerEvents,
      zIndex: style.zIndex, html: el.outerHTML.slice(0, 800),
      elementFromPoint: hit ? {tag:hit.tagName,id:hit.id,className:String(hit.className||"")} : null,
      isTargetTopmost: hit === el || el.contains(hit),
      onclick: String(el.onclick || el.parentElement?.onclick || null),
      parent: el.parentElement?.outerHTML.slice(0, 1200),
      capturedEvents: events
    };
  });
  console.log("SNOKIDO LAUNCHER PROBE", JSON.stringify(launcherProbe));
  const shadowOverlayProbe = await page.locator("#browser").evaluate(frame => {
    const doc=frame.contentDocument;
    function find(root, path=[]) {
      const direct=root.querySelector?.("#release-overlay");
      if(direct) return {element:direct,path,host:root.host?.tagName||null};
      for(const el of root.querySelectorAll?.("*")||[]) {
        if(el.shadowRoot) {
          const result=find(el.shadowRoot,[...path,el.tagName.toLowerCase()+"#"+el.id]);
          if(result) return result;
        }
      }
      return null;
    }
    const result=find(doc);
    if(!result) return {found:false};
    const el=result.element, rect=el.getBoundingClientRect(), style=getComputedStyle(el);
    const snapshot={found:true,path:result.path,host:result.host,text:(el.innerText||"").slice(0,1000),
      html:el.outerHTML.slice(0,3000),rect:{x:rect.x,y:rect.y,width:rect.width,height:rect.height},
      style:{display:style.display,visibility:style.visibility,pointerEvents:style.pointerEvents,zIndex:style.zIndex}};
    el.style.setProperty("pointer-events","none","important");
    return {...snapshot,inlinePointerEvents:el.style.pointerEvents};
  });
  console.log("SNOKIDO SHADOW OVERLAY PROBE", JSON.stringify(shadowOverlayProbe));
  const overlayFrameMatches = await Promise.all(page.frames().map(async f => {
    try {
      const locator=f.locator("#release-overlay");
      const count=await locator.count();
      if(!count) return null;
      return {
        url:f.url(),name:f.name(),count,
        text:(await locator.first().innerText().catch(()=> "" )).slice(0,1000),
        box:await locator.first().boundingBox().catch(()=>null),
        html:await locator.first().evaluate(el=>el.outerHTML.slice(0,2500)).catch(error=>"unavailable: "+String(error))
      };
    } catch(error) { return {url:f.url(),error:String(error)}; }
  }));
  console.log("SNOKIDO OVERLAY FRAME MATCHES", JSON.stringify(overlayFrameMatches.filter(Boolean)));
  const proxyCompatStyle = await page.locator("#browser").evaluate(frame =>
    Boolean(frame.contentDocument?.getElementById("proxy-snokido-launch-compat"))
  );
  console.log("SNOKIDO PROXY COMPAT STYLE", proxyCompatStyle);
  const releaseOverlayProbe = await page.locator("#browser").evaluate((frame) => {
    const doc = frame.contentDocument;
    const el = doc?.querySelector("#release-overlay");
    if (!el) return { found: false };
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return {
      found: true, className: el.className, text: (el.innerText || "").slice(0, 2000),
      html: el.outerHTML.slice(0, 5000),
      style: { display:style.display, visibility:style.visibility, opacity:style.opacity,
        pointerEvents:style.pointerEvents, position:style.position, zIndex:style.zIndex },
      rect: { x:rect.x, y:rect.y, width:rect.width, height:rect.height },
      controls: [...el.querySelectorAll("button, a, [role=button], .close, .dismiss, [aria-label]")].map(x => ({
        tag:x.tagName, id:x.id, className:String(x.className||""),
        text:(x.innerText||x.getAttribute("aria-label")||x.title||"").trim().slice(0,120),
        href:x.getAttribute("href"), rect:(() => {const r=x.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}})()
      })).slice(0,30)
    };
  });
  console.log("SNOKIDO RELEASE OVERLAY PROBE", JSON.stringify(releaseOverlayProbe));
  await page.locator("#browser").evaluate((frame) => {
    const doc = frame.contentDocument;
    if (!doc) return;
    const snapshots = [];
    const inspectPointer = event => {
      const overlay = doc.querySelector("#release-overlay");
      const button = doc.querySelector("#playGame .playBT");
      if (!overlay || !button) return;
      const rect = button.getBoundingClientRect();
      const overButton = event.clientX >= rect.left && event.clientX <= rect.right &&
        event.clientY >= rect.top && event.clientY <= rect.bottom;
      if (!overButton) return;
      const hit = doc.elementFromPoint(event.clientX,event.clientY);
      if (!hit || !overlay.contains(hit)) return;
      const overlayRect = overlay.getBoundingClientRect();
      snapshots.push({
        type:event.type, x:event.clientX, y:event.clientY,
        hit:{tag:hit.tagName,id:hit.id,className:String(hit.className||"")},
        text:(overlay.innerText||"").slice(0,1000),
        html:overlay.outerHTML.slice(0,3500),
        rect:{x:overlayRect.x,y:overlayRect.y,width:overlayRect.width,height:overlayRect.height},
        pointerEvents:getComputedStyle(overlay).pointerEvents
      });
      // Test-only targeted pass-through while the pointer is over the game button.
      overlay.style.pointerEvents = "none";
    };
    doc.addEventListener("pointermove", inspectPointer, true);
    doc.addEventListener("pointerdown", inspectPointer, true);
    doc.defaultView.__snokidoReleaseOverlaySnapshots = snapshots;
  });
  await page.waitForTimeout(1500);
  const launcher = page.frameLocator("#browser").locator("#playGame .playBT");
  await launcher.scrollIntoViewIfNeeded({timeout:5000}).catch(() => {});
  await launcher.hover({timeout:5000}).catch(() => {});
  const overlayOnHover = await page.locator("#browser").evaluate((frame) => {
    const doc = frame.contentDocument;
    const overlay = doc?.querySelector("#release-overlay");
    const button = doc?.querySelector("#playGame .playBT");
    if (!overlay || !button) return {found:Boolean(overlay),overlaps:false};
    const a=overlay.getBoundingClientRect(), b=button.getBoundingClientRect();
    const overlaps=a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
    return {
      found:true, overlaps, text:(overlay.innerText||"").slice(0,1200),
      html:overlay.outerHTML.slice(0,4000),
      rect:{x:a.x,y:a.y,width:a.width,height:a.height},
      style:{display:getComputedStyle(overlay).display,visibility:getComputedStyle(overlay).visibility,
        pointerEvents:getComputedStyle(overlay).pointerEvents,zIndex:getComputedStyle(overlay).zIndex}
    };
  });
  console.log("SNOKIDO RELEASE OVERLAY ON HOVER", JSON.stringify(overlayOnHover));
  if (overlayOnHover.found && overlayOnHover.overlaps) {
    await page.locator("#browser").evaluate((frame) => {
      const overlay=frame.contentDocument?.querySelector("#release-overlay");
      if (overlay) overlay.style.pointerEvents="none";
    });
  }
  let launchResult = { clicked: false, reason: "launcher missing" };
  try {
    await launcher.click({ timeout: 10000 });
    launchResult = { clicked: true, method: "trusted click after targeted overlay hit-test" };
  } catch (error) {
    launchResult = { clicked: false, method: "trusted click after targeted overlay hit-test", error: String(error) };
  }
  console.log("SNOKIDO TRUSTED LAUNCH CLICK", JSON.stringify(launchResult));
  const overlaySnapshots = await page.locator("#browser").evaluate(frame => {
    return frame.contentWindow.__snokidoReleaseOverlaySnapshots || [];
  });
  console.log("SNOKIDO RELEASE OVERLAY INTERCEPT SNAPSHOTS", JSON.stringify(overlaySnapshots));
  const overlayAfterClick = await page.locator("#browser").evaluate((frame) => {
    const el = frame.contentDocument?.querySelector("#release-overlay");
    if (!el) return { found: false };
    const style = getComputedStyle(el), rect = el.getBoundingClientRect();
    return {
      found:true, className:el.className, text:(el.innerText||"").slice(0,1800),
      html:el.outerHTML.slice(0,5000),
      style:{display:style.display,visibility:style.visibility,opacity:style.opacity,pointerEvents:style.pointerEvents,position:style.position,zIndex:style.zIndex},
      rect:{x:rect.x,y:rect.y,width:rect.width,height:rect.height},
      controls:[...el.querySelectorAll("button,a,[role=button],.close,.dismiss,[aria-label]")].map(x=>({
        tag:x.tagName,id:x.id,className:String(x.className||""),
        text:(x.innerText||x.getAttribute("aria-label")||x.title||"").trim().slice(0,120),
        href:x.getAttribute("href")
      })).slice(0,30)
    };
  });
  console.log("SNOKIDO RELEASE OVERLAY AFTER CLICK", JSON.stringify(overlayAfterClick));
  if (!launchResult.clicked) {
    const retry = await page.locator("#browser").evaluate((frame) => {
      const el = frame.contentDocument?.querySelector("#playGame .playBT");
      el?.click();
      return { syntheticClickSent:true, launcherFound:Boolean(el) };
    });
    console.log("SNOKIDO SYNTHETIC LAUNCH FALLBACK", JSON.stringify(retry));
  }
  await page.waitForTimeout(20000);
  const gameState = await page.locator("#browser").evaluate((frame) => {
    const doc = frame.contentDocument;
    return {
      title: doc?.title || "",
      body: (doc?.body?.innerText || "").slice(0, 1200),
      frames: [...(doc?.querySelectorAll("iframe") || [])].map((child) => ({
        id: child.id, name: child.name, title: child.title,
        src: child.getAttribute("src"),
        currentSrc: child.src,
        readyState: (() => { try { return child.contentDocument?.readyState || "cross-origin"; } catch { return "cross-origin"; } })()
      })),
      canvases: doc?.querySelectorAll("canvas").length || 0,
      gameNode: (() => {
        const el = doc?.querySelector("#game");
        return el ? { display: getComputedStyle(el).display, visibility: getComputedStyle(el).visibility, html: el.outerHTML.slice(0, 1800) } : null;
      })(),
      loader: (() => {
        const el = doc?.querySelector("#loader");
        return el ? { className: el.className, display: getComputedStyle(el).display, text: el.innerText, html: el.outerHTML.slice(0, 900) } : null;
      })()
    };
  });
  const actualGameFrame = page.frames().find(child => child.url().includes("nocturnal-myths") || child.url().includes("index2.html"));
  if (!actualGameFrame) throw new Error("Snokido did not create its actual HTML5 game frame through Scramjet.");
  const gameCanvasState = await actualGameFrame.evaluate(() => {
    const canvas = document.querySelector("canvas");
    return {
      title:document.title,
      readyState:document.readyState,
      canvas:canvas ? {width:canvas.width,height:canvas.height} : null,
      crossOriginIsolated:window.crossOriginIsolated,
      sharedArrayBuffer:typeof SharedArrayBuffer === "function",
      webgl2:Boolean(canvas && canvas.getContext("webgl2"))
    };
  });
  if (!gameCanvasState.canvas || gameCanvasState.canvas.width < 1 || gameCanvasState.canvas.height < 1) {
    throw new Error("Snokido game frame loaded without a usable canvas: " + JSON.stringify(gameCanvasState));
  }
  console.log("SNOKIDO GAME CANVAS READY", JSON.stringify(gameCanvasState));
  let gameInteraction = { found: Boolean(actualGameFrame) };
  if (actualGameFrame) {
    try {
      gameInteraction.before = await actualGameFrame.evaluate(() => ({
        globals: Object.keys(window).filter(k => /game|stage|load|ready|boot|preload|flixel|pixi/i.test(k)).slice(0, 80),
        crossOriginIsolated:window.crossOriginIsolated,
        sharedArrayBuffer:typeof SharedArrayBuffer==="function",
        canvas: (() => {
          const c = document.querySelector("canvas");
          if (!c) return null;
          const gl = c.getContext("webgl2") || c.getContext("webgl");
          if (!gl) return { width:c.width,height:c.height,context:"none" };
          const samples=[];
          try {
            gl.finish();
            for(const [x,y] of [[Math.floor(c.width/2),Math.floor(c.height/2)],[10,10],[Math.floor(c.width/4),Math.floor(c.height/4)],[Math.floor(c.width*3/4),Math.floor(c.height*3/4)]]){
              const pixel=new Uint8Array(4);gl.readPixels(x,y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);samples.push([...pixel]);
            }
          } catch {}
          return { width:c.width,height:c.height,samples,glError:gl.getError(),version:gl.getParameter(gl.VERSION),renderer:gl.getParameter(gl.RENDERER) };
        })()
      }));
      await actualGameFrame.locator("canvas").click({ force: true, timeout: 5000 }).catch(() => {});
      await actualGameFrame.locator("canvas").press("Enter", { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(7000);
      gameInteraction.after = await actualGameFrame.evaluate(() => {
        const c = document.querySelector("canvas");
        const gl = c?.getContext("webgl2") || c?.getContext("webgl");
        if (!c || !gl) return { hasCanvas:Boolean(c), hasGL:Boolean(gl) };
        const pixel = new Uint8Array(4);
        try { gl.readPixels(Math.floor(c.width/2), Math.floor(c.height/2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); } catch {}
        return { pixel:[...pixel], glError:gl.getError(), globals:Object.keys(window).filter(k => /game|stage|load|ready|boot|preload|flixel|pixi/i.test(k)).slice(0, 80) };
      });
      const shot = await actualGameFrame.locator("canvas").screenshot({ type: "jpeg", quality: 45 }).catch(() => null);
      if (shot) gameInteraction.canvasPreview = "data:image/jpeg;base64," + Buffer.from(shot).toString("base64");
    } catch(error) { gameInteraction.error = String(error); }
  }
  const nestedFrames = await Promise.all(page.frames().map(async (child) => {
    const item = { url: child.url(), name: child.name() };
    try {
      item.title = await child.title();
      item.state = await child.evaluate(() => ({
        readyState: document.readyState,
        title: document.title,
        text: (document.body?.innerText || "").slice(0, 1600),
        canvases: [...document.querySelectorAll("canvas")].map(canvas => {
          const rect = canvas.getBoundingClientRect();
          const gl = canvas.getContext("webgl2") || canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
          const ctx = canvas.getContext("2d");
          let pixel = null;
          if (ctx && canvas.width && canvas.height) {
            try { pixel = [...ctx.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data]; } catch {}
          }
          return {
            width: canvas.width, height: canvas.height,
            rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
            display: getComputedStyle(canvas).display,
            visibility: getComputedStyle(canvas).visibility,
            context: gl ? (gl instanceof WebGL2RenderingContext ? "webgl2" : "webgl") : ctx ? "2d" : "none",
            pixel,
            webglRenderer: gl ? (() => { try { return gl.getParameter(gl.RENDERER); } catch { return null; } })() : null,
            preview: (() => {
              try {
                const thumb = document.createElement("canvas");
                thumb.width = 240; thumb.height = 135;
                thumb.getContext("2d").drawImage(canvas, 0, 0, 240, 135);
                return thumb.toDataURL("image/jpeg", 0.55);
              } catch (error) { return "unavailable: " + String(error); }
            })()
          };
        }),
        crossOriginIsolated: window.crossOriginIsolated,
        sharedArrayBuffer: typeof SharedArrayBuffer === "function",
        wasm: typeof WebAssembly === "object",
        scripts: [...document.scripts].map(s => s.src).filter(Boolean).slice(0, 30),
        resources: performance.getEntriesByType("resource").map(r => ({name:r.name, duration:Math.round(r.duration), transferSize:r.transferSize})).slice(-120)
      }));
    } catch (error) { item.error = String(error); }
    return item;
  }));
  console.log("SNOKIDO GAME START DIAGNOSTICS", JSON.stringify(gameState));
  console.log("SNOKIDO GAME INTERACTION", JSON.stringify(gameInteraction));
  console.log("SNOKIDO NESTED FRAME DIAGNOSTICS", JSON.stringify(nestedFrames));
  console.log("SNOKIDO NETWORK FAILURES", JSON.stringify(failedRequests));
  console.log("SNOKIDO HTTP ERRORS", JSON.stringify(await Promise.all(badResponses.map(async item => ({...item, body: await item.body})))));
  console.log("SNOKIDO RUNTIME ERRORS", JSON.stringify(runtimeErrors));

  // Direct baseline, outside Scramjet, to determine whether Snokido itself
  // has the same hover overlay / launch failure in a normal browser context.
  const directPage = await browser.newPage();
  const directWgResponses = [];
  directPage.on("response", response => {
    if (response.url().includes("universal.wgplayer.com")) directWgResponses.push({status:response.status(),url:response.url()});
  });
  try {
    await directPage.goto(snokidoTarget, {waitUntil:"domcontentloaded",timeout:60000});
    await directPage.waitForSelector("#playGame .playBT", {timeout:30000});
    const directBefore = await directPage.evaluate(() => ({
      title:document.title,
      overlay:Boolean(document.querySelector("#release-overlay")),
      launcherRect:(() => {const r=document.querySelector("#playGame .playBT").getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}})()
    }));
    let directClick;
    try {
      await directPage.locator("#playGame .playBT").click({timeout:10000});
      directClick = {clicked:true};
    } catch(error) { directClick = {clicked:false,error:String(error)}; }
    await directPage.waitForTimeout(15000);
    const directAfter = await directPage.evaluate(() => ({
      gameHTML:document.querySelector("#game")?.outerHTML.slice(0,1200)||null,
      loaderClass:document.querySelector("#loader")?.className||null,
      frames:[...document.querySelectorAll("#game iframe, #game frame")].map(f=>({src:f.getAttribute("src"),currentSrc:f.src}))
    }));
    const directGameFrames = await Promise.all(directPage.frames().map(async f => {
      const item={url:f.url(),name:f.name()};
      try { item.state=await f.evaluate(()=>({
        title:document.title,readyState:document.readyState,
        canvases:[...document.querySelectorAll("canvas")].map(c=>({width:c.width,height:c.height,rect:(()=>{const r=c.getBoundingClientRect();return{width:r.width,height:r.height}})()})),
        crossOriginIsolated:window.crossOriginIsolated,sharedArrayBuffer:typeof SharedArrayBuffer==="function",
        text:(document.body?.innerText||"").slice(0,300)
      })); } catch(error){item.error=String(error);}
      return item;
    }));
    console.log("SNOKIDO DIRECT BASELINE", JSON.stringify({directBefore,directClick,directAfter,directGameFrames,directWgResponses}));
  } catch(error) {
    console.log("SNOKIDO DIRECT BASELINE ERROR", String(error), JSON.stringify(directWgResponses));
  } finally { await directPage.close(); }

  await page.close();
} catch (error) {
  console.error("LIVE SCRAMJET TEST FAILED:", error.stack || error.message);
  console.error("HTTP errors:", badResponses.join("\\n"));
  console.error("Failed requests:", failedRequests.join("\\n"));
  throw error;
} finally {
  await browser.close();
}
