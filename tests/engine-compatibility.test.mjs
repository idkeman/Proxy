"use strict";

import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync("index.html", "utf8");
const worker = fs.readFileSync("sw.js", "utf8");
const pagesWorkflow = fs.readFileSync(".github/workflows/pages.yml", "utf8");
const packageJson = JSON.parse(fs.readFileSync("package.json", "utf8"));
const wisp = fs.readFileSync("supabase/functions/proxy-wisp/index.ts", "utf8");

assert.match(html, /id="searchbar"/, "keep the single destination bar");
assert.match(html, /id="preset-select"/, "keep the preset selector");
assert.match(html, /scramjet-runtime\/scramjet\/scramjet\.js\?v=2\.1\.0/, "load Scramjet 2.1.0 core");
assert.match(html, /scramjet-runtime\/controller\/controller\.api\.js\?v=2\.1\.0/, "load the matching 2.1.0 controller API");
assert.match(html, /scramjet-runtime\/epoxy\/index\.mjs/, "load the current Epoxy transport module");
assert.match(html, /await transport\.init\(\)/, "initialize Epoxy before handing it to Scramjet");
assert.match(html, /function getWispCandidates\(\)/, "support Achroma-style Wisp URL overrides and relay fallback");
assert.match(html, /controller\.transport !== transport/, "verify the controller is using the initialized Epoxy transport");
assert.match(html, /transport\.ready !== true \|\| !transport\.client/, "verify the Epoxy client is actually initialized");
assert.match(html, /No configured Wisp relay could be initialized/, "report failure only after all configured Wisp candidates fail");
assert.match(html, /Secure pages require a wss:\/\/ relay URL/, "reject insecure WebSocket relays on HTTPS Pages");
assert.match(html, /await controller\.wait\(\)/, "wait for the Scramjet 2.1.0 controller handshake");
assert.match(html, /controller\.createFrame\(frame\)/, "create a managed Scramjet frame");
assert.match(html, /scramjetFrame\.go\(destinationUrl\)/, "navigate through the Scramjet 2.1 frame API");
assert.match(html, /prefix: BASE \+ .~\/sj\//, "keep virtual URLs inside the GitHub Pages project path");
assert.match(html, /scramjetPath: BASE \+ .scramjet-runtime\/scramjet\/scramjet\.js/, "resolve the core below the project path");
assert.match(html, /injectPath: BASE \+ .scramjet-runtime\/controller\/controller\.inject\.js/, "resolve the injection bundle below the project path");
assert.match(html, /wasmPath: BASE \+ .scramjet-runtime\/scramjet\/scramjet\.wasm/, "resolve WASM below the project path");
assert.equal(html.includes("Ultraviolet"), false, "the active homepage must not contain a second proxy engine");
assert.equal(html.includes("LibcurlTransport"), false, "use one transport implementation for this build");
assert.equal(html.includes("transport.txt"), false, "do not switch transports from fork config");
assert.match(worker, /controller\/controller\.sw\.js\?v=2\.1\.0/, "load the matching Scramjet 2.1.0 service worker");
assert.match(worker, /\$scramjetController\.shouldRoute/, "route through the Scramjet controller worker");
assert.match(worker, /\$scramjetController\.route/, "use the Scramjet controller request handler");
assert.match(pagesWorkflow, /@mercuryworkshop\/scramjet@2\.1\.0/, "pin the stable Scramjet core");
assert.match(pagesWorkflow, /@mercuryworkshop\/scramjet-controller@0\.1\.0/, "pin the matching controller release");
assert.match(pagesWorkflow, /@mercuryworkshop\/epoxy-transport@3\.0\.2/, "pin the matching current Epoxy transport");
assert.equal(pagesWorkflow.includes("@titaniumnetwork-dev/ultraviolet"), false, "the deployment must not install Ultraviolet");
assert.equal(packageJson.dependencies, undefined, "the local app must not pull in a second proxy engine");
assert.match(wisp, /Wisp WebSocket endpoint|Deno\.upgradeWebSocket/, "Supabase function remains a Wisp WebSocket service");
assert.match(wisp, /const queueWrite = \(/, "serialize writes per Wisp TCP stream");
assert.match(wisp, /writeChain = stream\.writeChain\.then/, "preserve FIFO ordering under concurrent WebSocket messages");
assert.match(wisp, /pendingBytes/, "bound queued TCP payload memory");
assert.match(wisp, /new Uint8Array\(\[reason\]\)/, "encode Wisp CLOSE with its one-byte payload");
assert.match(wisp, /closeStream\(frame\.streamID, 1, true\)/, "remove failed TCP CONNECT streams from the stream map");
assert.doesNotMatch(wisp, /await writeAll\(stream\.conn, frame\.payload\)/, "never write concurrent DATA frames directly to the TCP socket");

console.log("Scramjet 2.1.0-only checks passed: core, controller, Epoxy/Wisp transport, and project-scoped paths.");
