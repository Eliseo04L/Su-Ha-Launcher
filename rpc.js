const RPC = require("discord-rpc");

const clientId = "1455614987413229639";
const publicServers = new Set(["TheSilentMaze.aternos.me"]);
const discordUrl = "https://discord.gg/f6c7awzvah";
const updatesUrl = "https://sites.google.com/view/su-ha-client/actualizaciones";
const startTimestamp = new Date();
const retryDelayMs = 15000;
const minUpdateGapMs = 2500;

RPC.register(clientId);

let rpc = null;
let ready = false;
let connecting = false;
let retryTimer = null;
let queuedActivity = null;
let lastActivityKey = "";
let lastSetAt = 0;
let activityTimer = null;

function createClient() {
  rpc = new RPC.Client({ transport: "ipc" });

  rpc.on("ready", () => {
    ready = true;
    connecting = false;
    lastActivityKey = "";
    console.log("Rich Presence activado");
    safeSetActivity(queuedActivity || buildLauncherActivity());
  });

  rpc.on("disconnected", () => {
    ready = false;
    scheduleReconnect();
  });

  rpc.on("error", err => {
    ready = false;
    console.log("Discord RPC error:", err.message || err);
    scheduleReconnect();
  });
}

function connect() {
  if (ready || connecting) return;
  connecting = true;
  if (!rpc) createClient();

  rpc.login({ clientId }).catch(err => {
    ready = false;
    connecting = false;
    console.log("Discord RPC no disponible:", err.message || err);
    scheduleReconnect();
  });
}

function scheduleReconnect() {
  if (retryTimer) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    rpc = null;
    connect();
  }, retryDelayMs);
}

function baseActivity() {
  return {
    startTimestamp,
    instance: false,
    buttons: [
      { label: "Unete a nuestro Discord", url: discordUrl },
      { label: "Actualizaciones del launcher", url: updatesUrl }
    ]
  };
}

function safeSetActivity(activity) {
  queuedActivity = activity;
  const activityKey = JSON.stringify(activity);
  const now = Date.now();

  if (activityKey === lastActivityKey) return;
  if (!ready || !rpc) {
    connect();
    return;
  }

  const waitMs = minUpdateGapMs - (now - lastSetAt);
  if (waitMs > 0) {
    if (!activityTimer) {
      activityTimer = setTimeout(() => {
        activityTimer = null;
        if (queuedActivity) safeSetActivity(queuedActivity);
      }, waitMs);
    }
    return;
  }

  lastActivityKey = activityKey;
  lastSetAt = now;

  rpc.setActivity(activity).catch(err => {
    ready = false;
    console.log("No se pudo actualizar Discord RPC:", err.message || err);
    scheduleReconnect();
  });
}

function formatDimension(dimension) {
  const value = String(dimension || "").toLowerCase();
  if (value.includes("the_nether") || value.includes("nether")) return "Nether";
  if (value.includes("the_end") || value.includes("end")) return "The End";
  if (value.includes("overworld") || value.includes("minecraft:overworld")) return "Overworld";
  return dimension || "";
}

function cleanActivityText(value, fallback = "") {
  const text = String(value || "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  return (text || fallback).slice(0, 128);
}

function getEventActivityName(context = {}) {
  const value = typeof context === "string" ? context : context?.eventName;
  return cleanActivityText(value);
}

function buildLauncherActivity() {
  return {
    ...baseActivity(),
    details: "En el launcher",
    state: "Menu principal",
    largeImageKey: "hola",
    largeImageText: "Su-Ha Launcher"
  };
}

function setLauncherActivity() {
  safeSetActivity(buildLauncherActivity());
}

function setPreparingActivity(versionNumber, context = {}) {
  const eventName = getEventActivityName(context);
  if (eventName) {
    safeSetActivity({
      ...baseActivity(),
      details: "Preparando evento",
      state: eventName,
      largeImageKey: "hola",
      largeImageText: eventName,
      smallImageKey: "mine",
      smallImageText: "Evento de Su-Ha"
    });
    return;
  }

  safeSetActivity({
    ...baseActivity(),
    details: "Preparando Minecraft",
    state: `Version ${versionNumber}`,
    largeImageKey: "hola",
    largeImageText: "Su-Ha Launcher",
    smallImageKey: "mine",
    smallImageText: `Minecraft ${versionNumber}`
  });
}

function setMinecraftActivity(versionNumber, context = {}) {
  const eventName = getEventActivityName(context);
  if (eventName) {
    safeSetActivity({
      ...baseActivity(),
      details: "Jugando evento",
      state: eventName,
      largeImageKey: "hola",
      largeImageText: eventName,
      smallImageKey: "mine",
      smallImageText: "Evento de Su-Ha"
    });
    return;
  }

  safeSetActivity({
    ...baseActivity(),
    details: "Jugando Minecraft: Menu principal",
    state: `Version ${versionNumber}`,
    largeImageKey: "hola",
    largeImageText: `Minecraft ${versionNumber}`,
    smallImageKey: "mine"
  });
}

function setMundoActivity(versionNumber, dimension = "", context = {}) {
  const prettyDimension = formatDimension(dimension);
  const eventName = getEventActivityName(context);
  if (eventName) {
    safeSetActivity({
      ...baseActivity(),
      details: cleanActivityText(
        prettyDimension ? `${eventName}: ${prettyDimension}` : `Jugando evento: ${eventName}`
      ),
      state: cleanActivityText(`Singleplayer | ${eventName}`),
      largeImageKey: "hola",
      largeImageText: eventName,
      smallImageKey: "mine",
      smallImageText: prettyDimension || "Singleplayer"
    });
    return;
  }

  safeSetActivity({
    ...baseActivity(),
    details: prettyDimension ? `Jugando Minecraft: ${prettyDimension}` : "Jugando Minecraft: Singleplayer",
    state: `Singleplayer | Version ${versionNumber}`,
    largeImageKey: "hola",
    largeImageText: `Minecraft ${versionNumber}`,
    smallImageKey: "mine",
    smallImageText: prettyDimension || "Singleplayer"
  });
}

function setServerActivity(serverInfo, versionNumber, dimension = "", context = {}) {
  const cleanServer = String(serverInfo || "").trim();
  const isSilentMaze = cleanServer.includes("TheSilentMaze.aternos.me");
  const isPublic = [...publicServers].some(server => cleanServer.includes(server));
  const prettyDimension = dimension ? formatDimension(dimension) : "";
  const eventName = getEventActivityName(context);

  if (eventName) {
    safeSetActivity({
      ...baseActivity(),
      details: cleanActivityText(
        prettyDimension ? `${eventName}: ${prettyDimension}` : `Jugando evento: ${eventName}`
      ),
      state: eventName,
      largeImageKey: isSilentMaze ? "sm" : "hola",
      largeImageText: eventName,
      smallImageKey: "mine",
      smallImageText: prettyDimension || "Multijugador"
    });
    return;
  }

  if (isSilentMaze) {
    safeSetActivity({
      ...baseActivity(),
      details: prettyDimension ? `The Silent Maze: ${prettyDimension}` : "Jugando evento privado: The Silent Maze",
      state: `Version ${versionNumber}`,
      largeImageKey: "sm",
      largeImageText: "The Silent Maze",
      smallImageKey: "hola"
    });
    return;
  }

  safeSetActivity({
    ...baseActivity(),
    details: prettyDimension ? `Jugando servidor: ${prettyDimension}` : "Jugando servidor de Minecraft",
    state: isPublic && cleanServer
      ? `IP: ${cleanServer} | Version ${versionNumber}`
      : `Servidor privado | Version ${versionNumber}`,
    largeImageKey: "hola",
    largeImageText: "Minecraft Multijugador",
    smallImageKey: "mine",
    smallImageText: prettyDimension || "Multijugador"
  });
}

function setMinecraftTelemetryActivity(telemetry = {}) {
  const versionNumber = cleanActivityText(telemetry.version, "1.20.1");
  const mode = String(telemetry.mode || "menu").toLowerCase();
  const eventName = getEventActivityName(telemetry);
  const context = eventName ? { eventName } : {};

  if (mode === "server") {
    const serverName = cleanActivityText(telemetry.serverName, "Servidor de Minecraft");
    if (eventName) {
      const dimension = formatDimension(cleanActivityText(telemetry.dimension));
      setServerActivity(serverName, versionNumber, dimension, context);
      return;
    }
    safeSetActivity({
      ...baseActivity(),
      details: `Minecraft ${versionNumber}`,
      state: serverName,
      largeImageKey: "hola",
      largeImageText: `Minecraft ${versionNumber}`,
      smallImageKey: "mine",
      smallImageText: "Multijugador"
    });
    return;
  }

  if (mode === "singleplayer") {
    const dimension = formatDimension(cleanActivityText(telemetry.dimension));
    const parsedLevel = Number(telemetry.xpLevel);
    const xpLevel = Number.isFinite(parsedLevel) ? Math.max(0, Math.floor(parsedLevel)) : 0;
    if (eventName) {
      safeSetActivity({
        ...baseActivity(),
        details: cleanActivityText(
          dimension ? `${eventName}: ${dimension}` : `Jugando evento: ${eventName}`
        ),
        state: dimension ? `XP: ${xpLevel} | ${dimension}` : `XP: ${xpLevel}`,
        largeImageKey: "hola",
        largeImageText: eventName,
        smallImageKey: "mine",
        smallImageText: dimension || "Singleplayer"
      });
      return;
    }
    safeSetActivity({
      ...baseActivity(),
      details: `Minecraft ${versionNumber}`,
      state: dimension ? `XP: ${xpLevel} | ${dimension}` : `XP: ${xpLevel}`,
      largeImageKey: "hola",
      largeImageText: `Minecraft ${versionNumber}`,
      smallImageKey: "mine",
      smallImageText: dimension || "Singleplayer"
    });
    return;
  }

  setMinecraftActivity(versionNumber, context);
}

connect();

module.exports = {
  setLauncherActivity,
  setPreparingActivity,
  setMinecraftActivity,
  setServerActivity,
  setMundoActivity,
  setMinecraftTelemetryActivity
};
