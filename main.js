// main.js
const { app, BrowserWindow, ipcMain, dialog, Tray, Menu, shell, safeStorage } = require("electron");
const {
  setLauncherActivity,
  setPreparingActivity,
  setMinecraftActivity,
  setServerActivity,
  setMundoActivity,
  setMinecraftTelemetryActivity
} = require("./rpc");
const {
  startRpcBridge,
  getRpcBridgeJvmArgs,
  hasRecentMinecraftTelemetry,
  stopRpcBridge
} = require("./rpc-bridge");
const { https, http } = require("follow-redirects");
const nativeHttp = require("http");
  const { execSync, execFileSync } = require("child_process");
const { Client } = require("minecraft-launcher-core");
const AdmZip = require("adm-zip");
const crypto = require("crypto");
// Autoâ€‘updates (usar con builds de electron-builder y GitHub Releases)
const { autoUpdater } = require("electron-updater");
let pendingLauncherUpdateInfo = null;
let rendererReadyForUpdates = false;
let launcherUpdateCheckState = "checking";
let protectedStorageStartupError = null;
const path = require("path");
const { pathToFileURL } = require("url");
const fs = require("fs");
const os = require("os");

app.commandLine.appendSwitch("force_low_power_gpu");

//  Carpeta segura en AppData\Roaming
const dataDir = path.join(app.getPath("userData"));
fs.mkdirSync(dataDir, { recursive: true });

const accountsPath = path.join(dataDir, "accounts.json");
const configPath = path.join(dataDir, "config.json");
const skinsDir = path.join(dataDir, "skins");
const premiumSkinsDir = path.join(dataDir, "premium-skins");
const authlibDir = path.join(dataDir, "authlib");
const localSkinKeysPath = path.join(dataDir, "local-skin-keys.enc");
const legacyLocalSkinKeysPath = path.join(dataDir, "local-skin-keys.json");
const localSkinServerPort = 31987;
const authlibInjectorFileName = "authlib-injector.jar";
const authlibInjectorDownloadUrl = "https://repo1.maven.org/maven2/org/glavo/hmcl/authlib-injector/1.2.7/authlib-injector-1.2.7.jar";
let localSkinServer = null;
let localSkinServerUrl = null;

// --- Java embebido ---
const java8Dir = path.join(dataDir, "java8");
const java21Dir = path.join(dataDir, "java21");

const java8Exe = path.join(java8Dir, "jdk8u402-b06", "bin", "java.exe");
const java21Exe = path.join(java21Dir, "jdk-21.0.1+12", "bin", "java.exe");
const java17Dir = path.join(dataDir, "java17");
const java17Exe = path.join(java17Dir, "jdk-17.0.13+11-jre", "bin", "java.exe");
const java25Dir = path.join(dataDir, "java25");


function checkSystemJava(javaPath) {
  try {
    const output = execSync(`"${javaPath}" -version 2>&1`, { encoding: "utf8", stdio: "pipe" });
    return output.includes("64-Bit");
  } catch { return false; }
}

function checkEmbeddedJava(javaExe) {
  return fs.existsSync(javaExe);
}

function setWindowsGpuPreference(exePath, preference) {
  if (process.platform !== "win32" || !exePath) return false;
  const resolved = path.resolve(exePath);
  const value = preference === "high-performance" ? "GpuPreference=2;" : "GpuPreference=1;";
  try {
    execFileSync("reg.exe", [
      "add",
      "HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreferences",
      "/v",
      resolved,
      "/t",
      "REG_SZ",
      "/d",
      value,
      "/f"
    ], { stdio: "ignore" });
    return true;
  } catch (err) {
    console.warn(`No se pudo configurar GPU para ${resolved}:`, err.message);
    return false;
  }
}

function preferLauncherIntegratedGpu() {
  setWindowsGpuPreference(process.execPath, "power-saving");
}

function preferMinecraftHighPerformanceGpu(javaPath, sender) {
  const ok = setWindowsGpuPreference(javaPath, "high-performance");
  if (ok && sender) {
    sender.send("game-status", "GPU: launcher en bajo consumo y Minecraft en alto rendimiento");
  }
  return ok;
}

function findJavaExeInDir(baseDir) {
  if (!fs.existsSync(baseDir)) return null;
  const stack = [baseDir];
  while (stack.length) {
    const current = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.name.toLowerCase() === "java.exe" && path.basename(path.dirname(fullPath)).toLowerCase() === "bin") {
        return fullPath;
      }
    }
  }
  return null;
}

function getVersionJavaMajor(mcFolder, versionNumber) {
  try {
    const versionJsonPath = path.join(mcFolder, "versions", versionNumber, `${versionNumber}.json`);
    if (!fs.existsSync(versionJsonPath)) return null;
    const versionJson = JSON.parse(fs.readFileSync(versionJsonPath, "utf8"));
    const major = Number(versionJson.javaVersion?.majorVersion);
    return Number.isFinite(major) ? major : null;
  } catch {
    return null;
  }
}

function readInstalledVersionJson(mcFolder, versionNumber) {
  const versionJsonPath = path.join(mcFolder, "versions", versionNumber, `${versionNumber}.json`);
  if (!fs.existsSync(versionJsonPath)) return null;
  return JSON.parse(fs.readFileSync(versionJsonPath, "utf8"));
}

function getLaunchVersionInfo(mcFolder, selectedVersion) {
  const versionJson = readInstalledVersionJson(mcFolder, selectedVersion);
  const inheritedVersion = typeof versionJson?.inheritsFrom === "string"
    ? versionJson.inheritsFrom.trim()
    : "";
  const hasClientDownload = !!versionJson?.downloads?.client?.url;

  if (inheritedVersion && !hasClientDownload) {
    const baseJarPath = path.join(mcFolder, "versions", inheritedVersion, `${inheritedVersion}.jar`);
    const customVersionDir = path.join(mcFolder, "versions", selectedVersion);
    const customBaseJsonPath = path.join(customVersionDir, `${inheritedVersion}.json`);
    const overrides = {
      minecraftJar: baseJarPath
    };

    if (fs.existsSync(customBaseJsonPath)) {
      overrides.versionJson = customBaseJsonPath;
    }

    return {
      selectedVersion,
      baseVersion: inheritedVersion,
      isCustomVersion: true,
      baseJarPath,
      overrides,
      version: {
        number: inheritedVersion,
        type: versionJson.type || "release",
        custom: selectedVersion
      }
    };
  }

  return {
    selectedVersion,
    baseVersion: selectedVersion,
    isCustomVersion: false,
    version: {
      number: selectedVersion,
      type: versionJson?.type || "release"
    }
  };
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
            console.log("ZIP Java8 descargado, tamaÃ±o:", (stats.size / 1024 / 1024).toFixed(2), "MB");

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
async function downloadJava17() {
  return new Promise((resolve, reject) => {
    const url = "https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.13%2B11/OpenJDK17U-jre_x64_windows_hotspot_17.0.13_11.zip";
    const dest = path.join(java17Dir, "openjdk17.zip");
    fs.mkdirSync(java17Dir, { recursive: true });
    console.log("Carpeta Java17 creada en:", java17Dir);

    const file = fs.createWriteStream(dest);
    https.get(url, res => {
      const totalSize = parseInt(res.headers["content-length"], 10);
      let downloaded = 0;

      res.on("data", chunk => {
        downloaded += chunk.length;
        const percent = ((downloaded / totalSize) * 100).toFixed(2);
        console.log(`Java17: ${percent}% descargado`);
      });

      res.pipe(file);

      file.on("finish", () => {
        file.close(() => {
          try {
            const zip = new AdmZip(dest);
            zip.extractAllTo(java17Dir, true);
            console.log("Java17 descomprimido en:", java17Dir);

            fs.unlinkSync(dest);
            console.log("ZIP Java17 eliminado:", dest);

            resolve(java17Exe);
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
            console.log("ZIP Java21 descargado, tamaÃ±o:", (stats.size / 1024 / 1024).toFixed(2), "MB");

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

async function downloadJava25() {
  return new Promise((resolve, reject) => {
    const url = "https://api.adoptium.net/v3/binary/latest/25/ga/windows/x64/jdk/hotspot/normal/eclipse";
    const dest = path.join(java25Dir, "openjdk25.zip");
    fs.mkdirSync(java25Dir, { recursive: true });
    console.log("Carpeta Java25 creada en:", java25Dir);

    const file = fs.createWriteStream(dest);
    https.get(url, res => {
      const totalSize = parseInt(res.headers["content-length"], 10) || 0;
      let downloaded = 0;

      res.on("data", chunk => {
        downloaded += chunk.length;
        if (totalSize) {
          const percent = ((downloaded / totalSize) * 100).toFixed(2);
          const mbDownloaded = (downloaded / 1024 / 1024).toFixed(2);
          const mbTotal = (totalSize / 1024 / 1024).toFixed(2);
          console.log(`Java25: ${percent}% (${mbDownloaded} MB / ${mbTotal} MB)`);
        }
      });

      res.pipe(file);

      file.on("finish", () => {
        file.close(() => {
          try {
            const stats = fs.statSync(dest);
            console.log("ZIP Java25 descargado, tamaÃ±o:", (stats.size / 1024 / 1024).toFixed(2), "MB");

            if (stats.size < 100 * 1024 * 1024) {
              reject(new Error("ZIP de Java 25 descargado incompleto o corrupto"));
              return;
            }

            const zip = new AdmZip(dest);
            zip.extractAllTo(java25Dir, true);
            console.log("Java25 descomprimido en:", java25Dir);

            fs.unlinkSync(dest);
            console.log("ZIP Java25 eliminado:", dest);

            const javaExe = findJavaExeInDir(java25Dir);
            if (!javaExe) {
              reject(new Error("No se encontro java.exe dentro de Java 25"));
              return;
            }
            resolve(javaExe);
          } catch (err) {
            reject(err);
          }
        });
      });
    }).on("error", err => reject(err));
  });
}

async function ensureJava17(sender) {
  const java17System = "C:/Program Files/Java/jdk-17/bin/java.exe";
  if (checkSystemJava(java17System)) return java17System;
  if (checkEmbeddedJava(java17Exe)) return java17Exe;
  if (sender) sender.send("game-status", "Descargando Java 17 portable...");
  return await downloadJava17();
}

async function ensureJavaForVersion(mcFolder, versionNumber, sender) {
  const requiredMajor = getVersionJavaMajor(mcFolder, versionNumber);

  if (requiredMajor && requiredMajor >= 25) {
    const systemCandidates = [
      "C:/Program Files/Java/jdk-25/bin/java.exe",
      "C:/Program Files/Eclipse Adoptium/jdk-25/bin/java.exe",
      "C:/Program Files/Eclipse Adoptium/jdk-25.0.3.9-hotspot/bin/java.exe"
    ];
    const systemJava = systemCandidates.find(checkSystemJava);
    if (systemJava) return systemJava;

    const embeddedJava = findJavaExeInDir(java25Dir);
    if (embeddedJava) return embeddedJava;

    if (sender) sender.send("game-status", "Descargando Java 25 portable...");
    return await downloadJava25();
  }

  if (requiredMajor && requiredMajor <= 8) {
    const java8System = "C:/Program Files/Java/jdk1.8.0_202/bin/java.exe";
    if (checkSystemJava(java8System)) return java8System;
    if (checkEmbeddedJava(java8Exe)) return java8Exe;
    if (sender) sender.send("game-status", "Descargando Java 8 portable...");
    return await downloadJava8();
  }

  if (requiredMajor && requiredMajor <= 17) {
    return await ensureJava17(sender);
  }

  if (!requiredMajor && parseFloat(versionNumber) <= 1.165) {
    const java8System = "C:/Program Files/Java/jdk1.8.0_202/bin/java.exe";
    if (checkSystemJava(java8System)) return java8System;
    if (checkEmbeddedJava(java8Exe)) return java8Exe;
    if (sender) sender.send("game-status", "Descargando Java 8 portable...");
    return await downloadJava8();
  }

  const java21System = "C:/Program Files/Java/jdk-21/bin/java.exe";
  if (checkSystemJava(java21System)) return java21System;
  if (checkEmbeddedJava(java21Exe)) return java21Exe;
  if (sender) sender.send("game-status", "Descargando Java 21 portable...");
  return await downloadJava21();
}

async function ensureForgeInstaller(mcVersion, forgeVersion, sender, onProgress) {
  const forgeDir = path.join(dataDir, "forge");
  fs.mkdirSync(forgeDir, { recursive: true });

  const fileName = `forge-${mcVersion}-${forgeVersion}-installer.jar`;
  const dest = path.join(forgeDir, fileName);
  if (fs.existsSync(dest) && isValidZip(dest)) return dest;
  if (fs.existsSync(dest)) {
    try { fs.unlinkSync(dest); } catch {}
  }

  const url = `https://maven.minecraftforge.net/net/minecraftforge/forge/${mcVersion}-${forgeVersion}/${fileName}`;
  if (sender) sender.send("game-status", `Descargando Forge ${mcVersion}-${forgeVersion}...`);
  await downloadFile(url, dest, onProgress);
  return dest;
}

async function ensureNeoForgeInstaller(catalogEntry, sender, onProgress) {
  const neoForgeDir = path.join(dataDir, "neoforge");
  fs.mkdirSync(neoForgeDir, { recursive: true });
  const version = catalogEntry.neoforgeVersion;
  const artifact = catalogEntry.artifact === "forge" ? "forge" : "neoforge";
  const fileName = `${artifact}-${version}-installer.jar`;
  const dest = path.join(neoForgeDir, fileName);
  if (fs.existsSync(dest) && isValidZip(dest)) return dest;
  if (fs.existsSync(dest)) {
    try { fs.unlinkSync(dest); } catch {}
  }

  const url = `${neoForgeMavenBaseUrl}/${artifact}/${version}/${fileName}`;
  if (sender) sender.send("game-status", `Descargando NeoForge ${version}...`);
  await downloadFile(url, dest, onProgress);
  return dest;
}

const protectedStorageFormat = "suha-safe-storage";
const protectedStorageVersion = 1;

function requireProtectedStorage() {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("El cifrado seguro del sistema operativo no esta disponible");
  }
}

function redactSensitiveText(value) {
  return String(value ?? "")
    .replace(/(Bearer\s+)[^\s"',}]+/gi, "$1[PROTEGIDO]")
    .replace(/(--(?:accessToken|access[_-]?token|refresh[_-]?token)\s+)[^\s]+/gi, "$1[PROTEGIDO]")
    .replace(/(["']?(?:access[_-]?token|refresh[_-]?token|identityToken)["']?\s*[:=]\s*["']?)[^"',}\s]+/gi, "$1[PROTEGIDO]");
}

function readProtectedJson(filePath) {
  requireProtectedStorage();
  const backupPath = `${filePath}.bak`;
  if (!fs.existsSync(filePath) && fs.existsSync(backupPath)) {
    fs.renameSync(backupPath, filePath);
  }
  const envelope = JSON.parse(fs.readFileSync(filePath, "utf8"));
  if (
    envelope?.format !== protectedStorageFormat ||
    envelope?.version !== protectedStorageVersion ||
    typeof envelope?.ciphertext !== "string"
  ) {
    throw new Error("Formato de almacenamiento protegido no reconocido");
  }

  const decrypted = safeStorage.decryptString(Buffer.from(envelope.ciphertext, "base64"));
  return JSON.parse(decrypted);
}

function writeProtectedJson(filePath, value, kind) {
  requireProtectedStorage();
  const encrypted = safeStorage.encryptString(JSON.stringify(value));
  const envelope = {
    format: protectedStorageFormat,
    version: protectedStorageVersion,
    kind,
    ciphertext: encrypted.toString("base64")
  };
  const tempPath = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  const backupPath = `${filePath}.bak`;
  let previousMoved = false;

  try {
    fs.writeFileSync(tempPath, JSON.stringify(envelope), {
      encoding: "utf8",
      mode: 0o600,
      flag: "wx"
    });

    // Verificar el archivo cifrado completo antes de sustituir una sesion valida.
    readProtectedJson(tempPath);
    if (fs.existsSync(filePath)) {
      readProtectedJson(filePath);
      if (fs.existsSync(backupPath)) {
        // El destino actual acaba de validarse; el backup es obsoleto.
        fs.unlinkSync(backupPath);
      }
      fs.renameSync(filePath, backupPath);
      previousMoved = true;
    }
    fs.renameSync(tempPath, filePath);
    readProtectedJson(filePath);
    if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
    try { fs.chmodSync(filePath, 0o600); } catch {}
  } catch (err) {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {}
    if (previousMoved && fs.existsSync(backupPath)) {
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        fs.renameSync(backupPath, filePath);
      } catch {}
    }
    throw err;
  }
}

function getPremiumAuthPath(username) {
  return path.join(dataDir, `auth_${safeFileName(username)}.enc`);
}

function getLegacyPremiumAuthPath(username) {
  return path.join(dataDir, `auth_${safeFileName(username)}.json`);
}

function getAuthFreshness(authData) {
  return Number(authData?.issued_at || authData?.expires_on || 0);
}

function savePremiumAuth(username, authData) {
  const accountName = String(username || authData?.username || authData?.name || "").trim();
  if (!accountName || !authData || typeof authData !== "object") {
    throw new Error("No se puede guardar una sesion premium incompleta");
  }

  const normalized = {
    ...authData,
    username: authData.username || accountName,
    name: authData.name || authData.username || accountName
  };
  const authFile = getPremiumAuthPath(accountName);
  writeProtectedJson(authFile, normalized, "premium-auth");
  return authFile;
}

function migrateLegacyAuthFile(legacyPath, preferredUsername = "") {
  if (!fs.existsSync(legacyPath)) return null;
  const raw = fs.readFileSync(legacyPath, "utf8");
  let legacyData;

  try {
    legacyData = JSON.parse(raw);
  } catch {
    // Conservar cualquier archivo antiguo danado, pero nunca dejarlo legible.
    const recoveryPath = path.join(
      dataDir,
      `legacy-auth-recovery-${safeFileName(path.basename(legacyPath, ".json"))}-${Date.now()}.enc`
    );
    writeProtectedJson(recoveryPath, { source: path.basename(legacyPath), raw }, "legacy-auth-recovery");
    fs.unlinkSync(legacyPath);
    return null;
  }

  const fileUsername = path.basename(legacyPath, ".json").replace(/^auth_/, "");
  const username = String(
    preferredUsername ||
    legacyData?.username ||
    legacyData?.name ||
    (fileUsername === "undefined" ? "" : fileUsername)
  ).trim();

  if (!username || !legacyData || typeof legacyData !== "object") {
    const recoveryPath = path.join(
      dataDir,
      `legacy-auth-recovery-${safeFileName(fileUsername)}-${Date.now()}.enc`
    );
    writeProtectedJson(recoveryPath, { source: path.basename(legacyPath), raw }, "legacy-auth-recovery");
    fs.unlinkSync(legacyPath);
    return null;
  }

  const targetPath = getPremiumAuthPath(username);
  let current = null;
  if (fs.existsSync(targetPath)) {
    try {
      current = readProtectedJson(targetPath);
    } catch (err) {
      console.warn(`No se pudo leer la sesion cifrada de ${username}:`, err.message);
      const corruptPath = `${targetPath}.corrupt-${Date.now()}`;
      fs.renameSync(targetPath, corruptPath);
    }
  }

  if (!current || getAuthFreshness(legacyData) >= getAuthFreshness(current)) {
    savePremiumAuth(username, { ...legacyData, username: legacyData.username || username });
  }

  // Solo retirar el original despues de comprobar que el destino se descifra.
  readProtectedJson(targetPath);
  fs.unlinkSync(legacyPath);
  return targetPath;
}

function migrateLegacyAuthFiles() {
  requireProtectedStorage();
  const legacyFiles = fs.readdirSync(dataDir)
    .filter(fileName => /^auth_.*\.json$/i.test(fileName));

  for (const fileName of legacyFiles) {
    try {
      migrateLegacyAuthFile(path.join(dataDir, fileName));
    } catch (err) {
      console.warn(`No se pudo migrar ${fileName} al almacenamiento cifrado:`, err.message);
    }
  }
}

function deletePremiumAuth(username) {
  const candidates = [
    getPremiumAuthPath(username),
    getLegacyPremiumAuthPath(username)
  ];

  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch (err) {
      console.warn(`No se pudo eliminar ${path.basename(filePath)}:`, err.message);
    }
  }

  const fallbackPath = path.join(dataDir, "auth_undefined.json");
  if (fs.existsSync(fallbackPath)) {
    try {
      const fallback = JSON.parse(fs.readFileSync(fallbackPath, "utf8"));
      if (!fallback?.username || fallback.username === username || fallback.name === username) {
        fs.unlinkSync(fallbackPath);
      }
    } catch {
      // Un fallback ilegible se cifra durante la migracion de inicio.
    }
  }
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

function migrateEmbeddedAccountAuthData() {
  const accounts = loadAccounts();

  for (const account of accounts) {
    if (account?.type === "premium" && account.authData && typeof account.authData === "object") {
      savePremiumAuth(account.username, account.authData);
      delete account.authData;
      // Persistir cada migracion por separado para no repetir ni dejar secretos
      // ya protegidos si otra cuenta antigua estuviera danada.
      saveAccounts(accounts);
    }
  }
}

function migrateSensitiveStorage() {
  requireProtectedStorage();
  migrateLegacyAuthFiles();
  migrateEmbeddedAccountAuthData();

  if (fs.existsSync(legacyLocalSkinKeysPath)) {
    getLocalSkinKeys();
  }

  const remainingPlainAuth = fs.readdirSync(dataDir)
    .filter(fileName => /^auth_.*\.json$/i.test(fileName));
  const accountsStillContainAuth = loadAccounts()
    .some(account => account?.authData && typeof account.authData === "object");
  if (remainingPlainAuth.length || fs.existsSync(legacyLocalSkinKeysPath) || accountsStillContainAuth) {
    throw new Error("Quedaron archivos sensibles pendientes de cifrar");
  }
}

//  Guardar / cargar configuraciÃ³n
function saveConfig(config) {
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
}

function getDefaultMcFolder() {
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA, ".minecraft");
  }
  if (process.platform === "darwin") {
    return path.join(process.env.HOME, "Library", "Application Support", "minecraft");
  }
  return path.join(process.env.HOME, ".minecraft");
}

function getSystemRamInfo() {
  const totalMb = Math.floor(os.totalmem() / 1024 / 1024);
  const maxMb = Math.max(512, Math.floor(totalMb / 128) * 128);
  return {
    totalMb,
    maxMb,
    totalGbLabel: `${(totalMb / 1024).toFixed(totalMb >= 10240 ? 1 : 2)} GB`
  };
}

function clampRam(value) {
  const ramInfo = getSystemRamInfo();
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return "2048";
  const clamped = Math.min(Math.max(parsed, 512), ramInfo.maxMb);
  return String(Math.floor(clamped / 128) * 128);
}

function getDefaultConfig() {
  return {
    ram: clampRam("2048"),
    mcFolder: getDefaultMcFolder(),
    lastSelectedAccount: null,
    lastSelectedVersion: null,
    launchBehavior: "hide",
    showLaunchLogs: false,
    unlockedEvents: [],
    eventPackageUrls: {}
  };
}

function loadConfig() {
  const defaults = getDefaultConfig();
  if (!fs.existsSync(configPath)) return defaults;
  try {
    const stored = JSON.parse(fs.readFileSync(configPath, "utf8"));
    return {
      ...defaults,
      ...stored,
      ram: clampRam(stored.ram || defaults.ram),
      mcFolder: stored.mcFolder || defaults.mcFolder,
      launchBehavior: ["hide", "keep-open", "close"].includes(stored.launchBehavior) ? stored.launchBehavior : defaults.launchBehavior,
      showLaunchLogs: !!stored.showLaunchLogs,
      unlockedEvents: Array.isArray(stored.unlockedEvents)
        ? stored.unlockedEvents.filter(value => typeof value === "string")
        : [],
      eventPackageUrls: stored.eventPackageUrls && typeof stored.eventPackageUrls === "object"
        ? Object.fromEntries(
            Object.entries(stored.eventPackageUrls)
              .filter(([eventId, packageUrl]) => typeof eventId === "string" && typeof packageUrl === "string")
          )
        : {}
    };
  } catch {
    return defaults;
  }
}

function getConfigForRenderer() {
  return {
    ...loadConfig(),
    system: {
      ram: getSystemRamInfo(),
      platform: process.platform,
      arch: process.arch,
      launcherVersion: app.getVersion(),
      dataDir
    }
  };
}

function validateMinecraftFolder(folderPath) {
  if (!folderPath || !fs.existsSync(folderPath)) {
    return { ok: false, message: "La carpeta no existe." };
  }
  const stat = fs.statSync(folderPath);
  if (!stat.isDirectory()) {
    return { ok: false, message: "La ruta no es una carpeta." };
  }
  const versionsPath = path.join(folderPath, "versions");
  if (!fs.existsSync(versionsPath)) {
    return { ok: false, message: "No se encontro la carpeta versions." };
  }
  return { ok: true, message: "Carpeta .minecraft valida." };
}

function applyLaunchWindowBehavior(cfg) {
  if (cfg.launchBehavior === "keep-open") return;
  if (cfg.launchBehavior === "close") {
    setTimeout(() => {
      if (activeMinecraftLaunches > 0) {
        hideLauncherWindow();
        return;
      }
      app.quit();
    }, 3000);
    return;
  }
  scheduleHideLauncherWindow(10000);
}

function cleanMinecraftLogLine(value) {
  return String(value || "").replace(/\u001b\[[0-9;]*m/g, "").trim();
}

function cleanServerInfo(value) {
  return String(value || "")
    .replace(/^\s*["']?/, "")
    .replace(/["']?\s*$/, "")
    .replace(/\s+$/, "")
    .split(/\r?\n/)[0]
    .trim();
}

function createMinecraftRpcTracker(versionNumber, onReady, rpcContext = {}) {
  const state = {
    mode: "preparing",
    server: "",
    lastKey: "",
    lastRpcKey: ""
  };

  function publish(nextMode, next = {}) {
    state.mode = nextMode || state.mode;
    if (Object.prototype.hasOwnProperty.call(next, "server")) state.server = next.server || "";

    const key = `${state.mode}|${state.server}`;
    const stateChanged = key !== state.lastKey;
    state.lastKey = key;

    if (stateChanged && ["menu", "server", "singleplayer"].includes(state.mode) && typeof onReady === "function") {
      onReady(state.mode);
    }

    // El mod entrega dimension y XP con mas precision. Los logs quedan como respaldo.
    if (hasRecentMinecraftTelemetry()) return;
    if (key === state.lastRpcKey) return;
    state.lastRpcKey = key;

    if (state.mode === "server") {
      setServerActivity(state.server, versionNumber, "", rpcContext);
      return;
    }
    if (state.mode === "singleplayer") {
      setMundoActivity(versionNumber, "", rpcContext);
      return;
    }
    if (state.mode === "menu") {
      setMinecraftActivity(versionNumber, rpcContext);
      return;
    }
    setPreparingActivity(versionNumber, rpcContext);
  }

  publish("preparing");

  return function trackMinecraftRpc(rawLine) {
    const line = cleanMinecraftLogLine(rawLine);
    if (!line) return;

    if (
      line.includes("title_screen") ||
      line.includes("Created: 1024x512x4 minecraft:textures/atlas") ||
      line.includes("Reloading ResourceManager")
    ) {
      publish("menu", { server: "" });
      return;
    }

    if (line.includes("Connecting to ")) {
      const serverInfo = cleanServerInfo(line.split("Connecting to ").pop());
      publish("server", { server: serverInfo });
      return;
    }

    if (
      line.includes("[Server thread/INFO]: Starting integrated minecraft server") ||
      line.includes("[Server thread/INFO]: Preparing start region") ||
      line.includes("[Server thread/INFO]: Preparing level") ||
      line.includes("[Server thread/INFO]: Loading")
    ) {
      publish("singleplayer", { server: "" });
      return;
    }

    if (
      line.includes("Stopping!") ||
      line.includes("Shutdown complete") ||
      line.includes("All dimensions are saved")
    ) {
      publish("menu", { server: "" });
    }
  };
}

function safeFileName(value) {
  return String(value || "player").replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 48) || "player";
}

function getOfflineUuid(username) {
  const hash = crypto.createHash("md5").update(`OfflinePlayer:${username}`).digest();
  hash[6] = (hash[6] & 0x0f) | 0x30;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function getUnsignedUuid(uuid) {
  return String(uuid || "").replace(/-/g, "");
}

function getLocalSkinKeys() {
  if (fs.existsSync(localSkinKeysPath)) {
    try {
      const keys = readProtectedJson(localSkinKeysPath);
      if (!keys?.publicKey || !keys?.privateKey) {
        throw new Error("El archivo cifrado de claves de skins esta incompleto");
      }
      if (fs.existsSync(legacyLocalSkinKeysPath)) {
        fs.unlinkSync(legacyLocalSkinKeysPath);
      }
      return keys;
    } catch (err) {
      if (!fs.existsSync(legacyLocalSkinKeysPath)) throw err;
      fs.renameSync(localSkinKeysPath, `${localSkinKeysPath}.corrupt-${Date.now()}`);
    }
  }

  if (fs.existsSync(legacyLocalSkinKeysPath)) {
    const legacyKeys = JSON.parse(fs.readFileSync(legacyLocalSkinKeysPath, "utf8"));
    if (!legacyKeys?.publicKey || !legacyKeys?.privateKey) {
      throw new Error("El archivo antiguo de claves de skins esta incompleto");
    }
    writeProtectedJson(localSkinKeysPath, legacyKeys, "local-skin-signing-keys");
    readProtectedJson(localSkinKeysPath);
    fs.unlinkSync(legacyLocalSkinKeysPath);
    return legacyKeys;
  }

  const keys = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" }
  });
  writeProtectedJson(localSkinKeysPath, keys, "local-skin-signing-keys");
  return keys;
}

function signTextureValue(value) {
  const { privateKey } = getLocalSkinKeys();
  const signer = crypto.createSign("RSA-SHA1");
  signer.update(value);
  signer.end();
  return signer.sign(privateKey, "base64");
}

function getAccountByName(username) {
  return loadAccounts().find(acc => acc.username === username) || null;
}

function getSkinPathForAccount(account) {
  if (!account || !account.skin) return null;
  const skinPath = path.resolve(account.skin);
  const skinRoot = path.resolve(skinsDir);
  if (!skinPath.toLowerCase().startsWith(skinRoot.toLowerCase())) return null;
  return fs.existsSync(skinPath) ? skinPath : null;
}

function getImageDataUrl(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const ext = path.extname(filePath).toLowerCase() === ".jpg" ? "jpeg" : "png";
  return `data:image/${ext};base64,${fs.readFileSync(filePath).toString("base64")}`;
}

function getCachedPremiumSkinPath(username) {
  return path.join(premiumSkinsDir, `${safeFileName(username)}.png`);
}

function getSkinUrlFromProfile(profile) {
  const active = Array.isArray(profile?.skins)
    ? profile.skins.find(skin => skin.state === "ACTIVE" && skin.url) || profile.skins.find(skin => skin.url)
    : null;
  if (active?.url) return active.url;

  const texturesProperty = Array.isArray(profile?.properties)
    ? profile.properties.find(prop => prop.name === "textures" && prop.value)
    : null;
  if (!texturesProperty) return null;

  try {
    const decoded = JSON.parse(Buffer.from(texturesProperty.value, "base64").toString("utf8"));
    return decoded?.textures?.SKIN?.url || null;
  } catch {
    return null;
  }
}

async function fetchPremiumSkinUrl(account) {
  const username = account?.username;
  const { saved } = loadPremiumAuth(username);

  if (saved?.access_token) {
    try {
      const profileRes = await fetch("https://api.minecraftservices.com/minecraft/profile", {
        headers: { "Authorization": `Bearer ${saved.access_token}` }
      });
      if (profileRes.ok) {
        const profile = await profileRes.json();
        const profileSkinUrl = getSkinUrlFromProfile(profile);
        if (profileSkinUrl) return profileSkinUrl;
      }
    } catch (err) {
      console.warn(`No se pudo consultar skin premium de ${username}:`, err.message);
    }
  }

  const uuid = getUnsignedUuid(saved?.uuid || account?.uuid);
  if (!uuid) return null;

  try {
    const sessionRes = await fetch(`https://sessionserver.mojang.com/session/minecraft/profile/${uuid}`);
    if (!sessionRes.ok) return null;
    const sessionProfile = await sessionRes.json();
    return getSkinUrlFromProfile(sessionProfile);
  } catch (err) {
    console.warn(`No se pudo consultar sessionserver para ${username}:`, err.message);
    return null;
  }
}

async function getPremiumSkinDataUrl(account) {
  const username = account?.username;
  const cachePath = getCachedPremiumSkinPath(username);

  try {
    const skinUrl = await fetchPremiumSkinUrl(account);
    if (skinUrl) {
      const skinRes = await fetch(skinUrl);
      if (skinRes.ok) {
        const buffer = Buffer.from(await skinRes.arrayBuffer());
        if (buffer.length > 128) {
          fs.mkdirSync(premiumSkinsDir, { recursive: true });
          fs.writeFileSync(cachePath, buffer);
          return `data:image/png;base64,${buffer.toString("base64")}`;
        }
      }
    }
  } catch (err) {
    console.warn(`No se pudo descargar skin premium de ${username}:`, err.message);
  }

  return getImageDataUrl(cachePath);
}

function getSkinHashForPath(skinPath) {
  return crypto.createHash("sha256").update(fs.readFileSync(skinPath)).digest("hex");
}

function makeTextureProperty(account) {
  const username = account?.username || "Invitado";
  const uuid = getUnsignedUuid(account?.uuid || getOfflineUuid(username));
  const skinPath = getSkinPathForAccount(account);
  if (!skinPath || !localSkinServerUrl) return null;

  const hash = getSkinHashForPath(skinPath);
  const texturePayload = {
    timestamp: Date.now(),
    profileId: uuid,
    profileName: username,
    textures: {
      SKIN: {
        url: `${localSkinServerUrl}/textures/${hash}.png`
      }
    }
  };
  const value = Buffer.from(JSON.stringify(texturePayload), "utf8").toString("base64");
  return {
    name: "textures",
    value,
    signature: signTextureValue(value)
  };
}

function buildLocalProfile(account, includeSignature = true) {
  const username = account?.username || "Invitado";
  const id = getUnsignedUuid(account?.uuid || getOfflineUuid(username));
  const texture = makeTextureProperty({ ...account, uuid: id });
  const properties = [];
  if (texture) {
    properties.push(includeSignature ? texture : { name: texture.name, value: texture.value });
  }
  return { id, name: username, properties };
}

function findAccountByUuidOrName(value) {
  const needle = String(value || "").replace(/-/g, "").toLowerCase();
  return loadAccounts().find(acc => {
    const uuid = getUnsignedUuid(acc.uuid || getOfflineUuid(acc.username)).toLowerCase();
    return uuid === needle || String(acc.username || "").toLowerCase() === needle;
  }) || null;
}

function sendJson(res, statusCode, body) {
  const data = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(data),
    "Access-Control-Allow-Origin": "*"
  });
  res.end(data);
}

function sendNoContent(res) {
  res.writeHead(204, { "Access-Control-Allow-Origin": "*" });
  res.end();
}

function collectRequestBody(req) {
  return new Promise(resolve => {
    let body = "";
    req.on("data", chunk => {
      body += chunk;
      if (body.length > 1024 * 1024) req.destroy();
    });
    req.on("end", () => resolve(body));
    req.on("error", () => resolve(""));
  });
}

async function handleLocalSkinRequest(req, res) {
  const requestUrl = new URL(req.url, localSkinServerUrl || `http://127.0.0.1:${localSkinServerPort}`);

  if (req.method === "GET" && requestUrl.pathname === "/") {
    const { publicKey } = getLocalSkinKeys();
    return sendJson(res, 200, {
      meta: {
        serverName: "Su-Ha Local Skins",
        implementationName: "suha-launcher-local-skins",
        implementationVersion: "1"
      },
      skinDomains: ["127.0.0.1", "localhost"],
      signaturePublickey: publicKey
    });
  }

  if (req.method === "GET" && requestUrl.pathname.startsWith("/textures/")) {
    const requestedHash = path.basename(requestUrl.pathname).replace(/\.png$/i, "");
    const account = loadAccounts().find(acc => {
      const skinPath = getSkinPathForAccount(acc);
      return skinPath && getSkinHashForPath(skinPath) === requestedHash;
    });
    const skinPath = getSkinPathForAccount(account);
    if (!skinPath) return sendNoContent(res);

    res.writeHead(200, {
      "Content-Type": "image/png",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*"
    });
    return fs.createReadStream(skinPath).pipe(res);
  }

  const profileMatch = requestUrl.pathname.match(/^\/sessionserver\/session\/minecraft\/profile\/([^/]+)$/);
  if (req.method === "GET" && profileMatch) {
    const account = findAccountByUuidOrName(profileMatch[1]);
    if (!account) return sendNoContent(res);
    const unsigned = requestUrl.searchParams.get("unsigned") !== "false";
    return sendJson(res, 200, buildLocalProfile(account, !unsigned));
  }

  if (req.method === "POST" && requestUrl.pathname === "/api/profiles/minecraft") {
    const body = await collectRequestBody(req);
    let names = [];
    try { names = JSON.parse(body); } catch {}
    const profiles = Array.isArray(names)
      ? names.map(name => findAccountByUuidOrName(name)).filter(Boolean).map(acc => ({
        id: getUnsignedUuid(acc.uuid || getOfflineUuid(acc.username)),
        name: acc.username
      }))
      : [];
    return sendJson(res, 200, profiles);
  }

  if (req.method === "POST" && requestUrl.pathname.endsWith("/join")) return sendNoContent(res);
  if (req.method === "GET" && requestUrl.pathname.endsWith("/hasJoined")) {
    const username = requestUrl.searchParams.get("username");
    const account = findAccountByUuidOrName(username);
    return account ? sendJson(res, 200, buildLocalProfile(account, true)) : sendNoContent(res);
  }
  if (req.method === "POST" && ["/authserver/validate", "/authserver/invalidate", "/authserver/signout"].includes(requestUrl.pathname)) {
    return sendNoContent(res);
  }

  return sendNoContent(res);
}

function ensureLocalSkinServer() {
  if (localSkinServerUrl) return Promise.resolve(localSkinServerUrl);
  fs.mkdirSync(skinsDir, { recursive: true });
  getLocalSkinKeys();

  return new Promise(resolve => {
    localSkinServer = nativeHttp.createServer((req, res) => {
      handleLocalSkinRequest(req, res).catch(err => {
        console.error("Error en servidor local de skins:", err);
        sendNoContent(res);
      });
    });
    localSkinServer.on("error", err => {
      console.error("No se pudo iniciar servidor local de skins:", err);
      resolve(null);
    });
    localSkinServer.listen(localSkinServerPort, "127.0.0.1", () => {
      localSkinServerUrl = `http://127.0.0.1:${localSkinServerPort}`;
      console.log("Servidor local de skins:", localSkinServerUrl);
      resolve(localSkinServerUrl);
    });
  });
}

function getAuthlibInjectorPath() {
  const candidates = [
    path.join(authlibDir, authlibInjectorFileName),
    path.join(__dirname, authlibInjectorFileName)
  ];
  return candidates.find(candidate => fs.existsSync(candidate)) || null;
}

async function ensureAuthlibInjector(sender) {
  const existing = getAuthlibInjectorPath();
  if (existing) return existing;

  fs.mkdirSync(authlibDir, { recursive: true });
  const dest = path.join(authlibDir, authlibInjectorFileName);
  try {
    sender?.send("game-status", "Descargando authlib-injector para skins offline...");
    await downloadFile(authlibInjectorDownloadUrl, dest);
    sender?.send("game-status", "authlib-injector instalado correctamente");
    return dest;
  } catch (err) {
    try { if (fs.existsSync(dest)) fs.unlinkSync(dest); } catch {}
    sender?.send("game-status", `No se pudo descargar authlib-injector: ${err.message}`);
    sender?.send("game-status", `Puedes ponerlo manualmente en: ${dest}`);
    return null;
  }
}

async function getOfflineSkinLaunchData(account, sender) {
  const stored = getAccountByName(account.username) || account;
  const uuid = getOfflineUuid(stored.username || account.username || "Invitado");
  stored.uuid = getUnsignedUuid(uuid);
  const skinPath = getSkinPathForAccount(stored);
  const customArgs = [];

  if (skinPath) {
    const serverUrl = await ensureLocalSkinServer();
    const injectorPath = await ensureAuthlibInjector(sender);
    if (serverUrl && injectorPath) {
      customArgs.push("-Dauthlibinjector.noShowServerName");
      customArgs.push(`-javaagent:${injectorPath}=${serverUrl}`);
      sender?.send("game-status", "Skins locales activadas con authlib-injector");
    } else if (!injectorPath) {
      fs.mkdirSync(authlibDir, { recursive: true });
      sender?.send("game-status", `Skin guardada. Falta ${authlibInjectorFileName} en: ${path.join(authlibDir, authlibInjectorFileName)}`);
    }
  } else {
    sender?.send("game-status", "Esta cuenta offline no tiene skin guardada.");
  }

  const texture = localSkinServerUrl ? makeTextureProperty(stored) : null;
  return {
    uuid: stored.uuid,
    customArgs,
    userProperties: texture ? JSON.stringify({ textures: [texture.value] }) : "{}"
  };
}

let mainWindow;
let tray = null;
let hideTimer = null;
let activeMinecraftLaunches = 0;
let appIsQuitting = false;
let closeChoicePending = false;
const singleInstanceLock = app.requestSingleInstanceLock();

if (!singleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    showLauncherWindow();
  });
}

function hideLauncherWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.hide();
  mainWindow.setSkipTaskbar(true);
}

function showLauncherWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (hideTimer) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
  mainWindow.setSkipTaskbar(false);
  mainWindow.show();
  mainWindow.focus();
}

function scheduleHideLauncherWindow(delayMs = 10000) {
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    hideTimer = null;
    hideLauncherWindow();
  }, delayMs);
}

function setMinecraftRunningDelta(delta) {
  activeMinecraftLaunches = Math.max(0, activeMinecraftLaunches + delta);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("minecraft-running-changed", activeMinecraftLaunches > 0);
  }
}

function cleanupStaleUpdaterPending() {
  const pendingDir = path.join(app.getPath("userData"), "..", "suha-launcher-updater", "pending");
  try {
    if (fs.existsSync(pendingDir)) {
      fs.rmSync(pendingDir, { recursive: true, force: true });
    }
  } catch (err) {
    console.warn("No se pudo limpiar pending del updater:", err.message);
  }
}

function createTray() {
  if (tray) return;
  const iconPath = path.join(__dirname, "icon.ico");
  tray = new Tray(iconPath);
  tray.setToolTip("Su-Ha Launcher");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Mostrar launcher", click: () => showLauncherWindow() },
    { label: "Salir", click: () => app.quit() }
  ]));
  tray.on("click", () => showLauncherWindow());
}

//  Crear ventana principal
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    }
  });

  mainWindow.setMenu(null);
  mainWindow.on("close", event => {
    if (appIsQuitting) return;

    if (activeMinecraftLaunches > 0) {
      event.preventDefault();
      hideLauncherWindow();
      return;
    }

    event.preventDefault();
    if (closeChoicePending) {
      closeChoicePending = false;
      appIsQuitting = true;
      app.quit();
      return;
    }
    closeChoicePending = true;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("show-close-launcher-modal");
    }
  });
  if (protectedStorageStartupError) {
    mainWindow.webContents.once("did-finish-load", () => {
      mainWindow.webContents.send(
        "game-status",
        `Error protegiendo las sesiones guardadas: ${protectedStorageStartupError.message}`
      );
    });
  }
  mainWindow.loadFile(path.join(__dirname, "index.html"));
}
app.on("before-quit", () => {
  appIsQuitting = true;
  stopRpcBridge();
});

ipcMain.on("close-launcher-background", () => {
  closeChoicePending = false;
  hideLauncherWindow();
});

ipcMain.on("close-launcher-now", () => {
  closeChoicePending = false;
  appIsQuitting = true;
  app.quit();
});

ipcMain.on("close-launcher-cancel", () => {
  closeChoicePending = false;
});

app.whenReady().then(() => {
  if (!singleInstanceLock) return;
  Menu.setApplicationMenu(null);
  try {
    migrateSensitiveStorage();
  } catch (err) {
    protectedStorageStartupError = err;
    console.error("No se pudo completar la migracion de datos sensibles:", err.message);
  }
  preferLauncherIntegratedGpu();
  createWindow();
  createTray();
  startRpcBridge(setMinecraftTelemetryActivity).catch(err => {
    console.warn("No se pudo iniciar el RPC bridge local:", err.message);
  });

  if (app.isPackaged) {
    launcherUpdateCheckState = "checking";
    // ConfiguraciÃ³n del autoUpdater
    autoUpdater.autoDownload = false;   // No descargar automÃ¡ticamente
    autoUpdater.allowPrerelease = false;
    cleanupStaleUpdaterPending();

    // Solo consulta si hay actualizaciones disponibles
    autoUpdater.checkForUpdates();

    if (mainWindow) {
      mainWindow.webContents.send("game-status", "Buscando actualizaciones...");
    }
  } else {
    launcherUpdateCheckState = "disabled";
    if (mainWindow) {
      mainWindow.webContents.send("game-status", "Modo desarrollo: autoâ€‘update deshabilitado");
      if (rendererReadyForUpdates) {
        mainWindow.webContents.send("launcher-update-check-complete", { state: launcherUpdateCheckState });
      }
    }
  }
});

// Cuando hay una actualizaciÃ³n disponible
autoUpdater.on("update-available", (info) => {
  launcherUpdateCheckState = "available";
  pendingLauncherUpdateInfo = info || {};
  if (rendererReadyForUpdates && mainWindow) {
    mainWindow.webContents.send("update-available", info);
  }
});

ipcMain.on("renderer-ready-for-updates", event => {
  rendererReadyForUpdates = true;
  if (pendingLauncherUpdateInfo) {
    event.sender.send("update-available", pendingLauncherUpdateInfo);
  } else if (launcherUpdateCheckState !== "checking") {
    event.sender.send("launcher-update-check-complete", { state: launcherUpdateCheckState });
  }
});

// Cuando no hay actualizaciones
autoUpdater.on("update-not-available", () => {
  launcherUpdateCheckState = "current";
  if (mainWindow) {
    mainWindow.webContents.send("game-status", "No hay actualizaciones disponibles");
    if (rendererReadyForUpdates) {
      mainWindow.webContents.send("launcher-update-check-complete", { state: launcherUpdateCheckState });
    }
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
  // llamamos quitAndInstall aquÃ­, el reinicio lo hace el botÃ³n en el modal
});

// Errores
autoUpdater.on("error", (err) => {
  launcherUpdateCheckState = "error";
  if (mainWindow) {
    mainWindow.webContents.send("game-status", `Error de actualizaciÃ³n: ${err.message}`);
    mainWindow.webContents.send("update-error", err.message);
    if (rendererReadyForUpdates) {
      mainWindow.webContents.send("launcher-update-check-complete", { state: launcherUpdateCheckState });
    }
  }
});

//  Canal IPC para confirmar actualizaciÃ³n desde el renderer
ipcMain.on("confirm-update", () => {
  autoUpdater.downloadUpdate(); // empieza descarga solo si el usuario acepta
});

//  Canal IPC para reiniciar el launcher despuÃ©s de la descarga
ipcMain.on("restart-app", () => {
  autoUpdater.quitAndInstall();
});

//  Manejo de cuentas
ipcMain.handle("get-accounts", async () => loadAccounts());
ipcMain.handle("get-skin-preview", async (event, username) => {
  const account = getAccountByName(username);
  const skinPath = getSkinPathForAccount(account);
  if (!skinPath) return null;
  const serverUrl = await ensureLocalSkinServer();
  if (!serverUrl) return null;
  const hash = getSkinHashForPath(skinPath);
  return `${serverUrl}/textures/${hash}.png`;
});

ipcMain.handle("get-account-head", async (event, payload) => {
  const username = payload?.username;
  if (!username) return { skinDataUrl: null, source: "steve" };

  const stored = getAccountByName(username) || payload;
  const accountType = String(stored.type || payload?.type || "").toLowerCase();

  if (accountType === "offline") {
    const skinPath = getSkinPathForAccount(stored);
    return {
      skinDataUrl: getImageDataUrl(skinPath),
      source: skinPath ? "offline" : "steve"
    };
  }

  if (accountType === "premium") {
    const skinDataUrl = await getPremiumSkinDataUrl(stored);
    return {
      skinDataUrl,
      source: skinDataUrl ? "premium" : "steve"
    };
  }

  return { skinDataUrl: null, source: "steve" };
});

function upsertAccount(account, sender) {
  const accounts = loadAccounts();
  const idx = accounts.findIndex(a => a.username === account.username);

  if (idx === -1) {
    accounts.push({
      username: account.username,
      type: account.type,
      uuid: account.type === "offline" ? getUnsignedUuid(getOfflineUuid(account.username)) : (account.uuid || account.authData?.uuid),
      //  si es offline, guarda tambiÃ©n un marcador
      skin: account.skin || null
    });
  } else {
    accounts[idx].type = account.type;
    if (account.type === "offline" && !accounts[idx].uuid) accounts[idx].uuid = getUnsignedUuid(getOfflineUuid(account.username));
    if (account.type === "premium" && !accounts[idx].uuid) accounts[idx].uuid = account.uuid || account.authData?.uuid;
    if (account.skin) accounts[idx].skin = account.skin;
  }

  saveAccounts(accounts);

  sender.send("game-status", ` Cuenta ${account.type} ${account.username} aÃ±adida/actualizada`);
}

ipcMain.on("add-account", (event, account) => {
  const username = String(account?.username || "").trim();
  if (!username || account?.type !== "offline") {
    event.sender.send("game-status", "La interfaz solo puede agregar cuentas offline.");
    return;
  }
  upsertAccount({ username, type: "offline" }, event.sender);
});

ipcMain.on("save-skin", (event, payload) => {
  const username = String(payload?.username || "").trim();
  const sourcePath = payload?.skinPath ? path.resolve(payload.skinPath) : "";
  if (!username || !sourcePath || !fs.existsSync(sourcePath)) {
    event.sender.send("game-status", "No se pudo guardar la skin: archivo invalido");
    return;
  }
  const sourceStats = fs.statSync(sourcePath);
  if (!sourceStats.isFile() || sourceStats.size > 5 * 1024 * 1024) {
    event.sender.send("game-status", "No se pudo guardar la skin: selecciona un PNG valido.");
    return;
  }
  const pngSignature = Buffer.alloc(8);
  const sourceFd = fs.openSync(sourcePath, "r");
  try {
    fs.readSync(sourceFd, pngSignature, 0, pngSignature.length, 0);
  } finally {
    fs.closeSync(sourceFd);
  }
  const isPng = pngSignature.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (!isPng) {
    event.sender.send("game-status", "No se pudo guardar la skin: selecciona un PNG valido.");
    return;
  }

  fs.mkdirSync(skinsDir, { recursive: true });
  const dest = path.join(skinsDir, `${safeFileName(username)}.png`);
  fs.copyFileSync(sourcePath, dest);

  const accounts = loadAccounts();
  const idx = accounts.findIndex(acc => acc.username === username);
  if (idx === -1) {
    accounts.push({ username, type: "offline", skin: dest });
  } else {
    accounts[idx].skin = dest;
    accounts[idx].uuid = getUnsignedUuid(accounts[idx].uuid || getOfflineUuid(username));
  }
  saveAccounts(accounts);

  event.sender.send("accounts-updated");
  event.sender.send("game-status", `Skin offline guardada para ${username}`);
});

ipcMain.handle("delete-account", async (event, payload) => {
  const username = typeof payload?.username === "string" ? payload.username.trim() : "";
  if (!username) {
    return { ok: false, error: "Nombre de cuenta invÃ¡lido." };
  }

  const accounts = loadAccounts();
  const idx = accounts.findIndex(acc => acc.username === username);
  if (idx === -1) {
    return { ok: false, error: "La cuenta no existe." };
  }

  const [removed] = accounts.splice(idx, 1);
  saveAccounts(accounts);

  if (removed && removed.type === "premium") {
    deletePremiumAuth(removed.username);
  }
  if (removed && removed.skin && fs.existsSync(removed.skin)) {
    try { fs.unlinkSync(removed.skin); } catch {}
  }

  event.sender.send("accounts-updated");
  event.sender.send("game-status", `Cuenta ${username} eliminada`);
  return { ok: true };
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
        mainWindow.webContents.send(
          "game-status",
          ` Error al obtener tokens: ${msTokens.error_description || msTokens.error || "respuesta invalida"}`
        );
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
  username: profile.name,
  name: profile.name,
  uuid: profile.id,
  xuid: xstsData.DisplayClaims.xui[0].xid,
  expires_on: Math.floor(Date.now() / 1000) + msTokens.expires_in,
  issued_at: Math.floor(Date.now() / 1000) // <-- NUEVO
};

      try {
        savePremiumAuth(profile.name, authData);
      } catch (err) {
        mainWindow.webContents.send("game-status", `No se pudo proteger la sesion premium: ${err.message}`);
        loginWin.close();
        return;
      }

      upsertAccount({
        username: profile.name,
        type: "premium",
        uuid: profile.id
      }, mainWindow.webContents);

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

ipcMain.handle("get-installed-version-profiles", async () => {
  const cfg = loadConfig();
  const versionsPath = path.join(cfg.mcFolder, "versions");
  if (!fs.existsSync(versionsPath)) return [];

  return fs.readdirSync(versionsPath, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => {
      const id = entry.name;
      const jsonPath = path.join(versionsPath, id, `${id}.json`);
      let versionJson = null;

      if (fs.existsSync(jsonPath)) {
        try {
          versionJson = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
        } catch {}
      }

      const searchable = [
        id,
        versionJson?.id,
        versionJson?.mainClass,
        ...(Array.isArray(versionJson?.libraries) ? versionJson.libraries.map(library => library?.name) : [])
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      let loader = "minecraft";
      if (searchable.includes("net.neoforged") || /(^|[-_])neoforge([-_]|$)/i.test(id)) {
        loader = "neoforge";
      } else if (searchable.includes("net.fabricmc") || /(^|[-_])fabric([-_]|$)/i.test(id)) {
        loader = "fabric";
      } else if (searchable.includes("net.minecraftforge") || /(^|[-_])forge([-_]|$)/i.test(id)) {
        loader = "forge";
      }

      return {
        id,
        loader,
        minecraftVersion: typeof versionJson?.inheritsFrom === "string"
          ? versionJson.inheritsFrom
          : id
      };
    });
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
          const supported = manifest.versions
            .filter(v => v.type === "release" || v.type === "snapshot")
            .map(v => ({ id: v.id, type: v.type, releaseTime: v.releaseTime || v.time || "" }));
          resolve(supported);
        } catch (err) { reject(err); }
      });
    }).on("error", err => reject(err));
  });
});

//  Instalar versiÃ³n
const forgePromotionsUrl = "https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json";

async function getForgeInstallCatalog() {
  const [promotions, minecraftManifest] = await Promise.all([
    fetchJson(forgePromotionsUrl),
    fetchJson("https://launchermeta.mojang.com/mc/game/version_manifest.json")
  ]);
  const byMinecraftVersion = new Map();

  Object.entries(promotions?.promos || {}).forEach(([key, forgeVersion]) => {
    const match = key.match(/^(.+)-(recommended|latest)$/);
    if (!match || typeof forgeVersion !== "string") return;
    const [, minecraftVersion, channel] = match;
    const current = byMinecraftVersion.get(minecraftVersion) || {
      id: minecraftVersion,
      type: "release",
      releaseTime: "",
      recommended: null,
      latest: null
    };
    current[channel] = forgeVersion;
    byMinecraftVersion.set(minecraftVersion, current);
  });

  const manifestOrder = new Map();
  (minecraftManifest?.versions || []).forEach((version, index) => {
    manifestOrder.set(version.id, index);
    const forgeEntry = byMinecraftVersion.get(version.id);
    if (forgeEntry) forgeEntry.releaseTime = version.releaseTime || version.time || "";
  });

  return [...byMinecraftVersion.values()]
    .filter(item => item.recommended || item.latest)
    .sort((a, b) => (manifestOrder.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (manifestOrder.get(b.id) ?? Number.MAX_SAFE_INTEGER));
}

ipcMain.handle("get-installable-forge-versions", async () => {
  return await getForgeInstallCatalog();
});

const fabricMetaBaseUrl = "https://meta.fabricmc.net/v2/versions";

async function getFabricInstallCatalog() {
  const [gameVersions, loaderVersions, minecraftManifest] = await Promise.all([
    fetchJson(`${fabricMetaBaseUrl}/game`),
    fetchJson(`${fabricMetaBaseUrl}/loader`),
    fetchJson("https://launchermeta.mojang.com/mc/game/version_manifest.json")
  ]);
  const releaseTimes = new Map((minecraftManifest?.versions || []).map(version => [
    version.id,
    version.releaseTime || version.time || ""
  ]));
  const latestLoader = Array.isArray(loaderVersions) ? loaderVersions[0]?.version : null;
  const stableLoader = Array.isArray(loaderVersions)
    ? loaderVersions.find(loader => loader?.stable)?.version || latestLoader
    : null;

  return {
    versions: (Array.isArray(gameVersions) ? gameVersions : []).map(version => ({
      id: version.version,
      type: version.stable ? "release" : "snapshot",
      releaseTime: releaseTimes.get(version.version) || ""
    })),
    loaders: {
      stable: stableLoader || null,
      latest: latestLoader || stableLoader || null
    }
  };
}

ipcMain.handle("get-installable-fabric-versions", async () => {
  return await getFabricInstallCatalog();
});

const neoForgeMavenBaseUrl = "https://maven.neoforged.net/releases/net/neoforged";

function compareNumericVersions(left, right) {
  const leftParts = String(left).split(/[^0-9]+/).filter(Boolean).map(Number);
  const rightParts = String(right).split(/[^0-9]+/).filter(Boolean).map(Number);
  const length = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (leftParts[index] || 0) - (rightParts[index] || 0);
    if (difference) return difference;
  }
  return 0;
}

function getMinecraftVersionFromNeoForgeVersion(neoForgeVersion) {
  const parts = String(neoForgeVersion).split(".");
  const major = Number(parts[0]);
  const minor = Number(parts[1]);
  if (!Number.isFinite(major) || !Number.isFinite(minor)) return null;

  if (major >= 26) {
    const minecraftPatch = Number(parts[2]);
    return Number.isFinite(minecraftPatch) && minecraftPatch > 0
      ? `${major}.${minor}.${minecraftPatch}`
      : `${major}.${minor}`;
  }

  if (major >= 20) {
    return minor > 0 ? `1.${major}.${minor}` : `1.${major}`;
  }
  return null;
}

function parseMavenMetadataVersions(xmlText) {
  return [...String(xmlText).matchAll(/<version>([^<]+)<\/version>/g)]
    .map(match => match[1].trim())
    .filter(Boolean);
}

async function getNeoForgeInstallCatalog() {
  const [neoForgeMetadata, legacyMetadata, minecraftManifest] = await Promise.all([
    fetchText(`${neoForgeMavenBaseUrl}/neoforge/maven-metadata.xml`),
    fetchText(`${neoForgeMavenBaseUrl}/forge/maven-metadata.xml`),
    fetchJson("https://launchermeta.mojang.com/mc/game/version_manifest.json")
  ]);
  const byMinecraftVersion = new Map();

  const addStableVersion = (minecraftVersion, neoForgeVersion, artifact) => {
    const hasPrereleaseSuffix = artifact === "forge"
      ? /-(?:beta|alpha|rc|pre)(?:[.\-]|$)/i.test(String(neoForgeVersion))
      : String(neoForgeVersion).includes("-");
    if (!minecraftVersion || hasPrereleaseSuffix) return;
    const existing = byMinecraftVersion.get(minecraftVersion);
    if (!existing || compareNumericVersions(neoForgeVersion, existing.neoforgeVersion) > 0) {
      byMinecraftVersion.set(minecraftVersion, {
        id: minecraftVersion,
        type: "release",
        releaseTime: "",
        neoforgeVersion: neoForgeVersion,
        artifact
      });
    }
  };

  parseMavenMetadataVersions(neoForgeMetadata).forEach(neoForgeVersion => {
    addStableVersion(getMinecraftVersionFromNeoForgeVersion(neoForgeVersion), neoForgeVersion, "neoforge");
  });
  parseMavenMetadataVersions(legacyMetadata)
    .filter(version => version.startsWith("1.20.1-"))
    .forEach(version => addStableVersion("1.20.1", version, "forge"));

  const manifestOrder = new Map();
  (minecraftManifest?.versions || []).forEach((version, index) => {
    manifestOrder.set(version.id, index);
    const entry = byMinecraftVersion.get(version.id);
    if (entry) entry.releaseTime = version.releaseTime || version.time || "";
  });

  return [...byMinecraftVersion.values()]
    .filter(entry => manifestOrder.has(entry.id))
    .sort((left, right) => manifestOrder.get(left.id) - manifestOrder.get(right.id));
}

ipcMain.handle("get-installable-neoforge-versions", async () => {
  return await getNeoForgeInstallCatalog();
});

async function installMinecraftBaseForLoader(versionId, mcFolder, sender, loader = "forge", progressEnd = 38) {
  sender.send("game-status", "Descargando manifest de Mojang...");
  const manifest = await fetchJson("https://launchermeta.mojang.com/mc/game/version_manifest.json");
  const versionInfo = manifest.versions.find(v => v.id === versionId);
  if (!versionInfo) throw new Error("Version de Minecraft no encontrada en manifest");

  sender.send("game-status", `Descargando JSON de version ${versionId}...`);
  const versionJson = await fetchJson(versionInfo.url);
  const versionDir = path.join(mcFolder, "versions", versionId);
  fs.mkdirSync(versionDir, { recursive: true });
  fs.writeFileSync(path.join(versionDir, `${versionId}.json`), JSON.stringify(versionJson, null, 2));

  const clientUrl = versionJson?.downloads?.client?.url;
  if (!clientUrl) throw new Error(`Minecraft ${versionId} no incluye una descarga de cliente compatible`);
  const jarPath = path.join(versionDir, `${versionId}.jar`);
  sender.send("game-status", `Descargando client.jar de ${versionId}...`);
  let lastInstallPercent = -1;
  await downloadFile(clientUrl, jarPath, progress => {
    const percent = Math.min(progressEnd, Math.round(10 + progress * (progressEnd - 10)));
    if (percent === lastInstallPercent) return;
    lastInstallPercent = percent;
    sender.send("version-install-progress", { versionId, percent, loader });
  });
}

function findInstalledForgeVersionId(mcFolder, mcVersion, forgeVersion) {
  const versionsDir = path.join(mcFolder, "versions");
  if (!fs.existsSync(versionsDir)) return null;
  const expectedId = `${mcVersion}-forge-${forgeVersion}`;
  const candidates = fs.readdirSync(versionsDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name);

  if (candidates.includes(expectedId) && fs.existsSync(path.join(versionsDir, expectedId, `${expectedId}.json`))) {
    return expectedId;
  }

  for (const candidate of candidates) {
    const jsonPath = path.join(versionsDir, candidate, `${candidate}.json`);
    if (!fs.existsSync(jsonPath)) continue;
    try {
      const json = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
      const searchable = [candidate, json.id, json.mainClass, ...(json.libraries || []).map(lib => lib?.name)]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      const matchesMinecraft = json.inheritsFrom === mcVersion || searchable.includes(mcVersion.toLowerCase());
      const matchesForge = searchable.includes("forge") && searchable.includes(forgeVersion.toLowerCase());
      if (matchesMinecraft && matchesForge) return candidate;
    } catch {}
  }
  return null;
}

ipcMain.on("install-version", async (event, versionId) => {
  const cfg = loadConfig();
  try {
    event.sender.send("game-status", `Descargando manifest de Mojang...`);
    const manifest = await fetchJson("https://launchermeta.mojang.com/mc/game/version_manifest.json");
    const versionInfo = manifest.versions.find(v => v.id === versionId);
    if (!versionInfo) throw new Error("VersiÃ³n no encontrada en manifest");

    event.sender.send("game-status", ` Descargando JSON de versiÃ³n ${versionId}...`);
    const versionJson = await fetchJson(versionInfo.url);

    const versionDir = path.join(cfg.mcFolder, "versions", versionId);
    if (!fs.existsSync(versionDir)) fs.mkdirSync(versionDir, { recursive: true });

    fs.writeFileSync(path.join(versionDir, `${versionId}.json`), JSON.stringify(versionJson, null, 2));

    const clientUrl = versionJson.downloads.client.url;
    const jarPath = path.join(versionDir, `${versionId}.jar`);
    event.sender.send("game-status", `Descargando client.jar de ${versionId}...`);
    let lastInstallPercent = -1;
    await downloadFile(clientUrl, jarPath, progress => {
      const percent = Math.min(98, Math.round(55 + progress * 43));
      if (percent === lastInstallPercent) return;
      lastInstallPercent = percent;
      event.sender.send("version-install-progress", { versionId, percent });
    });

    event.sender.send("game-status", `VersiÃ³n ${versionId} instalada correctamente`);
    mainWindow.webContents.send("version-installed", versionId);

  } catch (err) {
    console.error("Error instalando versiÃ³n:", err);
    event.sender.send("game-status", `Error instalando versiÃ³n ${versionId}: ${err.message}`);
  }
});
ipcMain.on("install-forge-version", async (event, payload) => {
  const cfg = loadConfig();
  const mcVersion = String(payload?.mcVersion || "").trim();
  const forgeVersion = String(payload?.forgeVersion || "").trim();
  const safeVersion = /^[0-9A-Za-z._+\-]+$/;

  try {
    if (!safeVersion.test(mcVersion) || !safeVersion.test(forgeVersion)) {
      throw new Error("La version seleccionada no es valida");
    }

    const catalog = await getForgeInstallCatalog();
    const catalogEntry = catalog.find(item => item.id === mcVersion);
    if (!catalogEntry || ![catalogEntry.recommended, catalogEntry.latest].includes(forgeVersion)) {
      throw new Error("La compilacion seleccionada ya no aparece en el catalogo oficial de Forge");
    }

    event.sender.send("version-install-progress", { versionId: mcVersion, percent: 8, loader: "forge" });
    const baseJsonPath = path.join(cfg.mcFolder, "versions", mcVersion, `${mcVersion}.json`);
    const baseJarPath = path.join(cfg.mcFolder, "versions", mcVersion, `${mcVersion}.jar`);
    const baseInstalled = fs.existsSync(baseJsonPath) && fs.existsSync(baseJarPath) && isValidZip(baseJarPath);
    if (!baseInstalled) {
      event.sender.send("game-status", `Preparando Minecraft ${mcVersion} antes de instalar Forge...`);
      await installMinecraftBaseForLoader(mcVersion, cfg.mcFolder, event.sender);
    } else {
      event.sender.send("version-install-progress", { versionId: mcVersion, percent: 38, loader: "forge" });
    }

    const javaPath = await ensureJavaForVersion(cfg.mcFolder, mcVersion, event.sender);
    event.sender.send("version-install-progress", { versionId: mcVersion, percent: 45, loader: "forge" });
    const forgeInstaller = await ensureForgeInstaller(mcVersion, forgeVersion, event.sender, progress => {
      const percent = Math.min(68, Math.round(45 + progress * 23));
      event.sender.send("version-install-progress", { versionId: mcVersion, percent, loader: "forge" });
    });

    event.sender.send("version-install-progress", { versionId: mcVersion, percent: 70, loader: "forge" });
    const installed = runForgeInstaller(javaPath, forgeInstaller, cfg.mcFolder, event.sender, true);
    if (!installed) throw new Error("El instalador oficial de Forge no pudo completar la instalacion");

    const forgeId = findInstalledForgeVersionId(cfg.mcFolder, mcVersion, forgeVersion);
    if (!forgeId) throw new Error("Forge termino, pero no se encontro el perfil instalado");
    await ensureForgeLibraries(cfg.mcFolder, mcVersion, forgeId, event.sender);
    event.sender.send("version-install-progress", { versionId: forgeId, percent: 98, loader: "forge" });
    event.sender.send("game-status", `Forge ${forgeVersion} para Minecraft ${mcVersion} instalado correctamente`);
    mainWindow.webContents.send("version-installed", forgeId);
  } catch (err) {
    console.error("Error instalando Forge:", err);
    event.sender.send("game-status", `Error instalando Forge ${mcVersion}-${forgeVersion}: ${err.message}`);
  }
});

ipcMain.on("install-fabric-version", async (event, payload) => {
  const cfg = loadConfig();
  const mcVersion = String(payload?.mcVersion || "").trim();
  const loaderVersion = String(payload?.loaderVersion || "").trim();
  const safeVersion = /^[0-9A-Za-z._+\-]+$/;
  const isSafePathSegment = value => !!value
    && value !== "."
    && value !== ".."
    && !/[\\/:*?"<>|\u0000-\u001f]/.test(value);

  try {
    if (!isSafePathSegment(mcVersion) || !safeVersion.test(loaderVersion)) {
      throw new Error("La version seleccionada no es valida");
    }

    const compatibleLoaders = await fetchJson(`${fabricMetaBaseUrl}/loader/${encodeURIComponent(mcVersion)}`);
    const selectedCombination = (Array.isArray(compatibleLoaders) ? compatibleLoaders : [])
      .find(item => item?.loader?.version === loaderVersion);
    if (!selectedCombination) {
      throw new Error("La version de Fabric Loader ya no es compatible con este Minecraft");
    }

    event.sender.send("version-install-progress", { versionId: mcVersion, percent: 8, loader: "fabric" });
    const baseJsonPath = path.join(cfg.mcFolder, "versions", mcVersion, `${mcVersion}.json`);
    const baseJarPath = path.join(cfg.mcFolder, "versions", mcVersion, `${mcVersion}.jar`);
    const baseInstalled = fs.existsSync(baseJsonPath) && fs.existsSync(baseJarPath) && isValidZip(baseJarPath);
    if (!baseInstalled) {
      event.sender.send("game-status", `Preparando Minecraft ${mcVersion} antes de instalar Fabric...`);
      await installMinecraftBaseForLoader(mcVersion, cfg.mcFolder, event.sender, "fabric", 42);
    } else {
      event.sender.send("version-install-progress", { versionId: mcVersion, percent: 42, loader: "fabric" });
    }

    event.sender.send("game-status", `Descargando perfil oficial de Fabric ${loaderVersion}...`);
    event.sender.send("version-install-progress", { versionId: mcVersion, percent: 55, loader: "fabric" });
    const profileUrl = `${fabricMetaBaseUrl}/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(loaderVersion)}/profile/json`;
    const profileJson = await fetchJson(profileUrl);
    const fabricId = String(profileJson?.id || `fabric-loader-${loaderVersion}-${mcVersion}`).trim();
    if (!isSafePathSegment(fabricId) || profileJson?.inheritsFrom !== mcVersion || !profileJson?.mainClass) {
      throw new Error("Fabric Meta devolvio un perfil incompleto o no valido");
    }

    const versionDir = path.join(cfg.mcFolder, "versions", fabricId);
    fs.mkdirSync(versionDir, { recursive: true });
    const profilePath = path.join(versionDir, `${fabricId}.json`);
    fs.writeFileSync(profilePath, JSON.stringify(profileJson, null, 2));

    event.sender.send("game-status", "Descargando librerias de Fabric...");
    event.sender.send("version-install-progress", { versionId: fabricId, percent: 68, loader: "fabric" });
    await ensureLibrariesFromVersionJson(profilePath, cfg.mcFolder, event.sender, "https://maven.fabricmc.net/");
    event.sender.send("version-install-progress", { versionId: fabricId, percent: 98, loader: "fabric" });
    event.sender.send("game-status", `Fabric Loader ${loaderVersion} para Minecraft ${mcVersion} instalado correctamente`);
    mainWindow.webContents.send("version-installed", fabricId);
  } catch (err) {
    console.error("Error instalando Fabric:", err);
    event.sender.send("game-status", `Error instalando Fabric ${mcVersion}-${loaderVersion}: ${err.message}`);
  }
});

ipcMain.on("install-neoforge-version", async (event, payload) => {
  const cfg = loadConfig();
  const mcVersion = String(
    typeof payload === "string"
      ? payload
      : (payload?.mcVersion || payload?.versionId || payload?.id || "")
  ).trim();
  let neoForgeVersion = "estable";
  const safeVersion = /^[0-9A-Za-z._+\-]+$/;

  try {
    if (!safeVersion.test(mcVersion)) {
      throw new Error("La version de Minecraft seleccionada no es valida");
    }

    const catalog = await getNeoForgeInstallCatalog();
    const catalogEntry = catalog.find(entry => entry.id === mcVersion);
    if (!catalogEntry) {
      throw new Error(`Minecraft ${mcVersion} no tiene una compilacion estable disponible de NeoForge`);
    }
    neoForgeVersion = catalogEntry.neoforgeVersion;

    event.sender.send("version-install-progress", { versionId: mcVersion, percent: 8, loader: "neoforge" });
    const baseJsonPath = path.join(cfg.mcFolder, "versions", mcVersion, `${mcVersion}.json`);
    const baseJarPath = path.join(cfg.mcFolder, "versions", mcVersion, `${mcVersion}.jar`);
    const baseInstalled = fs.existsSync(baseJsonPath) && fs.existsSync(baseJarPath) && isValidZip(baseJarPath);
    if (!baseInstalled) {
      event.sender.send("game-status", `Preparando Minecraft ${mcVersion} antes de instalar NeoForge...`);
      await installMinecraftBaseForLoader(mcVersion, cfg.mcFolder, event.sender, "neoforge", 38);
    } else {
      event.sender.send("version-install-progress", { versionId: mcVersion, percent: 38, loader: "neoforge" });
    }

    const javaPath = await ensureJavaForVersion(cfg.mcFolder, mcVersion, event.sender);
    event.sender.send("version-install-progress", { versionId: mcVersion, percent: 45, loader: "neoforge" });
    const installerPath = await ensureNeoForgeInstaller(catalogEntry, event.sender, progress => {
      const percent = Math.min(68, Math.round(45 + progress * 23));
      event.sender.send("version-install-progress", { versionId: mcVersion, percent, loader: "neoforge" });
    });

    event.sender.send("version-install-progress", { versionId: mcVersion, percent: 70, loader: "neoforge" });
    const installed = runNeoForgeInstaller(javaPath, installerPath, cfg.mcFolder, event.sender);
    if (!installed) throw new Error("El instalador oficial de NeoForge no pudo completar la instalacion");

    const profileId = findInstalledNeoForgeVersionId(cfg.mcFolder, catalogEntry);
    if (!profileId) throw new Error("NeoForge termino, pero no se encontro el perfil instalado");
    const profilePath = path.join(cfg.mcFolder, "versions", profileId, `${profileId}.json`);
    await ensureLibrariesFromVersionJson(profilePath, cfg.mcFolder, event.sender, "https://maven.neoforged.net/releases/");
    event.sender.send("version-install-progress", { versionId: profileId, percent: 98, loader: "neoforge" });
    event.sender.send("game-status", `NeoForge ${neoForgeVersion} para Minecraft ${mcVersion} instalado correctamente`);
    mainWindow.webContents.send("version-installed", profileId);
  } catch (err) {
    console.error("Error instalando NeoForge:", err);
    event.sender.send("game-status", `Error instalando NeoForge ${mcVersion}-${neoForgeVersion}: ${err.message}`);
  }
});

async function refreshMicrosoftToken(saved, username) {
  const CLIENT_ID = "00000000402b5328";
  const REDIRECT_URI = "https://login.microsoftonline.com/common/oauth2/nativeclient";

  if (!saved.refresh_token) {
    throw new Error("No hay refresh_token guardado");
  }
     //Are You Bored Yet of me right?...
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
  if (!msTokens.access_token) {
    throw new Error(msTokens.error_description || msTokens.error || "No se pudo refrescar el token");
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
  if (!xblData.Token) {
    throw new Error(xblData.XErr || xblData.Message || "No se pudo autenticar con Xbox Live");
  }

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
  if (!xstsData.Token || !xstsData.DisplayClaims?.xui?.[0]?.uhs) {
    throw new Error(xstsData.XErr || xstsData.Message || "No se pudo autorizar con XSTS");
  }

  const mcRes = await fetch("https://api.minecraftservices.com/authentication/login_with_xbox", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify({
      identityToken: `XBL3.0 x=${xstsData.DisplayClaims.xui[0].uhs};${xstsData.Token}`
    })
  });
  const mcData = await mcRes.json();
  if (!mcData.access_token) {
    throw new Error(mcData.errorMessage || mcData.error || "No se pudo obtener token de Minecraft");
  }

  // Actualiza authData con el token que Minecraft acepta para lanzar el juego.
  saved.access_token = mcData.access_token;
  saved.refresh_token = msTokens.refresh_token || saved.refresh_token;
  saved.expires_on = Math.floor(Date.now() / 1000) + (mcData.expires_in || msTokens.expires_in || 3600);
  saved.issued_at = Math.floor(Date.now() / 1000); // <-- NUEVO
  saved.username = saved.username || username || saved.name;
  saved.xuid = xstsData.DisplayClaims.xui[0].xid || saved.xuid || "";

  // Validar contra Minecraft
  const profileRes = await fetch("https://api.minecraftservices.com/minecraft/profile", {
    headers: { "Authorization": `Bearer ${saved.access_token}` }
  });
  const profile = await profileRes.json().catch(() => ({}));
  if (profileRes.status !== 200 || !profile.name) {
    throw new Error("Token refrescado invÃ¡lido para Minecraft");
  }
  saved.username = profile.name;
  saved.name = profile.name;
  saved.uuid = profile.id || saved.uuid;

  // Guardar de nuevo cifrado; ningun token renovado se escribe como JSON legible.
  savePremiumAuth(username || saved.username || saved.name, saved);

  return saved;
}

function loadPremiumAuth(username) {
  const authFile = getPremiumAuthPath(username);
  const legacyFile = getLegacyPremiumAuthPath(username);
  const fallbackFile = path.join(dataDir, "auth_undefined.json");
  let saved = null;

  if (fs.existsSync(authFile)) {
    saved = readProtectedJson(authFile);
  }

  if (fs.existsSync(legacyFile)) {
    migrateLegacyAuthFile(legacyFile, username);
    saved = readProtectedJson(authFile);
  }

  if (fs.existsSync(fallbackFile)) {
    try {
      const fallback = JSON.parse(fs.readFileSync(fallbackFile, "utf8"));
      const belongsToUser = !fallback.name || fallback.name === username || fallback.username === username;
      const fallbackIsNewer = !saved || (fallback.issued_at || fallback.expires_on || 0) > (saved.issued_at || saved.expires_on || 0);
      if (belongsToUser && fallbackIsNewer) {
        saved = { ...fallback, username: fallback.username || username };
        savePremiumAuth(username, saved);
      }
      // Aunque sea mas antiguo, no conservar tokens legibles.
      if (belongsToUser) fs.unlinkSync(fallbackFile);
    } catch {}
  }

  return { authFile, saved };
}



//  Obtener configuraciÃ³n actual
ipcMain.handle("get-config", async () => getConfigForRenderer());

// Guardar configuracion desde el renderer
ipcMain.on("save-config", (event, newConfig) => {
  const current = loadConfig();
  const merged = { ...current };
  if (newConfig && newConfig.ram) merged.ram = clampRam(newConfig.ram);
  if (newConfig && newConfig.mcFolder) merged.mcFolder = newConfig.mcFolder;
  if (newConfig && Object.prototype.hasOwnProperty.call(newConfig, "lastSelectedAccount")) {
    merged.lastSelectedAccount = newConfig.lastSelectedAccount || null;
  }
  if (newConfig && Object.prototype.hasOwnProperty.call(newConfig, "lastSelectedVersion")) {
    merged.lastSelectedVersion = newConfig.lastSelectedVersion || null;
  }
  if (newConfig && newConfig.launchBehavior) {
    merged.launchBehavior = ["hide", "keep-open", "close"].includes(newConfig.launchBehavior)
      ? newConfig.launchBehavior
      : current.launchBehavior;
  }
  if (newConfig && Object.prototype.hasOwnProperty.call(newConfig, "showLaunchLogs")) {
    merged.showLaunchLogs = !!newConfig.showLaunchLogs;
  }
  saveConfig(merged);
  if (!(newConfig && newConfig.silent)) {
    event.sender.send("game-status", "Configuracion guardada");
  }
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

ipcMain.handle("get-default-mc-folder", async () => getDefaultMcFolder());

ipcMain.handle("validate-mc-folder", async (event, folderPath) => {
  try {
    return validateMinecraftFolder(folderPath);
  } catch (err) {
    return { ok: false, message: err.message };
  }
});

ipcMain.handle("open-path", async (event, folderPath) => {
  const target = folderPath || dataDir;
  if (!target || !fs.existsSync(target)) {
    return { ok: false, message: "La ruta no existe." };
  }
  const error = await shell.openPath(target);
  return error ? { ok: false, message: error } : { ok: true };
});

ipcMain.handle("open-external", async (event, rawUrl) => {
  const allowedHosts = new Set([
    "spydchata.github.io",
    "discord.gg",
    "www.instagram.com"
  ]);

  try {
    const target = new URL(String(rawUrl || ""));
    if (target.protocol !== "https:" || !allowedHosts.has(target.hostname)) {
      return { ok: false, message: "Enlace externo no permitido." };
    }
    await shell.openExternal(target.toString());
    return { ok: true };
  } catch {
    return { ok: false, message: "Enlace externo invalido." };
  }
});

ipcMain.handle("open-events-folder", async () => {
  const eventsRoot = path.join(dataDir, "eventos");
  fs.mkdirSync(eventsRoot, { recursive: true });
  const error = await shell.openPath(eventsRoot);
  return error ? { ok: false, message: error } : { ok: true };
});

ipcMain.handle("clear-event-temp", async () => {
  const eventsRoot = path.join(dataDir, "eventos");
  if (!fs.existsSync(eventsRoot)) return { ok: true, removed: 0 };
  let removed = 0;
  const stack = [eventsRoot];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "_config_tmp") {
          fs.rmSync(fullPath, { recursive: true, force: true });
          removed += 1;
        } else {
          stack.push(fullPath);
        }
      } else if (/^(mods|config|event-package)\.zip$/i.test(entry.name)) {
        fs.rmSync(fullPath, { force: true });
        removed += 1;
      }
    }
  }
  return { ok: true, removed };
});

const eventosUrl = "https://raw.githubusercontent.com/Eliseo04L/peristiwa-su-ha/main/eventos.json";
const activeEventInstalls = new Set();
const protectedEventPasswordHashes = new Map([
  ["Z Hardcore", "8dde1de5f87c64bea42935ea390e244b754a541c7f4658bba8cdfc890bc98e1f"]
]);

function isEventUnlocked(eventName) {
  if (!protectedEventPasswordHashes.has(eventName)) return true;
  return loadConfig().unlockedEvents.includes(eventName);
}

async function fetchEventCatalog() {
  const res = await fetch(eventosUrl, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status} al consultar eventos`);
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error("El catalogo de eventos no contiene una lista valida");
  return data;
}

function isEventFinalized(catalogEvent) {
  return String(catalogEvent?.estado || "").trim().toLocaleLowerCase("es") === "finalizado";
}

function clearLocalEventRecords(eventName) {
  const cfg = loadConfig();
  const packageUrls = { ...(cfg.eventPackageUrls || {}) };
  const hadPackageUrl = Object.prototype.hasOwnProperty.call(packageUrls, eventName);
  const unlockedEvents = (cfg.unlockedEvents || []).filter(id => id !== eventName);
  const hadUnlock = unlockedEvents.length !== (cfg.unlockedEvents || []).length;

  if (!hadPackageUrl && !hadUnlock) return false;
  delete packageUrls[eventName];
  cfg.eventPackageUrls = packageUrls;
  cfg.unlockedEvents = unlockedEvents;
  saveConfig(cfg);
  return true;
}

function uninstallFinalizedEvents(catalog) {
  return catalog.map(catalogEvent => {
    if (!isEventFinalized(catalogEvent) || catalogEvent?.desinstalarAutomaticamente !== true) {
      return catalogEvent;
    }

    try {
      const eventName = normalizeEventId(catalogEvent.id);
      if (activeEventInstalls.has(eventName) || activeMinecraftLaunches > 0) {
        return {
          ...catalogEvent,
          localUninstallStatus: "deferred"
        };
      }

      const base = getEventBase(eventName);
      const hadEventFolder = fs.existsSync(base);
      if (hadEventFolder) {
        fs.rmSync(base, {
          recursive: true,
          force: true,
          maxRetries: 3,
          retryDelay: 200
        });
      }
      const hadLocalRecords = clearLocalEventRecords(eventName);
      return {
        ...catalogEvent,
        localUninstallStatus: hadEventFolder || hadLocalRecords ? "removed" : "not-installed"
      };
    } catch (err) {
      console.error(`No se pudo desinstalar automaticamente el evento ${catalogEvent?.id || ""}:`, err);
      return {
        ...catalogEvent,
        localUninstallStatus: "error"
      };
    }
  });
}

ipcMain.handle("get-eventos", async () => {
  try {
    const catalog = await fetchEventCatalog();
    return uninstallFinalizedEvents(catalog);
  } catch (err) {
    console.error("Error cargando eventos:", err);
    return [];
  }
});

ipcMain.handle("get-event-install-state", async (event, payload) => {
  try {
    const eventName = normalizeEventId(payload?.eventName);
    const mcVersion = String(payload?.minecraftVersion || "").trim();
    const forgeVersion = String(payload?.forgeVersion || "").trim();
    const safeVersion = /^[0-9A-Za-z._+\-]+$/;
    if (!safeVersion.test(mcVersion) || !safeVersion.test(forgeVersion)) {
      throw new Error("Las versiones del evento no son validas");
    }
    const state = getEventInstallState(eventName, mcVersion, forgeVersion);
    const currentPackageUrl = normalizeDownloadUrl(String(payload?.packageUrl || "").trim());
    let installedPackageUrl = getInstalledEventPackageUrl(eventName);
    if (state.installed && currentPackageUrl && !installedPackageUrl) {
      saveInstalledEventPackageUrl(eventName, currentPackageUrl);
      installedPackageUrl = currentPackageUrl;
    }
    return {
      ok: true,
      ...state,
      installedPackageUrl,
      updateAvailable: !!(
        state.installed
        && currentPackageUrl
        && installedPackageUrl
        && installedPackageUrl !== currentPackageUrl
      )
    };
  } catch (err) {
    return { ok: false, installed: false, message: err.message };
  }
});

ipcMain.handle("get-event-access", async (event, payload) => {
  try {
    const eventName = normalizeEventId(payload?.eventName);
    return {
      ok: true,
      requiresPassword: protectedEventPasswordHashes.has(eventName),
      unlocked: isEventUnlocked(eventName)
    };
  } catch (err) {
    return { ok: false, unlocked: false, message: err.message };
  }
});

ipcMain.handle("unlock-event", async (event, payload) => {
  try {
    const eventName = normalizeEventId(payload?.eventName);
    const expectedHash = protectedEventPasswordHashes.get(eventName);
    if (!expectedHash) return { ok: true, unlocked: true };
    const receivedHash = crypto.createHash("sha256")
      .update(String(payload?.password || ""), "utf8")
      .digest("hex");
    const matches = crypto.timingSafeEqual(
      Buffer.from(receivedHash, "hex"),
      Buffer.from(expectedHash, "hex")
    );
    if (!matches) return { ok: false, unlocked: false, message: "Contrasena incorrecta" };

    const cfg = loadConfig();
    cfg.unlockedEvents = [...new Set([...(cfg.unlockedEvents || []), eventName])];
    saveConfig(cfg);
    return { ok: true, unlocked: true };
  } catch (err) {
    return { ok: false, unlocked: false, message: err.message };
  }
});

ipcMain.handle("install-event", async (event, payload) => {
  const eventName = normalizeEventId(payload?.eventName);
  if (activeEventInstalls.has(eventName)) {
    return { ok: false, message: "Este evento ya se esta instalando" };
  }
  activeEventInstalls.add(eventName);

  const sendProgress = progress => event.sender.send("event-install-progress", {
    eventName,
    ...progress
  });

  try {
    const catalog = await fetchEventCatalog();
    const catalogEvent = catalog.find(item => String(item?.id || "").trim() === eventName);
    if (!catalogEvent) throw new Error("El evento ya no aparece en el catalogo");
    if (isEventFinalized(catalogEvent)) {
      throw new Error("El evento ha finalizado y ya no se puede instalar ni actualizar");
    }
    if (!isEventUnlocked(eventName)) throw new Error("El evento esta bloqueado. Ingresa la contrasena para continuar");

    const mcVersion = String(catalogEvent.minecraftVersion || "").trim();
    const forgeVersion = String(catalogEvent.forgeVersion || "").trim();
    const packageUrl = normalizeDownloadUrl(String(catalogEvent.packageUrl || "").trim());
    const safeVersion = /^[0-9A-Za-z._+\-]+$/;
    if (!safeVersion.test(mcVersion) || !safeVersion.test(forgeVersion)) {
      throw new Error("Minecraft o Forge tienen una version invalida en eventos.json");
    }
    if (!/^https:\/\//i.test(packageUrl)) {
      throw new Error("packageUrl debe ser un enlace HTTPS directo al ZIP");
    }

    const base = ensureEventDirs(eventName);
    const currentState = getEventInstallState(eventName, mcVersion, forgeVersion);
    let installedPackageUrl = getInstalledEventPackageUrl(eventName);
    if (currentState.installed && !installedPackageUrl) {
      saveInstalledEventPackageUrl(eventName, packageUrl);
      installedPackageUrl = packageUrl;
    }
    if (currentState.installed && installedPackageUrl === packageUrl) {
      return {
        ok: true,
        ...currentState,
        installedPackageUrl,
        updateAvailable: false,
        alreadyCurrent: true
      };
    }

    const packageOnlyUpdate = !!(
      currentState.installed
      && installedPackageUrl
      && installedPackageUrl !== packageUrl
    );

    if (packageOnlyUpdate) {
      sendProgress({
        phase: "update",
        percent: 0,
        message: `Actualizando archivos de ${catalogEvent.nombre || eventName}...`
      });
    } else {
      const baseJson = path.join(base, "versions", mcVersion, `${mcVersion}.json`);
      const baseJar = path.join(base, "versions", mcVersion, `${mcVersion}.jar`);
      const baseReady = fs.existsSync(baseJson) && fs.existsSync(baseJar) && isValidZip(baseJar);

      sendProgress({ phase: "minecraft", percent: 4, message: `Preparando Minecraft para ${catalogEvent.nombre || eventName}...` });
      if (!baseReady) {
        await installMinecraftBaseForLoader(mcVersion, base, event.sender, "event", 28);
      }

      sendProgress({ phase: "forge", percent: 30, message: `Preparando Forge ${forgeVersion}...` });
      const javaPath = await ensureJavaForVersion(base, mcVersion, event.sender);
      preferMinecraftHighPerformanceGpu(javaPath, event.sender);
      const forgeInstaller = await ensureForgeInstaller(mcVersion, forgeVersion, event.sender, (progress, stats) => {
        sendProgress({
          phase: "forge-download",
          percent: Math.round(30 + progress * 18),
          transferred: stats?.transferred || 0,
          total: stats?.total || 0,
          bytesPerSecond: stats?.bytesPerSecond || 0,
          message: `Descargando Forge ${forgeVersion}...`
        });
      });

      let forgeId = findInstalledForgeVersionId(base, mcVersion, forgeVersion);
      if (!forgeId) {
        sendProgress({ phase: "forge-install", percent: 50, message: `Instalando Forge ${forgeVersion}...` });
        const installed = runForgeInstaller(javaPath, forgeInstaller, base, event.sender, true);
        if (!installed) throw new Error("El instalador oficial de Forge no pudo completar la instalacion");
        forgeId = findInstalledForgeVersionId(base, mcVersion, forgeVersion);
      }
      if (!forgeId) throw new Error("Forge termino, pero no se encontro su perfil dentro del evento");

      await ensureMcLibraries(base, mcVersion, event.sender);
      await ensureForgeLibraries(base, mcVersion, forgeId, event.sender);
    }

    const zipPath = path.join(base, "event-package.zip");
    if (fs.existsSync(zipPath)) fs.rmSync(zipPath, { force: true });
    event.sender.send("game-status", `Descargando archivos de ${catalogEvent.nombre || eventName}...`);
    let lastProgressSent = 0;
    await downloadFile(packageUrl, zipPath, (progress, stats) => {
      const now = Date.now();
      if (now - lastProgressSent < 150 && progress < 1) return;
      lastProgressSent = now;
      sendProgress({
        phase: "package",
        percent: Math.round(progress * 100),
        transferred: stats?.transferred || 0,
        total: stats?.total || 0,
        bytesPerSecond: stats?.bytesPerSecond || 0,
        message: `Descargando ${catalogEvent.nombre || eventName}...`
      });
    });

    sendProgress({ phase: "extract", percent: 100, message: "Extrayendo archivos del evento..." });
    const packageZip = new AdmZip(zipPath);
    const entries = packageZip.getEntries();
    const unsafeEntry = entries.find(entry => {
      const name = String(entry.entryName || "").replace(/\\/g, "/");
      const normalized = path.posix.normalize(name);
      return normalized === ".." || normalized.startsWith("../") || path.posix.isAbsolute(normalized);
    });
    if (unsafeEntry) throw new Error(`El ZIP contiene una ruta no valida: ${unsafeEntry.entryName}`);
    const hasEventMod = entries.some(entry => {
      const name = String(entry.entryName || "").replace(/\\/g, "/").toLowerCase();
      return name.startsWith("mods/") && name.endsWith(".jar");
    });
    if (!hasEventMod) throw new Error("El ZIP no contiene archivos .jar dentro de mods/");

    ["mods", "config", "defaultconfigs", "resourcepacks", "shaderpacks"].forEach(folderName => {
      const target = path.join(base, folderName);
      if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
    });
    packageZip.extractAllTo(base, true);
    fs.rmSync(zipPath, { force: true });

    const state = getEventInstallState(eventName, mcVersion, forgeVersion);
    if (!state.installed) throw new Error("La extraccion termino, pero faltan mods o archivos de la instalacion");
    saveInstalledEventPackageUrl(eventName, packageUrl);
    event.sender.send("game-status", `${catalogEvent.nombre || eventName} instalado correctamente`);
    sendProgress({ phase: "complete", percent: 100, message: "Evento listo para jugar" });
    return {
      ok: true,
      ...state,
      installedPackageUrl: packageUrl,
      updateAvailable: false
    };
  } catch (err) {
    console.error("Error instalando evento:", err);
    try {
      const zipPath = path.join(getEventBase(eventName), "event-package.zip");
      if (fs.existsSync(zipPath)) fs.rmSync(zipPath, { force: true });
    } catch {}
    event.sender.send("game-status", `Error instalando evento: ${err.message}`);
    sendProgress({ phase: "error", percent: 0, message: err.message });
    return { ok: false, message: err.message };
  } finally {
    activeEventInstalls.delete(eventName);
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
      event.sender.send("game-status", `Error: la versiÃ³n ${versionNumber} no estÃ¡ descargada`);
      return;
    }

    const launchVersion = getLaunchVersionInfo(cfg.mcFolder, versionNumber);
    if (launchVersion.isCustomVersion) {
      event.sender.send("game-status", `Usando perfil modificado ${versionNumber} sobre Minecraft ${launchVersion.baseVersion}`);
      if (!fs.existsSync(launchVersion.baseJarPath)) {
        event.sender.send("game-status", `Error: falta el jar base ${launchVersion.baseVersion}. Instala Minecraft ${launchVersion.baseVersion} y vuelve a intentar.`);
        return;
      }
    }

    // Seleccion automatica de Java desde el JSON de la version.
    const javaPath = await ensureJavaForVersion(cfg.mcFolder, launchVersion.baseVersion, event.sender);
    preferMinecraftHighPerformanceGpu(javaPath, event.sender);

    event.sender.send("game-status", `Usando Java en: ${javaPath}`);

    try {
      const output = execSync(`"${javaPath}" -version 2>&1`, { encoding: "utf8", stdio: "pipe" });
      if (output.includes("32-Bit")) {
        event.sender.send("game-status", " Error: EstÃ¡s usando Java 32â€‘bits. Instala Java 64â€‘bits.");
        return;
      }
    } catch {
      event.sender.send("game-status", `No se pudo verificar Java en la ruta: ${javaPath}`);
      return;
    }

let authorization;
let customArgs = [];

if (account.type === "premium") {
  const { authFile, saved: loadedAuth } = loadPremiumAuth(account.username);
  if (!loadedAuth) {
    event.sender.send("game-status", `No hay datos de login premium para ${account.username}`);
    mainWindow.webContents.send("require-login");
    return;
  }

let saved = loadedAuth;
const now = Math.floor(Date.now() / 1000);
saved.username = saved.username || account.username;

// Si el token esta vencido o a punto de vencer, refrescar en silencio.
if (!saved.expires_on || saved.expires_on <= now + 300) {
  event.sender.send("game-status", " Token premium vencido o por vencer, refrescando...");
  try {
    saved = await refreshMicrosoftToken(saved, account.username);
    event.sender.send("game-status", " Token refrescado y validado correctamente");
  } catch (err) {
    event.sender.send("game-status", ` Token invalido, debes iniciar sesion nuevamente: ${err.message}`);
    deletePremiumAuth(account.username);
    mainWindow.webContents.send("require-login");
    return;
  }
} else if (!saved.username) {
  savePremiumAuth(account.username, saved);
}



  // Solo si pasÃ³ las validaciones anteriores se construye authorization
  authorization = {
    access_token: saved.access_token,
    client_token: saved.client_token || crypto.randomUUID(),
    uuid: saved.uuid,
    name: saved.name,
    user_properties: "{}",
    xuid: saved.xuid || ""
  };
}


 else {
      const offlineSkinData = await getOfflineSkinLaunchData(account, event.sender);
      authorization = {
        access_token: `offline-token-${offlineSkinData.uuid}`,
        client_token: crypto.randomUUID(),
        uuid: offlineSkinData.uuid,
        name: account.username || "Invitado",
        user_properties: offlineSkinData.userProperties,
        meta: { type: "legacy" }
      };
      customArgs = offlineSkinData.customArgs;
    }

      await startRpcBridge(setMinecraftTelemetryActivity);
      customArgs = [...customArgs, ...getRpcBridgeJvmArgs()];



      const opts = {
        authorization,
        root: cfg.mcFolder,
        version: launchVersion.version,
        memory: { max: `${cfg.ram}M`, min: "512M" },
      javaPath,
      customArgs,
      overrides: launchVersion.overrides || {}
    };

        let minecraftReady = false;
        const markMinecraftReady = () => {
          if (minecraftReady) return;
          minecraftReady = true;
          event.sender.send("minecraft-launch-ready", { target: versionNumber });
          applyLaunchWindowBehavior(cfg);
        };
        const trackMinecraftRpc = createMinecraftRpcTracker(versionNumber, markMinecraftReady);
        let launchReleased = false;
        const releaseMinecraftLaunch = () => {
          if (launchReleased) return;
          launchReleased = true;
          setMinecraftRunningDelta(-1);
        };
        launcher.on("debug", e => {
          if (cfg.showLaunchLogs) event.sender.send("game-status", "[DEBUG] " + redactSensitiveText(e));
        });
        launcher.on("error", e => {
          releaseMinecraftLaunch();
          event.sender.send("game-status", "[ERROR] " + redactSensitiveText(e));
          showLauncherWindow();
        });
      launcher.on("close", code => {
        releaseMinecraftLaunch();
        setLauncherActivity();
        event.sender.send("game-status", `[CLOSED] Minecraft cerrado (code: ${code})`);
        showLauncherWindow();
      });


      launcher.on("data", e => {
        if (cfg.showLaunchLogs) event.sender.send("game-status", "[DATA] " + redactSensitiveText(e));
        trackMinecraftRpc(e);
      });

        setMinecraftRunningDelta(1);
        let minecraftProcess = null;
        try {
          minecraftProcess = await launcher.launch(opts);
        } catch (err) {
          releaseMinecraftLaunch();
          throw err;
        }

        if (!minecraftProcess) {
          releaseMinecraftLaunch();
          setLauncherActivity();
          event.sender.send("game-status", "[ERROR] No se pudo iniciar Minecraft. Revisa el ultimo mensaje de debug/error.");
          showLauncherWindow();
          return;
        }

  } catch (err) {
    const message = redactSensitiveText(err?.message || String(err));
    console.error("Error lanzando Minecraft:", message);
    event.sender.send("game-status", `[ERROR] ${message}`);
  }
});

//  Utilidades
function fetchText(url) {
  return new Promise((resolve, reject) => {
    https.get(url, res => {
      if (res.statusCode !== 200) {
        reject(new Error(`HTTP ${res.statusCode} al consultar ${url}`));
        return;
      }
      let data = "";
      res.on("data", chunk => data += chunk);
      res.on("end", () => resolve(data));
    }).on("error", reject);
  });
}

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
function downloadFile(url, dest, onProgress) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    const client = url.startsWith("https://") ? https : http;
    let settled = false;
    const fail = err => {
      if (settled) return;
      settled = true;
      try { file.destroy(); } catch {}
      fs.unlink(dest, () => reject(err));
    };
    file.on("error", fail);
    client.get(url, res => {
      if (res.statusCode !== 200) {
        res.resume();
        fail(new Error(`HTTP ${res.statusCode}`));
        return;
      }
      const total = Number(res.headers["content-length"]) || 0;
      let transferred = 0;
      const startedAt = Date.now();
      if (typeof onProgress === "function") {
        res.on("data", chunk => {
          transferred += chunk.length;
          const elapsedSeconds = Math.max(0.001, (Date.now() - startedAt) / 1000);
          onProgress(total > 0 ? Math.min(1, transferred / total) : 0, {
            transferred,
            total,
            bytesPerSecond: transferred / elapsedSeconds
          });
        });
      }
      res.pipe(file);
      file.on("finish", () => file.close(() => {
        if (settled) return;
        settled = true;
        resolve();
      }));
      res.on("error", fail);
    }).on("error", fail);
  });
}

function normalizeDownloadUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.hostname.includes("dropbox")) {
      // Forzar descarga directa
      if (u.searchParams.get("dl") === "0") u.searchParams.set("dl", "1");
    }
    return u.toString();
  } catch {
    return rawUrl;
  }
}
function normalizeEventId(eventName) {
  const value = String(eventName || "").trim();
  if (!value || value === "." || value === ".." || value.length > 80 || /[\\/:*?"<>|\u0000-\u001f]/.test(value)) {
    throw new Error("El identificador del evento no es valido");
  }
  return value;
}

function getEventBase(eventName) {
  const eventsRoot = path.resolve(dataDir, "eventos");
  const base = path.resolve(eventsRoot, normalizeEventId(eventName));
  if (!base.startsWith(`${eventsRoot}${path.sep}`)) {
    throw new Error("La carpeta del evento no es valida");
  }
  return base;
}

function ensureEventDirs(eventName) {
  const base = getEventBase(eventName);
  ["mods", "config", "versions", "libraries", "assets"].forEach(d => {
    const dir = path.join(base, d);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  });
  return base;
}

function findEventImage(base) {
  if (!fs.existsSync(base)) return null;
  const eventStem = path.basename(base).toLowerCase().replace(/[^a-z0-9]/g, "");
  const artworkDirectories = [
    base,
    path.join(base, "config", "fancymenu", "assets"),
    path.join(base, "artwork"),
    path.join(base, "launcher")
  ];
  const candidates = [];

  artworkDirectories.forEach(directory => {
    if (!fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile() || !/\.(?:webp|png|jpe?g|avif)$/i.test(entry.name)) continue;
      const fullPath = path.join(directory, entry.name);
      const stem = path.parse(entry.name).name.toLowerCase().replace(/[^a-z0-9]/g, "");
      let score = 0;

      if (stem === `imagen${eventStem}`) score = 120;
      else if (stem === `${eventStem}imagen`) score = 115;
      else if (stem === `${eventStem}fondo` || stem === `fondo${eventStem}`) score = 110;
      else if (stem.includes(eventStem) && /imagen|background|fondo|banner|wallpaper/.test(stem)) score = 100;
      else if (/^(event|launcher)(background|fondo|imagen)$/.test(stem)) score = 90;
      else if (/background|fondo/.test(stem)) score = 80;
      else if (/imagen/.test(stem)) score = 70;

      if (!score) continue;
      let modified = 0;
      try {
        modified = fs.statSync(fullPath).mtimeMs;
      } catch {}
      candidates.push({ fullPath, score, modified });
    }
  });

  candidates.sort((a, b) => b.score - a.score || b.modified - a.modified);
  return candidates[0]?.fullPath || null;
}

function eventModsAreReady(base) {
  const modsDir = path.join(base, "mods");
  if (!fs.existsSync(modsDir)) return false;
  const stack = [modsDir];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(fullPath);
      else if (entry.name.toLowerCase().endsWith(".jar")) return true;
    }
  }
  return false;
}

function getEventInstallState(eventName, mcVersion, forgeVersion) {
  const base = getEventBase(eventName);
  const baseJson = path.join(base, "versions", mcVersion, `${mcVersion}.json`);
  const baseJar = path.join(base, "versions", mcVersion, `${mcVersion}.jar`);
  const minecraftReady = fs.existsSync(baseJson) && fs.existsSync(baseJar) && isValidZip(baseJar);
  const forgeId = fs.existsSync(base) ? findInstalledForgeVersionId(base, mcVersion, forgeVersion) : null;
  const packageReady = eventModsAreReady(base);
  const imagePath = findEventImage(base);
  let imageUrl = null;
  if (imagePath) {
    let revision = "";
    try {
      revision = `?v=${Math.trunc(fs.statSync(imagePath).mtimeMs)}`;
    } catch {}
    imageUrl = `${pathToFileURL(imagePath).href}${revision}`;
  }
  return {
    installed: !!(minecraftReady && forgeId && packageReady),
    minecraftReady,
    forgeReady: !!forgeId,
    packageReady,
    forgeId,
    imageUrl
  };
}

function getInstalledEventPackageUrl(eventName) {
  return String(loadConfig().eventPackageUrls?.[eventName] || "");
}

function saveInstalledEventPackageUrl(eventName, packageUrl) {
  const cfg = loadConfig();
  cfg.eventPackageUrls = {
    ...(cfg.eventPackageUrls || {}),
    [eventName]: String(packageUrl || "")
  };
  saveConfig(cfg);
}

function extractConfigZipToEvent(base, zipPath) {
  const tempDir = path.join(base, "_config_tmp");
  if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
  fs.mkdirSync(tempDir, { recursive: true });

  const zip = new AdmZip(zipPath);
  zip.extractAllTo(tempDir, true);

  let sourceConfigDir = null;
  const directConfig = path.join(tempDir, "config");
  if (fs.existsSync(directConfig) && fs.statSync(directConfig).isDirectory()) {
    sourceConfigDir = directConfig;
  } else {
    const top = fs.readdirSync(tempDir, { withFileTypes: true });
    const dirs = top.filter(e => e.isDirectory());
    if (dirs.length === 1) {
      const nested = path.join(tempDir, dirs[0].name, "config");
      if (fs.existsSync(nested) && fs.statSync(nested).isDirectory()) {
        sourceConfigDir = nested;
      }
    }
  }

  const configDir = path.join(base, "config");
  fs.mkdirSync(configDir, { recursive: true });

  const moveEntries = dir => {
    fs.readdirSync(dir).forEach(name => {
      fs.renameSync(path.join(dir, name), path.join(configDir, name));
    });
  };

  if (sourceConfigDir) {
    moveEntries(sourceConfigDir);
  } else {
    moveEntries(tempDir);
  }

  fs.rmSync(tempDir, { recursive: true, force: true });
}

function isValidZip(filePath) {
  try {
    const zip = new AdmZip(filePath);
    const entries = zip.getEntries();
    return !!entries && entries.length > 0;
  } catch {
    return false;
  }
}

function collectJarPathsFromVersionJson(versionJsonPath, mcFolder) {
  if (!fs.existsSync(versionJsonPath)) return [];
  try {
    const json = JSON.parse(fs.readFileSync(versionJsonPath, "utf8"));
    const libDir = path.join(mcFolder, "libraries");
    const jars = [];
    const libs = json.libraries || [];
    libs.forEach(lib => {
      if (lib.downloads && lib.downloads.artifact && lib.downloads.artifact.path) {
        jars.push(path.join(libDir, lib.downloads.artifact.path));
      }
    });
    return jars;
  } catch {
    return [];
  }
}

function findCorruptJars(paths) {
  const bad = [];
  paths.forEach(p => {
    if (!fs.existsSync(p)) return;
    if (!isValidZip(p)) bad.push(p);
  });
  return bad;
}

function getForgeVersionJsonPath(mcFolder, mcVersion, forgeId) {
  const byForgeId = path.join(mcFolder, "versions", forgeId, `${forgeId}.json`);
  if (fs.existsSync(byForgeId)) return byForgeId;
  const legacy = path.join(mcFolder, "forge", mcVersion, "version.json");
  if (fs.existsSync(legacy)) return legacy;
  return byForgeId;
}

function getForgeMcpVersion(versionJsonPath) {
  if (!fs.existsSync(versionJsonPath)) return null;
  try {
    const json = JSON.parse(fs.readFileSync(versionJsonPath, "utf8"));
    if (json?.data?.MCP_VERSION?.client) return json.data.MCP_VERSION.client;
    if (json?.data?.mcp_version?.client) return json.data.mcp_version.client;
    const args = json?.arguments?.game || [];
    for (let i = 0; i < args.length - 1; i += 1) {
      if (args[i] === "--fml.mcpVersion") return args[i + 1];
    }
  } catch {
    return null;
  }
  return null;
}

function getForgeClientJarPaths(mcFolder, mcVersion, forgeVersion, forgeId) {
  const versionJsonPath = getForgeVersionJsonPath(mcFolder, mcVersion, forgeId);
  const mcpVersion = getForgeMcpVersion(versionJsonPath);
  if (!mcpVersion) return [];
  const mcpId = mcpVersion.includes(mcVersion) ? mcpVersion : `${mcVersion}-${mcpVersion}`;
  const clientDir = path.join(mcFolder, "libraries", "net", "minecraft", "client", mcpId);
  const forgeClientDir = path.join(
    mcFolder,
    "libraries",
    "net",
    "minecraftforge",
    "forge",
    `${mcVersion}-${forgeVersion}`
  );
  return [
    path.join(clientDir, `client-${mcpId}-srg.jar`),
    path.join(clientDir, `client-${mcpId}-extra.jar`),
    path.join(forgeClientDir, `forge-${mcVersion}-${forgeVersion}-client.jar`)
  ];
}

function getMissingForgeClientJars(mcFolder, mcVersion, forgeVersion, forgeId) {
  return getForgeClientJarPaths(mcFolder, mcVersion, forgeVersion, forgeId)
    .filter(p => !fs.existsSync(p));
}

async function ensureForgeClientJars(mcFolder, mcVersion, forgeVersion, forgeId, sender) {
  const versionJsonPath = getForgeVersionJsonPath(mcFolder, mcVersion, forgeId);
  const mcpVersion = getForgeMcpVersion(versionJsonPath);
  if (!mcpVersion) return false;

  const mcpId = mcpVersion.includes(mcVersion) ? mcpVersion : `${mcVersion}-${mcpVersion}`;
  const clientDir = path.join(mcFolder, "libraries", "net", "minecraft", "client", mcpId);
  fs.mkdirSync(clientDir, { recursive: true });

  const baseUrl = `https://maven.minecraftforge.net/net/minecraft/client/${mcpId}/`;
  const targets = [
    `client-${mcpId}-srg.jar`,
    `client-${mcpId}-extra.jar`
  ];

  for (const file of targets) {
    const dest = path.join(clientDir, file);
    if (fs.existsSync(dest)) continue;
    const url = `${baseUrl}${file}`;
    if (sender) sender.send("game-status", `Descargando libreria clave: ${file}`);
    await downloadFile(url, dest);
  }

  return true;
}

function mavenPathFromName(name) {
  if (!name || typeof name !== "string") return null;
  const [coords, ext] = name.split("@");
  const parts = coords.split(":");
  if (parts.length < 3) return null;
  const [group, artifact, version, classifier] = parts;
  const basePath = `${group.replace(/\./g, "/")}/${artifact}/${version}/`;
  let file = `${artifact}-${version}`;
  if (classifier) file += `-${classifier}`;
  const extension = ext || "jar";
  file += `.${extension}`;
  return `${basePath}${file}`;
}

function resolveLibraryArtifact(lib, defaultBaseUrl) {
  if (!lib) return null;
  if (lib.downloads && lib.downloads.artifact && lib.downloads.artifact.path) {
    const rel = lib.downloads.artifact.path;
    const url = lib.downloads.artifact.url
      || (lib.url ? `${lib.url}${rel}` : null)
      || (defaultBaseUrl ? `${defaultBaseUrl}${rel}` : null);
    return { rel, url };
  }
  if (lib.path && lib.url) {
    return { rel: lib.path, url: lib.url };
  }
  if (lib.name) {
    const rel = mavenPathFromName(lib.name);
    if (!rel) return null;
    const base = lib.url || defaultBaseUrl;
    return { rel, url: base ? `${base}${rel}` : null };
  }
  return null;
}

function getCurrentOsName() {
  if (process.platform === "win32") return "windows";
  if (process.platform === "darwin") return "osx";
  return "linux";
}

function isArchMatch(ruleArch) {
  if (!ruleArch) return true;
  if (ruleArch === "x86") return process.arch === "ia32";
  if (ruleArch === "x64") return process.arch === "x64";
  if (ruleArch === "arm64") return process.arch === "arm64";
  return false;
}

function rulesAllowLibrary(lib) {
  if (!Array.isArray(lib.rules) || lib.rules.length === 0) return true;
  let allowed = false;
  const osName = getCurrentOsName();
  for (const rule of lib.rules) {
    const os = rule?.os;
    const osOk = !os || (os.name ? os.name === osName : true);
    const archOk = !os || isArchMatch(os.arch);
    if (osOk && archOk) {
      allowed = rule.action === "allow";
    }
  }
  return allowed;
}

function resolveNativeArtifact(lib, defaultBaseUrl) {
  if (!lib || !lib.natives || !lib.downloads || !lib.downloads.classifiers) return null;
  const osName = getCurrentOsName();
  const nativeKeyTemplate = lib.natives[osName];
  if (!nativeKeyTemplate) return null;

  let nativeKey = nativeKeyTemplate;
  if (nativeKey.includes("${arch}")) {
    const archToken = process.arch === "ia32" ? "32" : "64";
    nativeKey = nativeKey.replace("${arch}", archToken);
  }

  const classifiers = lib.downloads.classifiers;
  let classifier = classifiers[nativeKey];
  if (!classifier && process.arch === "arm64") {
    const alt = `${nativeKey}-arm64`;
    classifier = classifiers[alt];
  }
  if (!classifier && process.arch === "ia32") {
    const alt = `${nativeKey}-x86`;
    classifier = classifiers[alt];
  }
  if (!classifier) return null;

  const rel = classifier.path;
  const url = classifier.url
    || (lib.url ? `${lib.url}${rel}` : null)
    || (defaultBaseUrl ? `${defaultBaseUrl}${rel}` : null);
  return rel && url ? { rel, url } : null;
}

async function ensureLibrariesFromVersionJson(versionJsonPath, mcFolder, sender, defaultBaseUrl) {
  if (!fs.existsSync(versionJsonPath)) return;

  const json = JSON.parse(fs.readFileSync(versionJsonPath, "utf8"));
  const libDir = path.join(mcFolder, "libraries");
  const sources = [];

  if (Array.isArray(json.libraries)) sources.push(...json.libraries);
  if (Array.isArray(json.mavenFiles)) sources.push(...json.mavenFiles);

  for (const lib of sources) {
    if (!rulesAllowLibrary(lib)) continue;

    const artifacts = [];
    const mainArtifact = resolveLibraryArtifact(lib, defaultBaseUrl);
    if (mainArtifact) artifacts.push(mainArtifact);
    const nativeArtifact = resolveNativeArtifact(lib, defaultBaseUrl);
    if (nativeArtifact) artifacts.push(nativeArtifact);

    for (const artifact of artifacts) {
      if (!artifact.rel || !artifact.url) continue;
      const dest = path.join(libDir, artifact.rel);
      if (fs.existsSync(dest)) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (sender) sender.send("game-status", `Descargando libreria faltante: ${path.basename(dest)}`);
      await downloadFile(artifact.url, dest);
    }
  }
}

async function ensureForgeLibraries(mcFolder, mcVersion, forgeId, sender) {
  const versionJsonPath = getForgeVersionJsonPath(mcFolder, mcVersion, forgeId);
  await ensureLibrariesFromVersionJson(
    versionJsonPath,
    mcFolder,
    sender,
    "https://maven.minecraftforge.net/"
  );
}

async function ensureMcLibraries(mcFolder, mcVersion, sender) {
  const versionJsonPath = path.join(mcFolder, "versions", mcVersion, `${mcVersion}.json`);
  await ensureLibrariesFromVersionJson(
    versionJsonPath,
    mcFolder,
    sender,
    "https://libraries.minecraft.net/"
  );
}

function getMissingModuleJars(mcFolder, mcVersion, forgeId) {
  const moduleJars = getForgeModuleJars(mcFolder, mcVersion, forgeId);
  return moduleJars.filter(p => !fs.existsSync(p));
}

async function downloadMissingJars(missingPaths, mcFolder, sender) {
  if (!missingPaths.length) return;
  const libDir = path.join(mcFolder, "libraries");
  const baseForge = "https://maven.minecraftforge.net/";

  for (const fullPath of missingPaths) {
    try {
      const rel = path.relative(libDir, fullPath).replace(/\\/g, "/");
      if (rel.startsWith("..")) continue;
      const url = `${baseForge}${rel}`;
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      if (sender) sender.send("game-status", `Descargando librerÃ­a faltante: ${path.basename(fullPath)}`);
      await downloadFile(url, fullPath);
    } catch (err) {
      if (sender) sender.send("game-status", `No se pudo descargar ${path.basename(fullPath)}: ${err.message}`);
    }
  }
}

function ensureLauncherProfile(mcFolder) {
  const profilePath = path.join(mcFolder, "launcher_profiles.json");
  if (fs.existsSync(profilePath)) {
    try {
      const current = JSON.parse(fs.readFileSync(profilePath, "utf8"));
      if (current && typeof current.profiles === "object") return profilePath;
    } catch {}
  }
  fs.mkdirSync(mcFolder, { recursive: true });
  fs.writeFileSync(profilePath, JSON.stringify({
    profiles: {},
    settings: {},
    version: 3
  }, null, 2));
  return profilePath;
}

function runForgeInstaller(javaPath, forgeInstaller, mcFolder, sender, includeInstallPath = false) {
  try {
    if (sender) sender.send("game-status", "Ejecutando instalador de Forge...");
    if (includeInstallPath) ensureLauncherProfile(mcFolder);
    const installerArgs = ["-jar", forgeInstaller, "--installClient"];
    if (includeInstallPath) installerArgs.push(mcFolder);
    const output = execFileSync(javaPath, installerArgs, {
      cwd: mcFolder,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      maxBuffer: 32 * 1024 * 1024
    });
    const lastLine = String(output || "").trim().split(/\r?\n/).filter(Boolean).pop();
    if (lastLine && sender) sender.send("game-status", lastLine);
    if (sender) sender.send("game-status", "Forge instalado correctamente.");
    return true;
  } catch (err) {
    const details = [err?.stderr, err?.stdout]
      .map(value => String(value || "").trim())
      .filter(Boolean)
      .join("\n");
    const usefulLine = details.split(/\r?\n/).filter(Boolean).slice(-3).join(" | ");
    if (sender) sender.send(
      "game-status",
      `Error ejecutando instalador de Forge: ${usefulLine || err.message}`
    );
    return false;
  }
}

function runNeoForgeInstaller(javaPath, installerPath, mcFolder, sender) {
  try {
    if (sender) sender.send("game-status", "Ejecutando instalador de NeoForge...");
    execFileSync(javaPath, ["-jar", installerPath, "--installClient", mcFolder], {
      cwd: mcFolder,
      stdio: "ignore",
      windowsHide: true,
      maxBuffer: 32 * 1024 * 1024
    });
    if (sender) sender.send("game-status", "NeoForge instalado correctamente.");
    return true;
  } catch (err) {
    if (sender) sender.send("game-status", `Error ejecutando instalador de NeoForge: ${err.message}`);
    return false;
  }
}

function findInstalledNeoForgeVersionId(mcFolder, catalogEntry) {
  const versionsDir = path.join(mcFolder, "versions");
  if (!fs.existsSync(versionsDir)) return null;
  const version = catalogEntry.neoforgeVersion;
  const legacyBuild = catalogEntry.artifact === "forge" ? version.replace(/^1\.20\.1-/, "") : "";
  const expectedIds = catalogEntry.artifact === "forge"
    ? [`1.20.1-forge-${legacyBuild}`, `1.20.1-neoforge-${legacyBuild}`]
    : [`neoforge-${version}`];
  const candidates = fs.readdirSync(versionsDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name);

  for (const expectedId of expectedIds) {
    if (candidates.includes(expectedId) && fs.existsSync(path.join(versionsDir, expectedId, `${expectedId}.json`))) {
      return expectedId;
    }
  }

  for (const candidate of candidates) {
    const jsonPath = path.join(versionsDir, candidate, `${candidate}.json`);
    if (!fs.existsSync(jsonPath)) continue;
    try {
      const json = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
      const searchable = [candidate, json.id, json.mainClass, ...(json.libraries || []).map(lib => lib?.name)]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      const isNeoForgedArtifact = searchable.includes("net.neoforged") || candidate.toLowerCase().startsWith("neoforge-");
      const matchesMinecraft = json.inheritsFrom === catalogEntry.id || searchable.includes(catalogEntry.id.toLowerCase());
      const matchesVersion = searchable.includes(version.toLowerCase()) || (legacyBuild && searchable.includes(legacyBuild.toLowerCase()));
      if (isNeoForgedArtifact && matchesMinecraft && matchesVersion) return candidate;
    } catch {}
  }
  return null;
}

function validateModsDir(modsDir) {
  if (!fs.existsSync(modsDir)) return [];
  const bad = [];
  const files = fs.readdirSync(modsDir);
  files.forEach(f => {
    if (!f.toLowerCase().endsWith(".jar")) return;
    const p = path.join(modsDir, f);
    if (!isValidZip(p)) bad.push(f);
  });
  return bad;
}

function getForgeModuleJars(mcFolder, mcVersion, forgeId) {
  const versionJsonPath = getForgeVersionJsonPath(mcFolder, mcVersion, forgeId);
  if (!fs.existsSync(versionJsonPath)) return [];

  try {
    const json = JSON.parse(fs.readFileSync(versionJsonPath, "utf8"));
    const jvmArgs = json.arguments?.jvm || [];
    const libDir = path.join(mcFolder, "libraries");
    const sep = process.platform === "win32" ? ";" : ":";
    const modulePathIdx = jvmArgs.findIndex(a => a === "-p" || a === "--module-path");
    if (modulePathIdx === -1 || modulePathIdx + 1 >= jvmArgs.length) return [];

    let mp = jvmArgs[modulePathIdx + 1];
    mp = mp.replaceAll("${library_directory}", libDir);
    mp = mp.replaceAll("${classpath_separator}", sep);
    return mp.split(sep).filter(Boolean);
  } catch {
    return [];
  }
}

ipcMain.on("launch-event", async (event, { account, eventName, minecraftVersion, forgeVersion: requestedForgeVersion }) => {
  const cfg = loadConfig();
  const mcVersion = String(minecraftVersion || "").trim();
  const forgeVersion = String(requestedForgeVersion || "").trim();
  const safeVersion = /^[0-9A-Za-z._+\-]+$/;

  try {
    const normalizedEventName = normalizeEventId(eventName);
    const catalog = await fetchEventCatalog();
    const catalogEvent = catalog.find(item => String(item?.id || "").trim() === normalizedEventName);
    if (!catalogEvent) throw new Error("El evento ya no aparece en el catalogo");
    const eventDisplayName = String(catalogEvent.nombre || catalogEvent.id || normalizedEventName).trim();
    const eventRpcContext = { eventName: eventDisplayName };
    if (isEventFinalized(catalogEvent)) {
      throw new Error("El evento ha finalizado y ya no se puede jugar");
    }
    if (!safeVersion.test(mcVersion) || !safeVersion.test(forgeVersion)) {
      throw new Error("Las versiones del evento no son validas");
    }
    if (!isEventUnlocked(normalizedEventName)) {
      throw new Error("El evento esta bloqueado. Ingresa la contrasena para continuar");
    }
    const base = ensureEventDirs(normalizedEventName);
    const mcFolder = base;
    const installState = getEventInstallState(normalizedEventName, mcVersion, forgeVersion);
    if (!installState.installed) {
      throw new Error("Primero instala el evento antes de jugar");
    }
    const forgeId = installState.forgeId;
    const mcJar = path.join(mcFolder, "versions", mcVersion, `${mcVersion}.jar`);
    if (fs.existsSync(mcJar) && !isValidZip(mcJar)) {
      try { fs.unlinkSync(mcJar); } catch {}
      event.sender.send("game-status", "Minecraft jar corrupto. Se eliminÃ³ para re-descarga.");
      event.sender.send("game-status", "Vuelve a iniciar el evento.");
      return;
    }

    const modsDir = path.join(base, "mods");
    const badMods = validateModsDir(modsDir);
    if (badMods.length) {
      event.sender.send("game-status", `Error: mods corruptos en ${eventName}: ${badMods.join(", ")}`);
      event.sender.send("game-status", "Vuelve a instalar los mods o reemplaza los .jar daÃ±ados.");
      return;
    }

    const moduleJars = getForgeModuleJars(mcFolder, mcVersion, forgeId);
    const badLibs = moduleJars.filter(p => fs.existsSync(p) && !isValidZip(p));
    if (badLibs.length) {
      badLibs.forEach(p => {
        try { fs.unlinkSync(p); } catch {}
      });
      event.sender.send("game-status", "Se detectaron librerÃ­as corruptas de Forge. Fueron eliminadas para re-descarga.");
      event.sender.send("game-status", "Vuelve a iniciar el evento.");
      return;
    }

    const forgeVersionJson = getForgeVersionJsonPath(mcFolder, mcVersion, forgeId);
    const mcVersionJson = path.join(mcFolder, "versions", mcVersion, `${mcVersion}.json`);
    const jarsToCheck = [
      ...collectJarPathsFromVersionJson(forgeVersionJson, mcFolder),
      ...collectJarPathsFromVersionJson(mcVersionJson, mcFolder)
    ];
    const badDeps = findCorruptJars(jarsToCheck);
    if (badDeps.length) {
      badDeps.forEach(p => {
        try { fs.unlinkSync(p); } catch {}
      });
      event.sender.send("game-status", `Se eliminaron librerÃ­as corruptas: ${badDeps.map(p => path.basename(p)).join(", ")}`);
      event.sender.send("game-status", "Vuelve a iniciar el evento.");
      return;
    }

    const javaPath = await ensureJavaForVersion(mcFolder, mcVersion, event.sender);
    preferMinecraftHighPerformanceGpu(javaPath, event.sender);
    const forgeInstaller = await ensureForgeInstaller(mcVersion, forgeVersion, event.sender);

    await ensureMcLibraries(mcFolder, mcVersion, event.sender);
    await ensureForgeLibraries(mcFolder, mcVersion, forgeId, event.sender);

    const missingForgeClientBefore = getMissingForgeClientJars(mcFolder, mcVersion, forgeVersion, forgeId);
    if (missingForgeClientBefore.length) {
      event.sender.send(
        "game-status",
        `Faltan ${missingForgeClientBefore.length} librerias clave de Forge. Ejecutando instalador...`
      );
      const ok = runForgeInstaller(javaPath, forgeInstaller, mcFolder, event.sender);
      if (!ok) return;
    }

    const missingForgeClientAfter = getMissingForgeClientJars(mcFolder, mcVersion, forgeVersion, forgeId);
    if (missingForgeClientAfter.length) {
      event.sender.send(
        "game-status",
        `Descargando ${missingForgeClientAfter.length} librerias clave desde Maven de Forge...`
      );
      await ensureForgeClientJars(mcFolder, mcVersion, forgeVersion, forgeId, event.sender);
    }

    const missingForgeClientFinal = getMissingForgeClientJars(mcFolder, mcVersion, forgeVersion, forgeId);
    if (missingForgeClientFinal.length) {
      event.sender.send(
        "game-status",
        `Aun faltan librerias clave: ${missingForgeClientFinal.map(p => path.basename(p)).join(", ")}`
      );
      event.sender.send("game-status", "Reintenta o reinstala Forge.");
      return;
    }

    const missingBefore = getMissingModuleJars(mcFolder, mcVersion, forgeId);
    if (missingBefore.length) {
      event.sender.send("game-status", `Faltan ${missingBefore.length} librerÃ­as de Forge. Intentando descargar...`);
      await downloadMissingJars(missingBefore, mcFolder, event.sender);
      const stillMissing = getMissingModuleJars(mcFolder, mcVersion, forgeId);
      if (stillMissing.length) {
        event.sender.send("game-status", "Descarga directa incompleta. Intentando instalar Forge...");
        const ok = runForgeInstaller(javaPath, forgeInstaller, mcFolder, event.sender);
        if (!ok) return;
      }
      const missingAfter = getMissingModuleJars(mcFolder, mcVersion, forgeId);
      if (missingAfter.length) {
        event.sender.send("game-status", `AÃºn faltan librerÃ­as: ${missingAfter.map(p => path.basename(p)).join(", ")}`);
        event.sender.send("game-status", "Vuelve a intentar o reinstala Forge.");
        return;
      }
    }

    let authorization;
    let customArgs = [];
    if (account.type === "premium") {
      const { authFile, saved: loadedAuth } = loadPremiumAuth(account.username);
      if (!loadedAuth) {
        event.sender.send("game-status", `No hay datos de login premium para ${account.username}`);
        mainWindow.webContents.send("require-login");
        return;
      }

      let saved = loadedAuth;
      const now = Math.floor(Date.now() / 1000);
      saved.username = saved.username || account.username;

      if (!saved.expires_on || saved.expires_on <= now + 300) {
        event.sender.send("game-status", " Token premium vencido o por vencer, refrescando...");
        try {
          saved = await refreshMicrosoftToken(saved, account.username);
          event.sender.send("game-status", " Token refrescado y validado correctamente");
        } catch (err) {
          event.sender.send("game-status", ` Token invalido, debes iniciar sesion nuevamente: ${err.message}`);
          deletePremiumAuth(account.username);
          mainWindow.webContents.send("require-login");
          return;
        }
      } else if (!saved.username) {
        savePremiumAuth(account.username, saved);
      }

      authorization = {
        access_token: saved.access_token,
        client_token: saved.client_token || crypto.randomUUID(),
        uuid: saved.uuid,
        name: saved.name,
        user_properties: "{}",
        xuid: saved.xuid || ""
      };
    } else {
      const offlineSkinData = await getOfflineSkinLaunchData(account, event.sender);
      authorization = {
        access_token: `offline-token-${offlineSkinData.uuid}`,
        client_token: crypto.randomUUID(),
        uuid: offlineSkinData.uuid,
        name: account.username || "Invitado",
        user_properties: offlineSkinData.userProperties,
        meta: { type: "legacy" }
      };
      customArgs = offlineSkinData.customArgs;
    }

    await startRpcBridge(telemetry => {
      setMinecraftTelemetryActivity({
        ...telemetry,
        eventName: eventDisplayName
      });
    });
    customArgs = [...customArgs, ...getRpcBridgeJvmArgs()];

    const opts = {
      root: mcFolder,
      version: {
        number: mcVersion,
        type: "release"
      },
      forge: forgeInstaller,
      authorization,
      memory: { max: `${cfg.ram}M`, min: "512M" },
      javaPath,
      customArgs,
      overrides: {
        gameDirectory: base,
        cwd: base
      }
    };

      const launcher = new Client();
      let minecraftReady = false;
      const markMinecraftReady = () => {
        if (minecraftReady) return;
        minecraftReady = true;
        event.sender.send("minecraft-launch-ready", { target: eventName });
        applyLaunchWindowBehavior(cfg);
      };
      const trackMinecraftRpc = createMinecraftRpcTracker(mcVersion, markMinecraftReady, eventRpcContext);
      let launchReleased = false;
      const releaseMinecraftLaunch = () => {
        if (launchReleased) return;
        launchReleased = true;
        setMinecraftRunningDelta(-1);
      };
      launcher.on("debug", msg => {
        if (cfg.showLaunchLogs) event.sender.send("game-status", "[DEBUG] " + redactSensitiveText(msg));
      });
      launcher.on("data", msg => {
        if (cfg.showLaunchLogs) event.sender.send("game-status", "[DATA] " + redactSensitiveText(msg));
        trackMinecraftRpc(msg);
      });
    launcher.on("error", err => {
      releaseMinecraftLaunch();
      event.sender.send("game-status", "[ERROR] " + redactSensitiveText(err));
      showLauncherWindow();
    });
    launcher.on("close", code => {
      releaseMinecraftLaunch();
      setLauncherActivity();
      event.sender.send("game-status", `[CLOSED] Minecraft cerrado (code: ${code})`);
      showLauncherWindow();
    });

    setMinecraftRunningDelta(1);
    let minecraftProcess = null;
    try {
      minecraftProcess = await launcher.launch(opts);
    } catch (err) {
      releaseMinecraftLaunch();
      throw err;
    }

    if (!minecraftProcess) {
      releaseMinecraftLaunch();
      setLauncherActivity();
      event.sender.send("game-status", "[ERROR] No se pudo iniciar el evento. Revisa el ultimo mensaje de debug/error.");
      showLauncherWindow();
      return;
    }

    event.sender.send("game-status", `Evento ${eventName} lanzado con Forge ${forgeId}`);
  } catch (err) {
    const message = redactSensitiveText(err?.message || String(err));
    console.error("Error lanzando evento:", message);
    event.sender.send("game-status", `[ERROR] ${message}`);
  }
});


ipcMain.on("install-mods", async (event, { eventName, modsZipUrl, configZipUrl }) => {
  const base = ensureEventDirs(eventName);

  try {
    if (!modsZipUrl || !configZipUrl) {
      event.sender.send("game-status", "Error: URLs de mods/config vacÃ­as o invÃ¡lidas");
      return;
    }
    const modsUrl = normalizeDownloadUrl(modsZipUrl);
    const configUrl = normalizeDownloadUrl(configZipUrl);

    event.sender.send("game-status", `Descargando mods desde: ${modsUrl}`);
    // Mods
    const modsDir = path.join(base, "mods");
    if (fs.existsSync(modsDir)) fs.rmSync(modsDir, { recursive: true, force: true });
    fs.mkdirSync(modsDir, { recursive: true });

    const modsZipPath = path.join(base, "mods.zip");
    await downloadFile(modsUrl, modsZipPath);
    const modsZip = new AdmZip(modsZipPath);
    const modEntries = modsZip.getEntries();
    const hasJar = modEntries.some(e => e.entryName.toLowerCase().endsWith(".jar"));
    if (!hasJar) {
      throw new Error("El ZIP de mods no contiene archivos .jar (verifica el enlace)");
    }
    modsZip.extractAllTo(modsDir, true);
    fs.unlinkSync(modsZipPath);
    event.sender.send("game-status", "Mods instalados correctamente");

    event.sender.send("game-status", `Descargando config desde: ${configUrl}`);
    // Config
    const configDir = path.join(base, "config");
    if (fs.existsSync(configDir)) fs.rmSync(configDir, { recursive: true, force: true });

    const configZipPath = path.join(base, "config.zip");
    await downloadFile(configUrl, configZipPath);
    extractConfigZipToEvent(base, configZipPath);
    fs.unlinkSync(configZipPath);
    event.sender.send("game-status", "Config instalada correctamente");

    event.sender.send("mods-installed");
  } catch (err) {
    console.error("Error instalando mods/config:", err);
    event.sender.send("game-status", `Error instalando mods/config: ${err.message}`);
  }
});
