import assert from "node:assert/strict";
import fs from "node:fs";

const config = fs.readFileSync("wisp.txt", "utf8");
const match = config.match(/^\s*WISP URL:\s*(\S+)/im);
assert.ok(match, "wisp.txt must define a primary Wisp URL");
const endpoint = match[1].trim();
const url = new URL(endpoint);
assert.equal(url.protocol, "wss:", "GitHub Pages requires a secure Wisp endpoint");

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const STREAMS = 16;
const CONNECT_TIMEOUT_MS = 12000;
const streamResults = new Map();
const startedAt = performance.now();

function makeFrame(type, id, payload = new Uint8Array()) {
  const frame = new Uint8Array(5 + payload.byteLength);
  const view = new DataView(frame.buffer);
  view.setUint8(0, type);
  view.setUint32(1, id, true);
  frame.set(payload, 5);
  return frame;
}

function parseFrame(data) {
  const bytes = data instanceof ArrayBuffer
    ? new Uint8Array(data)
    : ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : null;
  if (!bytes || bytes.byteLength < 5) throw new Error("Invalid Wisp response frame");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { type: view.getUint8(0), id: view.getUint32(1, true), payload: bytes.subarray(5) };
}

function waitForOpen(socket) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Wisp WebSocket open timed out")), CONNECT_TIMEOUT_MS);
    socket.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener("error", () => { clearTimeout(timer); reject(new Error("Wisp WebSocket failed to open")); }, { once: true });
  });
}

const socket = new WebSocket(endpoint);
socket.binaryType = "arraybuffer";

try {
  await waitForOpen(socket);
  const completed = new Map();
  const latencies = [];
  let resolveAll;
  const allDone = new Promise(resolve => { resolveAll = resolve; });
  const timeout = setTimeout(() => {
    resolveAll(new Error("Timed out waiting for " + [...streamResults.keys()].filter(id => !completed.has(id)).length + " Wisp streams"));
  }, CONNECT_TIMEOUT_MS);

  socket.addEventListener("message", event => {
    try {
      const packet = parseFrame(event.data);
      if (packet.type !== 2) return;
      const current = completed.get(packet.id);
      if (current) return;
      const body = decoder.decode(packet.payload);
      streamResults.set(packet.id, (streamResults.get(packet.id) || "") + body);
      const received = streamResults.get(packet.id);
      if (received.includes("\r\n\r\n")) {
        if (!/^HTTP\/\d(?:\.\d)?\s+\d{3}/.test(received)) {
          resolveAll(new Error("Stream " + packet.id + " returned an invalid HTTP response"));
          return;
        }
        completed.set(packet.id, true);
        latencies.push(performance.now() - startedAt);
        try { socket.send(makeFrame(4, packet.id)); } catch {}
        if (completed.size === STREAMS) resolveAll(null);
      }
    } catch (error) {
      resolveAll(error);
    }
  });

  const host = encoder.encode("example.com");
  const request = encoder.encode("GET / HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\nUser-Agent: Proxy-Wisp-Stress-Test/1.0\r\n\r\n");
  for (let id = 1; id <= STREAMS; id++) {
    const connect = new Uint8Array(3 + host.length);
    connect[0] = 1;
    new DataView(connect.buffer).setUint16(1, 80, true);
    connect.set(host, 3);
    socket.send(makeFrame(1, id, connect));
    socket.send(makeFrame(2, id, request));
  }

  const result = await allDone;
  clearTimeout(timeout);
  if (result) throw result;
  assert.equal(completed.size, STREAMS, "all concurrent Wisp streams should receive HTTP responses");
  latencies.sort((a, b) => a - b);
  const elapsed = Math.round(performance.now() - startedAt);
  const median = Math.round(latencies[Math.floor(latencies.length / 2)] || elapsed);
  console.log("[Wisp stress] " + STREAMS + "/" + STREAMS + " concurrent TCP streams passed.");
  console.log("[Wisp stress] total=" + elapsed + "ms median-first-response=" + median + "ms.");
} finally {
  try { socket.close(1000, "stress test complete"); } catch {}
}
