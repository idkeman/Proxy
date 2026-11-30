/* Scramjet 2.x service worker. Keep this file at the repository root so
   its scope covers the GitHub Pages project path. */

// Resolve the runtime bundle relative to this worker. Keep the import inside
// /Proxy/ on GitHub Pages. Do not store this in a top-level const: imported
// classic scripts share the worker's global lexical scope and can collide.
try {
  importScripts(new URL(
    "./scramjet-runtime/controller/controller.sw.js?v=3.1.2",
    self.location.href
  ).href);
} catch (error) {
  console.error("[Proxy] Failed to load Scramjet service-worker bundle.", error);
  throw error;
}

if (!self.$scramjetController) {
  throw new Error("Scramjet service-worker bundle loaded but did not expose $scramjetController.");
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", event => {
  if (self.$scramjetController.shouldRoute(event)) {
    event.respondWith(self.$scramjetController.route(event));
  }
});
