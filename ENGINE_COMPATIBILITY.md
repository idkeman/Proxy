# Proxy engine

This repository uses **Scramjet 2.1.0 only**.

| Component | Pinned version | Purpose |
| --- | --- | --- |
| `@mercuryworkshop/scramjet` | `2.1.0` | Browser proxy engine and WASM rewriter |
| `@mercuryworkshop/scramjet-controller` | `0.1.0` | Page/controller and service-worker routing |
| `@mercuryworkshop/epoxy-transport` | `3.0.2` | Encrypted Wisp transport |
| `@mercuryworkshop/proxy-transports` | `1.0.2` | Transport interface used by Scramjet |

## Request path

1. The homepage loads the Scramjet core and matching controller API.
2. The page registers the project-scoped `sw.js`.
3. The worker imports the matching Scramjet 2.1.0 controller worker bundle.
4. The page initializes Epoxy with the configured Supabase Wisp URL.
5. The Scramjet controller creates a managed frame and routes navigations through that frame.
6. Epoxy carries HTTPS and WebSocket traffic through the Supabase Wisp endpoint.

## Deployment rules

- Keep the Scramjet core and controller versions on the same stable release line.
- Keep Epoxy on the compatible 3.x transport line.
- Do not add Ultraviolet, Bare-Mux, or a second browser proxy engine.
- Do not load a second service worker under a nested path.
- Keep all runtime URLs below the GitHub Pages project base path `/Proxy/`.

## Verification

The CI workflow verifies the exact package versions, checks the runtime files assembled for Pages, initializes the deployed controller in Chromium, and navigates to a controlled HTTPS test page through the deployed Wisp endpoint.

Rammerhead and Ultraviolet are not configured or supported by this repository.
