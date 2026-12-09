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
    event.respondWith((async () => {
      const response = await self.$scramjetController.route(event);

      // The proxy shell is cross-origin isolated, but proxied top-level
      // documents live inside its managed iframe. They also need COEP or
      // threaded/WebAssembly games can remain stuck during engine startup.
      // Add the header only to successful proxied document navigations;
      // leave subresources, redirects, and error responses untouched.
      if (
        event.request.mode === "navigate" &&
        response &&
        response.status >= 200 &&
        response.status < 300
      ) {
        const headers = new Headers(response.headers);
        headers.set("Cross-Origin-Embedder-Policy", "credentialless");
        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers
        });
      }

      return response;
    })());
    return;
  }

  // GitHub Pages cannot configure response headers. Add isolation headers
  // to the proxy shell's own navigation so SharedArrayBuffer and threaded
  // WebAssembly work in proxied games. credentialless avoids blocking
  // ordinary third-party no-CORS assets in the shell.
  const requestUrl = new URL(event.request.url);
  const scopePath = new URL(self.registration.scope).pathname;
  const isShellNavigation =
    event.request.mode === "navigate" &&
    requestUrl.origin === self.location.origin &&
    (requestUrl.pathname === scopePath || requestUrl.pathname === scopePath + "index.html");

  if (isShellNavigation) {
    event.respondWith((async () => {
      const response = await fetch(event.request);
      if (!response.ok) return response;
      const headers = new Headers(response.headers);
      headers.set("Cross-Origin-Opener-Policy", "same-origin");
      headers.set("Cross-Origin-Embedder-Policy", "credentialless");
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers
      });
    })());
  }
});
