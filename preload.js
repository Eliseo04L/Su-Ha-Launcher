const { contextBridge, ipcRenderer } = require("electron");

const sendChannels = new Set([
  "save-config",
  "launch-event",
  "launch-account",
  "open-login-window",
  "add-account",
  "save-skin",
  "install-forge-version",
  "install-fabric-version",
  "install-neoforge-version",
  "install-version",
  "confirm-update",
  "renderer-ready-for-updates",
  "restart-app",
  "close-launcher-cancel",
  "close-launcher-background",
  "close-launcher-now",
  "install-mods",
  "install-forge"
]);

const invokeChannels = new Set([
  "get-account-head",
  "validate-mc-folder",
  "get-accounts",
  "get-config",
  "get-installed-version-profiles",
  "get-installable-versions",
  "get-installable-forge-versions",
  "get-installable-fabric-versions",
  "get-installable-neoforge-versions",
  "get-skin-preview",
  "select-folder",
  "open-path",
  "get-default-mc-folder",
  "open-events-folder",
  "clear-event-temp",
  "delete-account",
  "get-event-access",
  "unlock-event",
  "get-eventos",
  "get-event-install-state",
  "install-event",
  "open-external"
]);

const receiveChannels = new Set([
  "game-status",
  "version-install-progress",
  "minecraft-running-changed",
  "minecraft-launch-ready",
  "require-login",
  "accounts-updated",
  "version-installed",
  "update-available",
  "launcher-update-check-complete",
  "download-progress",
  "update-downloaded",
  "update-error",
  "show-close-launcher-modal",
  "event-install-progress",
  "mods-installed"
]);

function assertAllowed(channels, channel) {
  if (!channels.has(channel)) {
    throw new Error(`Canal IPC no permitido: ${channel}`);
  }
}

contextBridge.exposeInMainWorld("launcherAPI", {
  send(channel, ...args) {
    assertAllowed(sendChannels, channel);
    ipcRenderer.send(channel, ...args);
  },

  invoke(channel, ...args) {
    assertAllowed(invokeChannels, channel);
    return ipcRenderer.invoke(channel, ...args);
  },

  on(channel, callback) {
    assertAllowed(receiveChannels, channel);
    if (typeof callback !== "function") {
      throw new TypeError("El listener IPC debe ser una funcion");
    }

    const listener = (_event, ...args) => callback(null, ...args);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },

  openExternal(url) {
    return ipcRenderer.invoke("open-external", url);
  }
});
