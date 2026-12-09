const PACKET = { CONNECT: 1, DATA: 2, CONTINUE: 3, CLOSE: 4 };

function parseFrame(data: Uint8Array) {
  if (data.byteLength < 5) throw new Error("Short Wisp frame");
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return { type: view.getUint8(0), streamID: view.getUint32(1, true), payload: data.slice(5) };
}
function makeFrame(type: number, id: number, payload = new Uint8Array()) {
  const out = new Uint8Array(5 + payload.byteLength);
  const view = new DataView(out.buffer);
  view.setUint8(0, type);
  view.setUint32(1, id, true);
  out.set(payload, 5);
  return out;
}
function makeClose(id: number, reason = 1) {
  return makeFrame(PACKET.CLOSE, id, new Uint8Array([reason]));
}
function makeContinue(id: number, queue: number) {
  const payload = new Uint8Array(4);
  new DataView(payload.buffer).setUint32(0, queue, true);
  return makeFrame(PACKET.CONTINUE, id, payload);
}
function isPublicIPv4(ip: string) {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a,b,c] = p;
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && ((b === 0 && (c === 0 || c === 2)) || b === 168 || (b === 88 && c === 99)) ) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113));
}
async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      })
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
async function connectWithTimeout(hostname: string, port: number) {
  const connecting = Deno.connect({ hostname, port });
  try {
    return await withTimeout(connecting, 10000, 'TCP connection timed out');
  } catch (error) {
    void connecting.then(conn => conn.close()).catch(() => {});
    throw error;
  }
}
async function resolvePublicIPv4(host: string) {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    const parts = host.split(".");
    if (parts.some(part => String(Number(part)) !== part)) {
      throw new Error("Non-canonical IPv4 address blocked");
    }
    if (!isPublicIPv4(host)) throw new Error("Private or reserved address blocked");
    return parts.map(Number).join(".");
  }
  const normalizedHost = host.endsWith(".") ? host.slice(0, -1) : host;
  if (!normalizedHost || normalizedHost.length > 253 ||
      /^[0-9.]+$/.test(normalizedHost) ||
      !/^[a-z0-9.-]+$/i.test(normalizedHost) ||
      normalizedHost.split(".").some(label =>
        !label || label.length > 63 || label.startsWith("-") || label.endsWith("-")
      ) ||
      normalizedHost === "localhost" || normalizedHost.endsWith(".localhost") ||
      normalizedHost.endsWith(".local") || normalizedHost.endsWith(".internal")) {
    throw new Error("Invalid or local hostname blocked");
  }
  const answers = await withTimeout(
    Deno.resolveDns(normalizedHost + ".", "A"),
    8000,
    'DNS lookup timed out'
  );
  const ip = answers.find(isPublicIPv4);
  if (!ip) throw new Error("No public IPv4 address available");
  return ip;
}
async function writeAll(conn: Deno.Conn, bytes: Uint8Array) {
  let offset = 0;
  while (offset < bytes.length) {
    const written = await conn.write(bytes.subarray(offset));
    if (written <= 0) throw new Error("TCP write failed");
    offset += written;
  }
}

Deno.serve((req: Request) => {
  const url = new URL(req.url);
  const healthHeaders = {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, HEAD, OPTIONS",
    "access-control-allow-headers": "content-type",
    "cache-control": "no-store"
  };
  if (req.method === "OPTIONS" && url.pathname.endsWith("/healthz")) {
    return new Response(null, { status: 204, headers: healthHeaders });
  }
  if (url.pathname.endsWith("/healthz")) {
    if (url.searchParams.get("tcp") === "1") {
      return (async () => {
        const started = performance.now();
        try {
          const ip = await resolvePublicIPv4("example.com");
          const conn = await connectWithTimeout(ip, 80);
          conn.close();
          return Response.json({
            status: "ok",
            outboundTcp: true,
            latencyMs: Math.round(performance.now() - started)
          }, { headers: healthHeaders });
        } catch (error) {
          return Response.json({
            status: "degraded",
            outboundTcp: false,
            latencyMs: Math.round(performance.now() - started),
            error: String(error)
          }, { status: 503, headers: healthHeaders });
        }
      })();
    }
    return Response.json({ status: "ok", transport: "wisp-tcp" }, { headers: healthHeaders });
  }
  if (!(req.headers.get("upgrade") || "").toLowerCase().includes("websocket")) {
    return new Response("Wisp WebSocket endpoint", { status: 426, headers: { "Upgrade": "websocket" } });
  }

  const { socket: ws, response } = Deno.upgradeWebSocket(req);
  const connections = new Map<number, {
    conn: Deno.Conn | null;
    writes: number;
    closed: boolean;
    pending: Uint8Array[];
    pendingBytes: number;
    writeChain: Promise<void>;
  }>();
  const MAX_STREAMS = 192;
  const MAX_TOTAL_QUEUED_BYTES = 8 * 1024 * 1024;
  const OUTBOUND_HIGH_WATER_BYTES = 512 * 1024;
  let queuedBytesTotal = 0;
  let outboundChain = Promise.resolve();
  let shuttingDown = false;

  // Supabase requires an unresolved waitUntil promise for the lifetime of an
  // upgraded WebSocket, otherwise an Edge Function worker may be retired early.
  let resolveSocketClosed!: () => void;
  const socketClosed = new Promise<void>(resolve => {
    resolveSocketClosed = resolve;
  });
  (globalThis as any).EdgeRuntime?.waitUntil?.(socketClosed);

  function sendFrame(frame: Uint8Array): Promise<void> {
    const send = outboundChain.then(async () => {
      while (
        ws.readyState === WebSocket.OPEN &&
        ws.bufferedAmount > OUTBOUND_HIGH_WATER_BYTES
      ) {
        await new Promise(resolve => setTimeout(resolve, 8));
      }
      if (ws.readyState !== WebSocket.OPEN) {
        throw new Error("Wisp WebSocket is no longer open");
      }
      ws.send(frame);
    });
    outboundChain = send.catch(error => {
      console.error("Wisp outbound queue failed:", String(error));
      if (ws.readyState === WebSocket.OPEN) {
        try { ws.close(1013, "Wisp outbound queue overloaded"); } catch {}
      }
    });
    return send;
  }

  const closeStream = (id: number, reason = 2, notify = true) => {
    const stream = connections.get(id);
    if (!stream) return;
    connections.delete(id);
    stream.closed = true;
    stream.pending.length = 0;
    queuedBytesTotal = Math.max(0, queuedBytesTotal - stream.pendingBytes);
    stream.pendingBytes = 0;
    try { stream.conn?.close(); } catch {}
    if (notify && ws.readyState === WebSocket.OPEN) {
      void sendFrame(makeClose(id, reason)).catch(() => {});
    }
  };

  const queueWrite = (id: number, stream: {
    conn: Deno.Conn | null;
    writes: number;
    closed: boolean;
    pending: Uint8Array[];
    pendingBytes: number;
    writeChain: Promise<void>;
  }, payload: Uint8Array) => {
    stream.writeChain = stream.writeChain.then(async () => {
      if (stream.closed || !stream.conn) return;
      await writeAll(stream.conn, payload);
      if (stream.closed) return;
      stream.pendingBytes = Math.max(0, stream.pendingBytes - payload.byteLength);
      queuedBytesTotal = Math.max(0, queuedBytesTotal - payload.byteLength);
      stream.writes++;
      if (stream.writes >= 127) {
        stream.writes = 0;
        if (ws.readyState === WebSocket.OPEN) {
          void sendFrame(makeContinue(id, 127)).catch(() => {});
        }
      }
    }).catch((error) => {
      console.error("TCP write failed:", String(error));
      closeStream(id, 3, true);
    });
  };

  ws.binaryType = "arraybuffer";
  ws.onopen = () => {
    void sendFrame(makeContinue(0, 127)).catch(() => {});
  };
  ws.onmessage = async (event) => {
    try {
      let bytes: Uint8Array;
      if (event.data instanceof ArrayBuffer) bytes = new Uint8Array(event.data);
      else if (event.data instanceof Blob) bytes = new Uint8Array(await event.data.arrayBuffer());
      else throw new Error("Wisp expects binary frames");
      await handleFrame(parseFrame(bytes));
    } catch (error) {
      console.error("Wisp frame error:", String(error));
      try { ws.close(1003, "Invalid Wisp frame"); } catch {}
    }
  };

  async function handleFrame(frame: { type: number; streamID: number; payload: Uint8Array }) {
    if (frame.type === PACKET.CONNECT) {
      if (connections.has(frame.streamID) || frame.payload.length < 4 || connections.size >= MAX_STREAMS) {
        void sendFrame(makeClose(frame.streamID, 1)).catch(() => {});
        return;
      }
      const view = new DataView(frame.payload.buffer, frame.payload.byteOffset, frame.payload.byteLength);
      const streamType = view.getUint8(0);
      const port = view.getUint16(1, true);
      const host = new TextDecoder().decode(frame.payload.subarray(3));
      // Permit standard HTTP(S) and widely used alternate HTTP/WebSocket
      // ports used by game backends. Public-IP validation still applies.
      const allowedWebPorts = new Set([
        // Standard web traffic.
        80, 443,
        // Common alternate HTTP/HTTPS ports used by CDNs and game hosts.
        2052, 2053, 2082, 2083, 2086, 2087, 2095, 2096,
        3000, 3001, 3002, 4000, 5000, 5173, 7000, 7001,
        8000, 8001, 8080, 8081, 8088, 8443, 8880, 8888,
        9000, 9001, 9443, 10000
      ]);
      if (streamType !== 1 || !allowedWebPorts.has(port)) {
        void sendFrame(makeClose(frame.streamID, 1)).catch(() => {});
        return;
      }
      try {
        const stream = {
          conn: null as Deno.Conn | null,
          writes: 0,
          closed: false,
          pending: [] as Uint8Array[],
          pendingBytes: 0,
          writeChain: Promise.resolve()
        };
        connections.set(frame.streamID, stream);
        const ip = await resolvePublicIPv4(host);
        const conn = await connectWithTimeout(ip, port);
        if (stream.closed || !connections.has(frame.streamID)) { conn.close(); return; }
        stream.conn = conn;
        for (const queued of stream.pending.splice(0)) queueWrite(frame.streamID, stream, queued);
        (async () => {
          const buffer = new Uint8Array(16 * 1024);
          try {
            while (!stream.closed && !shuttingDown) {
              const n = await conn.read(buffer);
              if (n === null) break;
              if (ws.readyState !== WebSocket.OPEN) break;
              await sendFrame(makeFrame(PACKET.DATA, frame.streamID, buffer.slice(0, n)));
            }
          } catch (error) {
            // Closing a stream or its parent WebSocket interrupts conn.read()
            // by design. Avoid reporting those expected cancellations as
            // transport failures; retain logs for unexpected read errors.
            if (!stream.closed && !shuttingDown) {
              console.error("TCP read failed:", String(error));
            }
          } finally {
            if (connections.has(frame.streamID)) closeStream(frame.streamID, 2, true);
          }
        })();
      } catch (error) {
        console.warn("TCP connect rejected:", host, port, String(error));
        closeStream(frame.streamID, 1, true);
      }
      return;
    }
    if (frame.type === PACKET.DATA) {
      const stream = connections.get(frame.streamID);
      if (!stream || stream.closed) return;
      const maxQueuedBytes = stream.conn ? 1024 * 1024 : 65536;
      if (
        stream.pendingBytes + frame.payload.byteLength > maxQueuedBytes ||
        queuedBytesTotal + frame.payload.byteLength > MAX_TOTAL_QUEUED_BYTES
      ) {
        closeStream(frame.streamID, 1, true);
        return;
      }
      stream.pendingBytes += frame.payload.byteLength;
      queuedBytesTotal += frame.payload.byteLength;
      if (!stream.conn) {
        stream.pending.push(frame.payload);
        return;
      }
      queueWrite(frame.streamID, stream, frame.payload);
      return;
    }
    if (frame.type === PACKET.CLOSE) closeStream(frame.streamID, 2, false);
  }

  ws.onclose = () => {
    shuttingDown = true;
    resolveSocketClosed();
    for (const id of [...connections.keys()]) closeStream(id, 2, false);
  };
  ws.onerror = () => {
    shuttingDown = true;
    resolveSocketClosed();
    for (const id of [...connections.keys()]) closeStream(id, 1, false);
  };
  return response;
});
