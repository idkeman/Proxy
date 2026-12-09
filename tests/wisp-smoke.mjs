import assert from "node:assert/strict";

const endpoint = "wss://dkwmkvruzebnqlmvwzhy.supabase.co/functions/v1/proxy-wisp/";
const ws = new WebSocket(endpoint);
ws.binaryType = "arraybuffer";

const timeout = setTimeout(() => {
  console.error("Timed out waiting for Wisp ordered TCP response and flow-control credit");
  ws.close();
  process.exitCode = 1;
}, 25000);

let handshakeComplete = false;
let rejectedStreamCleaned = false;
let flowControlReceived = false;
let succeeded = false;
let response = new Uint8Array(0);
const request = new TextEncoder().encode(
  "GET / HTTP/1.1\r\nHost: example.com\r\nX-Flow-Test: " +
  "a".repeat(220) +
  "\r\nConnection: close\r\n\r\n"
);
const firstWindow = 127;
let nextByte = 0;

ws.addEventListener("open", () => console.log("Wisp WebSocket connected."));
ws.addEventListener("error", () => {
  console.error("Wisp WebSocket connection failed.");
  clearTimeout(timeout);
  process.exitCode = 1;
});
ws.addEventListener("close", () => {
  if (!succeeded && process.exitCode !== 1) {
    clearTimeout(timeout);
    console.error("Wisp WebSocket closed before the ordered TCP smoke test completed.");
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

  if (type === 3 && streamId === 0 && !handshakeComplete) {
    handshakeComplete = true;
    // First force a DNS failure, then reuse the same stream ID. This catches
    // failed CONNECT paths that forget to remove the dead stream from the map.
    ws.send(makeConnect(1, "this-host-must-not-exist.invalid"));
    return;
  }

  if (type === 4 && streamId === 1 && !rejectedStreamCleaned) {
    assert.equal(packet.byteLength, 6, "Wisp CLOSE payload must be exactly one byte");
    rejectedStreamCleaned = true;
    ws.send(makeConnect(1, "example.com"));

    // Send exactly the advertised initial window, one byte per packet.
    // Splitting the HTTP request this way verifies FIFO ordering through the
    // relay's asynchronous TCP connection setup and serialized write queue.
    for (let i = 0; i < firstWindow && nextByte < request.length; i++, nextByte++) {
      ws.send(makeFrame(2, 1, request.subarray(nextByte, nextByte + 1)));
    }
    return;
  }

  if (type === 4 && streamId === 1) {
    clearTimeout(timeout);
    console.error("Wisp TCP connect or stream was rejected after stream ID reuse.");
    ws.close();
    process.exitCode = 1;
    return;
  }

  if (type === 3 && streamId === 1 && !flowControlReceived) {
    flowControlReceived = true;
    // The relay must replenish the stream's credit after consuming the first
    // 127 packets. Send the rest only after receiving that credit.
    while (nextByte < request.length) {
      ws.send(makeFrame(2, 1, request.subarray(nextByte, nextByte + 1)));
      nextByte++;
    }
    return;
  }

  if (type === 2 && streamId === 1) {
    response = concat(response, packet.subarray(5));
    const text = new TextDecoder("latin1").decode(response);
    if (text.includes("HTTP/1.")) {
      try {
        assert.match(text, /HTTP\/1\.[01] \d{3}/);
        assert.equal(rejectedStreamCleaned, true, "failed CONNECT must release its stream ID");
        assert.equal(flowControlReceived, true, "relay must replenish flow-control credit");
        assert.equal(nextByte, request.length, "all request bytes must be sent in order");
        succeeded = true;
        console.log("Wisp ordered TCP + flow-control smoke test passed:", text.split("\r\n")[0]);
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

function makeConnect(id, hostname) {
  const host = new TextEncoder().encode(hostname);
  const payload = new Uint8Array(3 + host.length);
  const view = new DataView(payload.buffer);
  view.setUint8(0, 1);
  view.setUint16(1, 80, true);
  payload.set(host, 3);
  return makeFrame(1, id, payload);
}

function makeFrame(type, id, payload = new Uint8Array()) {
  const out = new Uint8Array(5 + payload.length);
  const view = new DataView(out.buffer);
  view.setUint8(0, type);
  view.setUint32(1, id, true);
  out.set(payload, 5);
  return out;
}

function concat(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}
