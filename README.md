# Proxy

A static browser proxy powered by **Scramjet 2.1.0** and the Epoxy/Wisp transport.

## Live site

https://idkeman.github.io/Proxy/

## Architecture

- **Proxy engine:** Scramjet 2.1.0
- **Controller:** `@mercuryworkshop/scramjet-controller@0.1.0`
- **Transport:** `@mercuryworkshop/epoxy-transport@3.0.2`
- **Wisp endpoint:** `wss://dkwmkvruzebnqlmvwzhy.supabase.co/functions/v1/proxy-wisp/`
- **Static hosting:** GitHub Pages

This repository uses one proxy engine: Scramjet. The controller and Epoxy packages are pinned to the matching stable release family. Ultraviolet, Bare-Mux, and Libcurl are not part of the active proxy path.

## How deployment works

The GitHub Actions Pages workflow installs the exact Scramjet runtime packages, copies their browser bundles into `scramjet-runtime/`, commits those generated assets so both GitHub Pages deployment paths can serve them, and deploys the static site. The Scramjet core, controller API, controller service worker, WASM file, and Epoxy module are all served from this repository under the `/Proxy/` project path.

The Wisp endpoint is a separate Supabase Edge Function. GitHub Pages hosts the frontend and runtime assets; Supabase provides the WebSocket/TCP transport.

## Local testing

Requires Node.js 22 or newer.

```sh
npm start
```

Then open http://localhost:8080/.

The local server only serves static files. It uses the same Scramjet frontend and Supabase Wisp endpoint as the deployed site.

## Troubleshooting

- The homepage should show **Ready** after Scramjet initializes.
- If it reports a service-worker error, check the GitHub Actions validation run and confirm the deployed runtime version file at `scramjet-runtime/versions.txt`.
- The Wisp health endpoint is:
  https://dkwmkvruzebnqlmvwzhy.supabase.co/functions/v1/proxy-wisp/healthz

This proxy is not an anonymity guarantee. Do not enter sensitive credentials.

## Upstream

- Scramjet: https://github.com/MercuryWorkshop/scramjet
- Scramjet 2.1.0 stable release: https://github.com/MercuryWorkshop/scramjet/releases/tag/v2.1.0
- Epoxy transport: https://github.com/MercuryWorkshop/epoxy-transport

## Licensing

Scramjet and Epoxy Transport are AGPL-3.0-only projects. Review their upstream licenses before redistributing or modifying the bundled runtime.
