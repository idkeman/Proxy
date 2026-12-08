/* Scramjet 2.1.0 service worker entry point.
   The controller worker owns Scramjet's routing state and lifecycle. */

try {
  importScripts("./scramjet-runtime/controller/controller.sw.js?v=2.1.0");
} catch (error) {
  console.error("[Proxy] Could not load the Scramjet 2.1.0 controller worker.", error);
  throw error;
}

if (
  !self.$scramjetController ||
  typeof self.$scramjetController.shouldRoute !== "function" ||
  typeof self.$scramjetController.route !== "function"
) {
  throw new Error("Scramjet 2.1.0 controller worker loaded without its routing API.");
}

self.addEventListener("fetch", (event) => {
  if (self.$scramjetController.shouldRoute(event)) {
    event.respondWith(self.$scramjetController.route(event));
  }
});
