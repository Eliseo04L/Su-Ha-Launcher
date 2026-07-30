// main.js
const { app, BrowserWindow, ipcMain, dialog } = require("electron");
const { setLauncherActivity, setMinecraftActivity, setServerActivity, setMundoActivity} = require('./rpc');
require('./rpc');
const path = require("path");
const fs = require("fs");
const { https } = require("follow-redirects");
const { v4: uuidv4 } = require("uuid");
const { execSync } = require("child_process");
const { Client } = require("minecraft-launcher-core");
const AdmZip = require("adm-zip");
const crypto = require("crypto");
// Auto‑updates (usar con builds de electron-builder y GitHub Releases)
const { autoUpdater } = require("electron-updater");


//  Carpeta segura en AppData\Roaming
const dataDir = path.join(app.getPath("userData"));
fs.mkdirSync(dataDir, { recursive: true });

const accountsPath = path.join(dataDir, "accounts.json");
const configPath = path.join(dataDir, "config.json");

// --- Java embebido ---
const java8Dir = path.join(dataDir, "java8");
const java21Dir = path.join(dataDir, "java21");

const java8Exe = path.join(java8Dir, "jdk8u402-b06", "bin", "java.exe");
const java21Exe = path.join(java21Dir, "jdk-21.0.1+12", "bin", "java.exe");

function checkSystemJava(javaPath) {
  try {
    const output = execSync(`"${javaPath}" -version`, { encoding: "utf8", stdio: "pipe" });
    return output.includes("64-Bit");
  } catch { return false; }
}

function checkEmbeddedJava(javaExe) {
  return fs.existsSync(javaExe);
}

async function downloadJava8() {
  return new Promise((resolve, reject) => {
    const url = "https://github.com/adoptium/temurin8-binaries/releases/download/jdk8u402-b06/OpenJDK8U-jdk_x64_windows_hotspot_8u402b06.zip";
    const dest = path.join(java8Dir, "openjdk8.zip");
    fs.mkdirSync(java8Dir, { recursive: true });
    console.log("Carpeta Java8 creada en:", java8Dir);

    const file = fs.createWriteStream(dest);
    https.get(url, res => {
      const totalSize = parseInt(res.headers["content-length"], 10);
      let downloaded = 0;

      res.on("data", chunk => {
        downloaded += chunk.length;
        const percent = ((downloaded / totalSize) * 100).toFixed(2);
        const mbDownloaded = (downloaded / 1024 / 1024).toFixed(2);
        const mbTotal = (totalSize / 1024 / 1024).toFixed(2);
        const mbRemaining = ((totalSize - downloaded) / 1024 / 1024).toFixed(2);

        console.log(` Java8: ${percent}% (${mbDownloaded} MB / ${mbTotal} MB, faltan ${mbRemaining} MB)`);
      });

      res.pipe(file);

      file.on("finish", () => {
        file.close(() => {
          try {
            const stats = fs.statSync(dest);
            console.log("ZIP Java8 descargado, tamaño:", (stats.size / 1024 / 1024).toFixed(2), "MB");

            if (stats.size < 100 * 1024 * 1024) {
              reject(new Error("ZIP de Java 8 descargado incompleto o corrupto"));
              return;
            }

            const zip = new AdmZip(dest);
            zip.extractAllTo(java8Dir, true);
            console.log("Java8 descomprimido en:", java8Dir);

            fs.unlinkSync(dest);
            console.log("ZIP Java8 eliminado:", dest);

            resolve(java8Exe);
          } catch (err) {
            reject(err);
          }
        });
      });
    }).on("error", err => reject(err));
  });
}

async function downloadJava21() {
  return new Promise((resolve, reject) => {
    const url = "https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.1%2B12/OpenJDK21U-jdk_x64_windows_hotspot_21.0.1_12.zip";
    const dest = path.join(java21Dir, "openjdk21.zip");
    fs.mkdirSync(java21Dir, { recursive: true });
    console.log("Carpeta Java21 creada en:", java21Dir);

    const file = fs.createWriteStream(dest);
    https.get(url, res => {
      const totalSize = parseInt(res.headers["content-length"], 10);
      let downloaded = 0;

      res.on("data", chunk => {
        downloaded += chunk.length;
        const percent = ((downloaded / totalSize) * 100).toFixed(2);
        const mbDownloaded = (downloaded / 1024 / 1024).toFixed(2);
        const mbTotal = (totalSize / 1024 / 1024).toFixed(2);
        const mbRemaining = ((totalSize - downloaded) / 1024 / 1024).toFixed(2);

        console.log(`Java21: ${percent}% (${mbDownloaded} MB / ${mbTotal} MB, faltan ${mbRemaining} MB)`);
      });

      res.pipe(file);

      file.on("finish", () => {
        file.close(() => {
          try {
            const stats = fs.statSync(dest);
            console.log("ZIP Java21 descargado, tamaño:", (stats.size / 1024 / 1024).toFixed(2), "MB");

            if (stats.size < 180 * 1024 * 1024) {
              reject(new Error("ZIP de Java 21 descargado incompleto o corrupto"));
              return;
            }

            const zip = new AdmZip(dest);
            zip.extractAllTo(java21Dir, true);
            console.log(" Java21 descomprimido en:", java21Dir);

            fs.unlinkSync(dest);
            console.log("ZIP Java21 eliminado:", dest);

            resolve(java21Exe);
          } catch (err) {
            reject(err);
          }
        });
      });
    }).on("error", err => reject(err));
  });
}

//  Guardar / cargar cuentas
function saveAccounts(accounts) {
  fs.writeFileSync(accountsPath, JSON.stringify(accounts, null, 2));
}
function loadAccounts() {
  if (fs.existsSync(accountsPath)) {
    return JSON.parse(fs.readFileSync(accountsPath));
  }
  return [];
}

//  Guardar / cargar configuración
function saveConfig(config) {
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
}
function loadConfig() {
  if (fs.existsSync(configPath)) {
    return JSON.parse(fs.readFileSync(configPath));
  }
  // Configuración por defecto
  let defaultMC;
  if (process.platform === "win32") {
    defaultMC = path.join(process.env.APPDATA, ".minecraft");
  } else if (process.platform === "darwin") {
    defaultMC = path.join(process.env.HOME, "Library", "Application Support", "minecraft");
  } else {
    defaultMC = path.join(process.env.HOME, ".minecraft");
  }
  return { ram: "2048", mcFolder: defaultMC };
}

let mainWindow;

//  Crear ventana principal
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.setAutoHideMenuBar(true);
  mainWindow.loadFile(path.join(__dirname, "index.html"));
}
app.whenReady().then(() => {
  createWindow();

  if (app.isPackaged) {
    // Configuración del autoUpdater
    autoUpdater.autoDownload = false;   // No descargar automáticamente
    autoUpdater.allowPrerelease = false;

    // Solo consulta si hay actualizaciones disponibles
    autoUpdater.checkForUpdates();

    if (mainWindow) {
      mainWindow.webContents.send("game-status", "Buscando actualizaciones...");
    }
  } else {
    if (mainWindow) {
      mainWindow.webContents.send("game-status", "Modo desarrollo: auto‑update deshabilitado");
    }
  }
});

// Cuando hay una actualización disponible
autoUpdater.on("update-available", (info) => {
  if (mainWindow) {
    mainWindow.webContents.send("update-available", info);
  }
});

// Cuando no hay actualizaciones
autoUpdater.on("update-not-available", () => {
  if (mainWindow) {
    mainWindow.webContents.send("game-status", "No hay actualizaciones disponibles");
  }
});

// Progreso de descarga
autoUpdater.on("download-progress", (progress) => {
  if (mainWindow) {
    mainWindow.webContents.send("download-progress", {
      percent: progress.percent,
      transferred: progress.transferred,
      total: progress.total,
      bytesPerSecond: progress.bytesPerSecond
    });
  }
});

// Cuando la descarga termina
autoUpdater.on("update-downloaded", () => {
  if (mainWindow) {
    mainWindow.webContents.send("update-downloaded");
  }
  // llamamos quitAndInstall aquí, el reinicio lo hace el botón en el modal
});

// Errores
autoUpdater.on("error", (err) => {
  if (mainWindow) {
    mainWindow.webContents.send("game-status", `Error de actualización: ${err.message}`);
  }
});

//  Canal IPC para confirmar actualización desde el renderer
ipcMain.on("confirm-update", () => {
  autoUpdater.downloadUpdate(); // empieza descarga solo si el usuario acepta
});

//  Canal IPC para reiniciar el launcher después de la descarga
ipcMain.on("restart-app", () => {
  autoUpdater.quitAndInstall();
});

ipcMain.on("restart-app", () => { autoUpdater.quitAndInstall(); });
//  Manejo de cuentas
ipcMain.handle("get-accounts", async () => loadAccounts());
ipcMain.on("add-account", (event, account) => {
  if (account.type === "premium" && account.authData) {
    const authFile = path.join(dataDir, `auth_${account.username}.json`);
    fs.writeFileSync(authFile, JSON.stringify(account.authData, null, 2));
  }

  const accounts = loadAccounts();
  const idx = accounts.findIndex(a => a.username === account.username);

  if (idx === -1) {
    accounts.push({
      username: account.username,
      type: account.type,
      //  si es offline, guarda también un marcador
      skin: account.skin || null
    });
  } else {
    accounts[idx].type = account.type;
    if (account.skin) accounts[idx].skin = account.skin;
  }

  saveAccounts(accounts);

  event.sender.send("game-status", ` Cuenta ${account.type} ${account.username} añadida/actualizada`);
  // Notificar al render que refresque lista
});

//  Login Microsoft (flujo antiguo que funcionaba)
ipcMain.on("open-login-window", () => {
  const loginWin = new BrowserWindow({
    width: 600,
    height: 700,
    parent: mainWindow,
    modal: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  const CLIENT_ID = "00000000402b5328";
  const REDIRECT_URI = "https://login.microsoftonline.com/common/oauth2/nativeclient";

  const authUrl = `https://login.live.com/oauth20_authorize.srf?client_id=${CLIENT_ID}&scope=XboxLive.signin%20offline_access%20openid%20profile&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&response_type=code&response_mode=query&prompt=login`;

  loginWin.loadURL(authUrl);

  loginWin.webContents.on("will-redirect", async (eventRedirect, url) => {
    if (url.startsWith(REDIRECT_URI)) {
      eventRedirect.preventDefault();
      const code = new URL(url).searchParams.get("code");

      const tokenRes = await fetch("https://login.live.com/oauth20_token.srf", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: CLIENT_ID,
          code,
          redirect_uri: REDIRECT_URI,
          grant_type: "authorization_code"
        })
      });
      const msTokens = await tokenRes.json();
      if (!msTokens.access_token) {
        mainWindow.webContents.send("game-status", ` Error al obtener tokens: ${JSON.stringify(msTokens)}`);
        loginWin.close();
        return;
      }

      const xblRes = await fetch("https://user.auth.xboxlive.com/user/authenticate", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({
          Properties: {
            AuthMethod: "RPS",
            SiteName: "user.auth.xboxlive.com",
            RpsTicket: `d=${msTokens.access_token}`
          },
          RelyingParty: "http://auth.xboxlive.com",
          TokenType: "JWT"
        })
      });
      const xblData = await xblRes.json();

      const xstsRes = await fetch("https://xsts.auth.xboxlive.com/xsts/authorize", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({
          Properties: {
            SandboxId: "RETAIL",
            UserTokens: [xblData.Token]
          },
          RelyingParty: "rp://api.minecraftservices.com/",
          TokenType: "JWT"
        })
      });
      const xstsData = await xstsRes.json();

      const mcRes = await fetch("https://api.minecraftservices.com/authentication/login_with_xbox", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({
          identityToken: `XBL3.0 x=${xstsData.DisplayClaims.xui[0].uhs};${xstsData.Token}`
        })
      });
      const mcData = await mcRes.json();

      const profileRes = await fetch("https://api.minecraftservices.com/minecraft/profile", {
        headers: { "Authorization": `Bearer ${mcData.access_token}` }
      });
      const profile = await profileRes.json();

      if (!mcData.access_token || !profile.name) {
        mainWindow.webContents.send("game-status", "Error: no se pudo obtener token o perfil de Minecraft");
        loginWin.close();
        return;
      }

const authData = {
  access_token: mcData.access_token,
  refresh_token: msTokens.refresh_token,
  name: profile.name,
  uuid: profile.id,
  xuid: xstsData.DisplayClaims.xui[0].xid,
  expires_on: Math.floor(Date.now() / 1000) + msTokens.expires_in,
  issued_at: Math.floor(Date.now() / 1000) // <-- NUEVO
};


      ipcMain.emit("add-account", { sender: mainWindow.webContents }, { username: profile.name, type: "premium", authData });

      //  Notificar al render que refresque la lista
      mainWindow.webContents.send("accounts-updated");

      mainWindow.webContents.send("game-status", ` Login completado para ${profile.name}`);
      loginWin.close();

    }
  });
});


//  Obtener versiones instaladas
ipcMain.handle("get-versions", async () => {
  const cfg = loadConfig();
  const versionsPath = path.join(cfg.mcFolder, "versions");
  if (!fs.existsSync(versionsPath)) return [];
  return fs.readdirSync(versionsPath).filter(f => fs.statSync(path.join(versionsPath, f)).isDirectory());
});

//  Obtener versiones instalables
ipcMain.handle("get-installable-versions", async () => {
  return new Promise((resolve, reject) => {
    https.get("https://launchermeta.mojang.com/mc/game/version_manifest.json", res => {
      let data = "";
      res.on("data", chunk => data += chunk);
      res.on("end", () => {
        try {
          const manifest = JSON.parse(data);
          const releases = manifest.versions.filter(v => v.type === "release");
          resolve(releases.map(r => r.id));
        } catch (err) { reject(err); }
      });
    }).on("error", err => reject(err));
  });
});

//  Instalar versión
ipcMain.on("install-version", async (event, versionId) => {
  const cfg = loadConfig();
  try {
    event.sender.send("game-status", `Descargando manifest de Mojang...`);
    const manifest = await fetchJson("https://launchermeta.mojang.com/mc/game/version_manifest.json");
    const versionInfo = manifest.versions.find(v => v.id === versionId);
    if (!versionInfo) throw new Error("Versión no encontrada en manifest");

    event.sender.send("game-status", ` Descargando JSON de versión ${versionId}...`);
    const versionJson = await fetchJson(versionInfo.url);

    const versionDir = path.join(cfg.mcFolder, "versions", versionId);
    if (!fs.existsSync(versionDir)) fs.mkdirSync(versionDir, { recursive: true });

    fs.writeFileSync(path.join(versionDir, `${versionId}.json`), JSON.stringify(versionJson, null, 2));

    const clientUrl = versionJson.downloads.client.url;
    const jarPath = path.join(versionDir, `${versionId}.jar`);
    event.sender.send("game-status", `Descargando client.jar de ${versionId}...`);
    await downloadFile(clientUrl, jarPath);

    event.sender.send("game-status", `Versión ${versionId} instalada correctamente`);
    mainWindow.webContents.send("version-installed", versionId);

  } catch (err) {
    console.error("Error instalando versión:", err);
    event.sender.send("game-status", `Error instalando versión ${versionId}: ${err.message}`);
  }
});
async function refreshMicrosoftToken(saved) {
  const CLIENT_ID = "00000000402b5328";
  const REDIRECT_URI = "https://login.microsoftonline.com/common/oauth2/nativeclient";

  const tokenRes = await fetch("https://login.live.com/oauth20_token.srf", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      refresh_token: saved.refresh_token,
      redirect_uri: REDIRECT_URI,
      grant_type: "refresh_token"
    })
  });

  const msTokens = await tokenRes.json();
  if (!msTokens.access_token) throw new Error("No se pudo refrescar el token");

  // Actualiza authData
  saved.access_token = msTokens.access_token;
  saved.refresh_token = msTokens.refresh_token;
  saved.expires_on = Math.floor(Date.now() / 1000) + msTokens.expires_in;
  saved.issued_at = Math.floor(Date.now() / 1000); // <-- NUEVO

  // Guardar de nuevo en disco
  const authFile = path.join(dataDir, `auth_${saved.username}.json`);
  fs.writeFileSync(authFile, JSON.stringify(saved, null, 2));

  // Validar contra Minecraft
  const profileRes = await fetch("https://api.minecraftservices.com/minecraft/profile", {
    headers: { "Authorization": `Bearer ${saved.access_token}` }
  });
  if (profileRes.status !== 200) {
    throw new Error("Token refrescado inválido para Minecraft");
  }

  return saved;
}



//  Obtener configuración actual
ipcMain.handle("get-config", async () => loadConfig());
// Cuando el usuario confirma que quiere actualizar
ipcMain.on("confirm-update", () => {
  autoUpdater.downloadUpdate(); // empieza descarga solo si el usuario acepta
});
// Handler para seleccionar carpeta
ipcMain.handle("select-folder", async () => {
  const result = await dialog.showOpenDialog({
    properties: ["openDirectory"]
  });

  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }

  return result.filePaths[0];
});

const eventosUrl = "https://dl.dropboxusercontent.com/scl/fi/lj2kenku37d5au5e7zc1l/eventos.json?rlkey=l7c2hlg4h61ob4yc70ek2vft7&st=ljpaogl4&dl=0";

ipcMain.handle("get-eventos", async () => {
  try {
    const res = await fetch(eventosUrl);
    const data = await res.json();
    return data;
  } catch (err) {
    console.error("Error cargando eventos:", err);
    return [];
  }
});

//  Lanzar cuenta
ipcMain.on("launch-account", async (event, account) => {
  const launcher = new Client();
  const cfg = loadConfig();

  try {
    const versionNumber = account.version || "1.20.1";
    const versionPath = path.join(cfg.mcFolder, "versions", versionNumber);

    if (!fs.existsSync(versionPath)) {
      event.sender.send("game-status", `Error: la versión ${versionNumber} no está descargada`);
      return;
    }

    // Selección automática de Java
    let javaPath;
    if (parseFloat(versionNumber) <= 1.165) {
      const java8System = "C:/Program Files/Java/jdk1.8.0_202/bin/java.exe";
      if (checkSystemJava(java8System)) javaPath = java8System;
      else if (checkEmbeddedJava(java8Exe)) javaPath = java8Exe;
      else {
        event.sender.send("game-status", "Descargando Java 8 portable...");
        javaPath = await downloadJava8();
      }
    } else {
      const java21System = "C:/Program Files/Java/jdk-21/bin/java.exe";
      if (checkSystemJava(java21System)) javaPath = java21System;
      else if (checkEmbeddedJava(java21Exe)) javaPath = java21Exe;
      else {
        event.sender.send("game-status", "Descargando Java 21 portable...");
        javaPath = await downloadJava21();
      }
    }

    event.sender.send("game-status", `Usando Java en: ${javaPath}`);

    try {
      const output = execSync(`"${javaPath}" -version`, { encoding: "utf8", stdio: "pipe" });
      if (output.includes("32-Bit")) {
        event.sender.send("game-status", " Error: Estás usando Java 32‑bits. Instala Java 64‑bits.");
        return;
      }
    } catch {
      event.sender.send("game-status", `No se pudo verificar Java en la ruta: ${javaPath}`);
      return;
    }

if (account.type === "premium") {
  const authFile = path.join(dataDir, `auth_${account.username}.json`);
  if (!fs.existsSync(authFile)) {
    event.sender.send("game-status", `No hay datos de login premium para ${account.username}`);
    mainWindow.webContents.send("require-login");
    return;
  }

let saved = JSON.parse(fs.readFileSync(authFile));
const now = Math.floor(Date.now() / 1000);
const maxLifetime = 24 * 60 * 60; // 24 horas

// --- Verificación de expiración ---
if (saved.issued_at && (now - saved.issued_at) > maxLifetime) {
  event.sender.send("game-status", " Tu sesión premium expiró, inicia nuevamente con Microsoft.");
  fs.unlinkSync(authFile); // borra el archivo viejo
  mainWindow.webContents.send("require-login");
  return; // DETIENE el flujo
}

// Si el token ya venció pero aún dentro de las 24h → refrescar
if (saved.expires_on && saved.expires_on < now) {
  event.sender.send("game-status", " Token vencido, refrescando...");
  try {
    saved = await refreshMicrosoftToken(saved);
    event.sender.send("game-status", " Token refrescado y validado correctamente");
  } catch (err) {
    event.sender.send("game-status", " Token inválido, debes iniciar sesión nuevamente.");
    fs.unlinkSync(authFile); // borra el archivo viejo
    mainWindow.webContents.send("require-login");
    return;
  }
}



  // Solo si pasó las validaciones anteriores se construye authorization
  authorization = {
    access_token: saved.access_token,
    client_token: saved.client_token || uuidv4(),
    uuid: saved.uuid,
    name: saved.name,
    user_properties: "{}",
    xuid: saved.xuid || ""
  };
}


 else {
      authorization = {
        access_token: "offline-token",
        client_token: uuidv4(),
        uuid: "00000000-0000-0000-0000-000000000000",
        name: account.username || "Invitado",
        user_properties: "{}"
      };
    }



    // (no funcional por el momento) Si es cuenta offline, ejecutar script externo para aplicar skins
    if (account.type === "offline") {
      try {
        event.sender.send("game-status", " Preparando skins...");
        execSync(`node "${path.join(__dirname, "replaceAllSkins.js")}"`, { stdio: "inherit" });
        event.sender.send("game-status", " Skins aplicadas, iniciando Minecraft...");
      } catch (err) {
        console.error("Error ejecutando script externo:", err);
        event.sender.send("game-status", " No se pudo aplicar la skin");
      }
    }

    const opts = {
      authorization,
      root: cfg.mcFolder,
      version: { number: versionNumber, type: "release" },
      memory: { max: `${cfg.ram}M`, min: "512M" },
      javaPath
    };

      let serverTimeout = null;

      launcher.launch(opts);

      launcher.on("debug", e => event.sender.send("game-status", "[DEBUG] " + e));
      launcher.on("error", e => event.sender.send("game-status", "[ERROR] " + e));


      launcher.on("data", e => {
        event.sender.send("game-status", "[DATA] " + e);

        if (typeof e === "string") {
          // Detecta inicio del juego
          if (e.includes("Minecraft")) {
            setMinecraftActivity(opts.version.number);
            console.log(`RPC actualizado: Jugando Minecraft versión ${opts.version.number}`);
          }

          // Detecta conexión a un servidor
          if (e.includes("Connecting to ")) {
            const serverInfo = e.split("Connecting to ")[1];
            setServerActivity(serverInfo, opts.version.number);
            console.log(`RPC actualizado: Conectado al servidor ${serverInfo}`);
          }
          if (e.includes("[Server thread/INFO]: Loading")) {
            const serverInfo = e.split("[Server thread/INFO]: Loading")[1]; 
            setMundoActivity(opts.version.number);
            console.log(`RPC actualizado: Conectado a mundo singleplayer`);
          }
          if (e.includes("[Server Pinger #")) {
            const serverInfo = e.split("[Server Pinger #")[1];
            setMinecraftActivity(opts.version.number);
            console.log(`RPC actualizado: Jugando Minecraft versión ${opts.version.number}`);
          }
          if (e.includes("Stopping!")) {
            const serverInfo = e.split("Stopping!")[1];
            setLauncherActivity(serverInfo, opts.version.number);
            console.log(`RPC actualizado: Conectado al servidor ${serverInfo}`);
          }
          if (e.includes("All dimensions are saved")) {
            const serverInfo = e.split("All dimensions are saved")[1];
            setMinecraftActivity(opts.version.number);
            console.log(`RPC actualizado: Jugando Minecraft versión ${opts.version.number}`);
          }
        }
      });

  } catch (err) {
    console.error("Error completo:", err);
    event.sender.send("game-status", `[ERROR] ${JSON.stringify(err)}`);
  }
});

//  Utilidades
function fetchJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, res => {
      let data = "";
      res.on("data", chunk => data += chunk);
      res.on("end", () => {
        try {
          resolve(JSON.parse(data));
        } catch (err) { reject(err); }
      });
    }).on("error", err => reject(err));
  });
}
function downloadFile(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    https.get(url, res => {
      if (res.statusCode !== 200) {
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }
      res.pipe(file);
      file.on("finish", () => file.close(resolve));
    }).on("error", err => {
      fs.unlink(dest, () => reject(err));
    });
  });
}
function ensureEventDirs(eventName) {
  const base = path.join(dataDir, "eventos", eventName);
  ["mods", "config", "versions"].forEach(d => {
    const dir = path.join(base, d);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  });
  return base;
}

ipcMain.on("install-forge", async (event, { eventName, forgeUrl }) => {
  const base = ensureEventDirs(eventName);
  const dest = path.join(base, "versions", "forge-installer.jar");
  await downloadFile(forgeUrl, dest);
  event.sender.send("game-status", `Forge descargado en ${dest}`);
});

ipcMain.on("install-mods", async (event, { eventName, modsZipUrl, configZipUrl }) => {
  const base = ensureEventDirs(eventName);

  //  Descargar y descomprimir mods.zip
  const modsZipPath = path.join(base, "mods.zip");
  await downloadFile(modsZipUrl, modsZipPath);
  const modsZip = new AdmZip(modsZipPath);
  modsZip.extractAllTo(path.join(base, "mods"), true);
  fs.unlinkSync(modsZipPath);
  event.sender.send("game-status", "Mods instalados correctamente");

  //  Descargar y descomprimir config.zip
  const configZipPath = path.join(base, "config.zip");
  await downloadFile(configZipUrl, configZipPath);
  const configZip = new AdmZip(configZipPath);
  configZip.extractAllTo(path.join(base, "config"), true);
  fs.unlinkSync(configZipPath);
  event.sender.send("game-status", "Config instalada correctamente");

  //  Notificar que ya se puede verificar mods
  event.sender.send("mods-installed");
});


ipcMain.handle("verify-mods", async (event, { eventName, modsJsonUrl }) => {
  const base = ensureEventDirs(eventName);
  const res = await fetch(modsJsonUrl);
  const { mods } = await res.json();
  const installed = fs.readdirSync(path.join(base, "mods"));
  const missing = mods.filter(m => !installed.includes(m));
  return { missing, installed };
});
