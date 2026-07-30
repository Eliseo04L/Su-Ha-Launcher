const net = require("net");
const crypto = require("crypto");

const HOST = "127.0.0.1";
const PROTOCOL_VERSION = 1;
const MAX_MESSAGE_BYTES = 16 * 1024;
const TELEMETRY_FRESH_MS = 15000;

let server = null;
let startPromise = null;
let endpoint = null;
let lastTelemetryAt = 0;
let telemetryHandler = () => {};

function normalizeTelemetry(message) {
  if (!message || message.type !== "player_state") return null;

  const mode = String(message.mode || "").toLowerCase();
  if (!["menu", "singleplayer", "server"].includes(mode)) return null;

  const parsedLevel = Number(message.xpLevel);
  return {
    version: String(message.version || "1.20.1").slice(0, 32),
    mode,
    dimension: String(message.dimension || "").slice(0, 128),
    xpLevel: Number.isFinite(parsedLevel) ? Math.max(0, Math.floor(parsedLevel)) : 0,
    serverName: String(message.serverName || "").slice(0, 128)
  };
}

function tokenMatches(receivedToken) {
  if (!endpoint || typeof receivedToken !== "string") return false;
  const expected = Buffer.from(endpoint.token, "utf8");
  const received = Buffer.from(receivedToken, "utf8");
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}

function handleLine(line, socket) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    socket.write('{"type":"error","error":"invalid_json"}\n');
    return;
  }

  if (message.protocol !== PROTOCOL_VERSION) {
    socket.write('{"type":"error","error":"unsupported_protocol"}\n');
    return;
  }
  if (!tokenMatches(message.token)) {
    socket.write('{"type":"error","error":"unauthorized"}\n');
    return;
  }

  const telemetry = normalizeTelemetry(message);
  if (!telemetry) {
    socket.write('{"type":"error","error":"invalid_message"}\n');
    return;
  }

  lastTelemetryAt = Date.now();
  telemetryHandler(telemetry);
  socket.write('{"type":"ack","protocol":1}\n');
}

function handleConnection(socket) {
  socket.setEncoding("utf8");
  socket.setNoDelay(true);
  let buffer = "";

  socket.on("data", chunk => {
    buffer += chunk;
    if (Buffer.byteLength(buffer, "utf8") > MAX_MESSAGE_BYTES) {
      socket.destroy(new Error("RPC bridge message is too large"));
      return;
    }

    let newlineIndex;
    while ((newlineIndex = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = buffer.slice(newlineIndex + 1);
      if (line) handleLine(line, socket);
    }
  });

  socket.on("error", err => {
    if (err.code !== "ECONNRESET") console.warn("Conexion del RPC bridge cerrada:", err.message);
  });
}

function startRpcBridge(onTelemetry) {
  if (typeof onTelemetry === "function") telemetryHandler = onTelemetry;
  if (endpoint) return Promise.resolve(endpoint);
  if (startPromise) return startPromise;

  startPromise = new Promise((resolve, reject) => {
    server = net.createServer(handleConnection);
    server.once("error", err => {
      startPromise = null;
      server = null;
      reject(err);
    });
    server.listen(0, HOST, () => {
      const address = server.address();
      endpoint = {
        host: HOST,
        port: address.port,
        token: crypto.randomBytes(24).toString("hex"),
        protocol: PROTOCOL_VERSION
      };
      console.log(`RPC bridge local listo en ${HOST}:${endpoint.port}`);
      resolve(endpoint);
    });
  });

  return startPromise;
}

function getRpcBridgeJvmArgs() {
  if (!endpoint) return [];
  return [
    `-Dsuha.rpc.host=${endpoint.host}`,
    `-Dsuha.rpc.port=${endpoint.port}`,
    `-Dsuha.rpc.token=${endpoint.token}`,
    `-Dsuha.rpc.protocol=${endpoint.protocol}`
  ];
}

function hasRecentMinecraftTelemetry() {
  return Date.now() - lastTelemetryAt <= TELEMETRY_FRESH_MS;
}

function stopRpcBridge() {
  endpoint = null;
  startPromise = null;
  lastTelemetryAt = 0;
  if (server) server.close();
  server = null;
}

module.exports = {
  startRpcBridge,
  getRpcBridgeJvmArgs,
  hasRecentMinecraftTelemetry,
  stopRpcBridge
};
