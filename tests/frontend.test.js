"use strict";

import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync("index.html", "utf8");
const inlineScripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
  .map((match) => match[1])
  .filter((source) => source.trim());

assert.equal(inlineScripts.length, 2, "keep the proxy initialization and shared-preset sync scripts");
assert.match(inlineScripts[1], /shared_website_presets/, "include the shared preset client");
assert.match(inlineScripts[1], /postgres_changes/, "listen for changes from the other site");
assert.match(inlineScripts[1], /const activeIds = new Set/, "reconcile the shared preset list against active database records");
assert.match(inlineScripts[1], /option\.dataset\.sharedWebsiteId && !activeIds\.has\(sharedId\)/, "remove deleted or deactivated shared presets");
assert.match(inlineScripts[1], /Preserve built-in presets/, "do not remove built-in options when shared records are deleted");
assert.match(inlineScripts[1], /added_from: "proxy"/, "new Proxy entries should be written to the shared list");
assert.match(html, /id="searchbar"/, "keep exactly one destination input");
assert.match(html, /id="preset-select"/, "keep the preset selector");
assert.equal(html.includes('id="engine-select"'), false, "the homepage must not offer alternate engines");
assert.equal(html.includes("Ultraviolet"), false, "the active homepage must be Scramjet-only");
assert.equal(html.includes("LibcurlTransport"), false, "use the single Epoxy transport implementation");
assert.equal((html.match(/<input[^>]+type="text"/gi) || []).length, 2,
  "the only text inputs should be the destination bar and hidden WISP settings input");
assert.equal(html.includes('id="server-input"'), false, "do not add a second visible backend input");
assert.equal(html.includes("onrender.com"), false, "do not depend on Render");
assert.match(inlineScripts[0], /function toUrl\(raw\)/, "URL normalization should remain in place");
assert.match(inlineScripts[0], /https:\/\/duckduckgo\.com\//, "non-URL text should remain searchable");
assert.match(inlineScripts[0], /bar\.value = destination/, "normalize the actual destination input");
assert.match(inlineScripts[0], /searchForm\.requestSubmit\(\)/, "presets should use the same form submission path");
assert.match(inlineScripts[0], /await controller\.wait\(\)/, "initialize the Scramjet 2.1.0 controller before navigation");

console.log("Frontend tests passed: Scramjet-only navigation, presets, and shared-list synchronization.");
