const assert = require("assert");
const net = require("net");
const {
  startRpcBridge,
  getRpcBridgeJvmArgs,
  stopRpcBridge
} = require("../rpc-bridge");

async function run() {
  let received = null;
  const endpoint = await startRpcBridge(telemetry => {
    received = telemetry;
  });

  const args = getRpcBridgeJvmArgs();
  assert(args.some(value => value === `-Dsuha.rpc.port=${endpoint.port}`));
  assert(args.some(value => value === `-Dsuha.rpc.token=${endpoint.token}`));

  const response = await new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: endpoint.host, port: endpoint.port });
    let output = "";
    socket.setEncoding("utf8");
    socket.on("connect", () => {
      socket.write(`${JSON.stringify({
        protocol: 1,
        token: endpoint.token,
        type: "player_state",
        version: "1.20.1",
        mode: "singleplayer",
        dimension: "minecraft:the_nether",
        xpLevel: 27
      })}\n`);
    });
    socket.on("data", chunk => {
      output += chunk;
      if (output.includes("\n")) socket.end();
    });
    socket.on("end", () => resolve(output.trim()));
    socket.on("error", reject);
  });

  assert.deepStrictEqual(received, {
    version: "1.20.1",
    mode: "singleplayer",
    dimension: "minecraft:the_nether",
    xpLevel: 27,
    serverName: ""
  });
  assert.strictEqual(JSON.parse(response).type, "ack");
  stopRpcBridge();
  console.log("RPC bridge: prueba completada correctamente");
}

run().catch(err => {
  stopRpcBridge();
  console.error(err);
  process.exitCode = 1;
});
