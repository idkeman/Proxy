import assert from "node:assert/strict";

const endpoint = "wss://dkwmkvruzebnqlmvwzhy.supabase.co/functions/v1/proxy-wisp/";
const ws = new WebSocket(endpoint);
ws.binaryType = "arraybuffer";

const timeout = setTimeout(() => {
  console.error("Timed out waiting for Wisp TCP response");
  ws.close();
  process.exitCode = 1;
}, 20000);

let connected = false;
let succeeded = false;
let response = new Uint8Array(0);

ws.addEventListener("open", () => console.log("Wisp WebSocket connected."));
ws.addEventListener("error", () => {
  console.error("Wisp WebSocket connection failed.");
  clearTimeout(timeout);
  process.exitCode = 1;
});
ws.addEventListener("close", () => {
  if (!succeeded && process.exitCode !== 1) {
    clearTimeout(timeout);
    console.error("Wisp WebSocket closed before the TCP smoke test completed.");
    process.exitCode = 1;
  }
});
ws.addEventListener("message", (event) => {
  const packet = new Uint8Array(event.data);
  if (packet.length < 5) return;
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  const type = view.getUint8(0);
  const streamId = view.getUint32(1, true);
  if (succeeded) return;

  if (type === 3 && streamId === 0 && !connected) {
    connected = true;
    const hostname = new TextEncoder().encode("example.com");
    const payload = new Uint8Array(3 + hostname.length);
    const payloadView = new DataView(payload.buffer);
    payloadView.setUint8(0, 1);
    payloadView.setUint16(1, 80, true);
    payload.set(hostname, 3);
    const header = new Uint8Array(5);
    const headerView = new DataView(header.buffer);
    headerView.setUint8(0, 1);
    headerView.setUint32(1, 1, true);
    ws.send(concat(header, payload));

    setTimeout(() => {
      const request = new TextEncoder().encode("GET / HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n");
      const dataHeader = new Uint8Array(5);
      const dataView = new DataView(dataHeader.buffer);
      dataView.setUint8(0, 2);
      dataView.setUint32(1, 1, true);
      ws.send(concat(dataHeader, request));
    }, 250);
    return;
  }

  if (streamId === 1 && type === 4) {
    clearTimeout(timeout);
    console.error("Wisp TCP connect was rejected.");
    ws.close();
    process.exitCode = 1;
    return;
  }

  if (streamId === 1 && type === 2) {
    response = concat(response, packet.subarray(5));
    const text = new TextDecoder("latin1").decode(response);
    if (text.includes("HTTP/1.")) {
      try {
        assert.match(text, /HTTP\/1\.[01] \d{3}/);
        succeeded = true;
        console.log("Wisp TCP smoke test passed:", text.split("\r\n")[0]);
        clearTimeout(timeout);
        ws.close();
      } catch (error) {
        console.error(error);
        clearTimeout(timeout);
        process.exitCode = 1;
        ws.close();
      }
    }
  }
});

function concat(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}
