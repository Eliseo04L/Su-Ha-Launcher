const ipcRenderer = window.launcherAPI;
const shell = { openExternal: url => window.launcherAPI.openExternal(url) };
const Peer = window.peerjs?.Peer || window.Peer;

console.log("render.js cargado en renderer");

let selectedOfflineUser = null;
let selectedAccountUsername = null;
let cachedAccounts = [];
let minecraftRunning = false;
let lastLaunchRequest = null;
let pendingLaunchAfterLogin = null;
const TEMP_ADMIN_CHAT_PASSWORD = "suha-admin";
let launchStatusMode = localStorage.getItem("launchStatusMode") || "basic";
let launchTargetName = "Minecraft";
let launchProgressValue = 0;
let launchProgressComplete = false;
let installVersionCatalog = [];
let forgeVersionCatalog = [];
let fabricVersionCatalog = [];
let neoForgeVersionCatalog = [];
let fabricLoaderVersions = { stable: null, latest: null };
let installVersionType = "release";
let installLoaderType = "minecraft";
let forgeBuildChannel = "recommended";
let fabricLoaderChannel = "stable";
let selectedInstallVersion = null;
let installDownloadInProgress = false;
let installedVersionProfiles = [];
let installedVersionLoaderFilter = "all";
let activeEvent = null;
let activeEventInstalled = false;
let activeEventUpdateAvailable = false;
let eventInstallInProgress = false;
let pendingProtectedEvent = null;

function updateInstallDownloadProgress(message, forcePercent = null) {
  if (!installDownloadInProgress && forcePercent === null) return;
  const text = String(message || "");
  const wrap = document.getElementById("install-download-progress");
  const fill = document.getElementById("install-download-progress-fill");
  const description = document.getElementById("install-selected-description");
  if (!wrap || !fill) return;
  let percent = forcePercent;
  let label = "Preparando la descarga...";
  if (percent === null) {
    if (/error instalando/i.test(text)) { percent = 100; label = "No se pudo instalar. Puedes volver a intentarlo."; }
    else if (/ejecutando instalador de forge/i.test(text)) { percent = 72; label = "Instalando el perfil y las librerias de Forge..."; }
    else if (/ejecutando instalador de neoforge/i.test(text)) { percent = 72; label = "Instalando el perfil y las librerias de NeoForge..."; }
    else if (/descargando forge/i.test(text)) { percent = 48; label = "Descargando el instalador oficial de Forge..."; }
    else if (/descargando neoforge/i.test(text)) { percent = 48; label = "Descargando el instalador oficial de NeoForge..."; }
    else if (/perfil oficial de fabric/i.test(text)) { percent = 55; label = "Preparando el perfil oficial de Fabric..."; }
    else if (/librer[iía]a faltante|librer[iía]as de fabric/i.test(text)) { percent = 88; label = "Completando las librerias del perfil..."; }
    else if (/client\.jar/i.test(text)) { percent = 68; label = "Descargando los archivos de Minecraft..."; }
    else if (/json de versi/i.test(text)) { percent = 38; label = "Preparando la versión seleccionada..."; }
    else if (/manifest/i.test(text)) { percent = 16; label = "Consultando los archivos oficiales..."; }
    else return;
  }
  wrap.classList.add("active");
  fill.classList.toggle("working", percent < 100 && !/error/i.test(text));
  fill.style.width = `${percent}%`;
  if (description) description.textContent = label;
  if (/error instalando/i.test(text)) {
    installDownloadInProgress = false;
    document.getElementById("version-install-modal")?.classList.remove("downloading");
    const confirm = document.getElementById("confirm-version-install");
    if (confirm) { confirm.disabled = false; confirm.textContent = "Reintentar descarga"; }
  }
}

function getSelectedForgeVersion(item) {
  if (!item) return "";
  if (forgeBuildChannel === "latest") return item.latest || item.recommended || "";
  return item.recommended || item.latest || "";
}

function getSelectedFabricLoader() {
  if (fabricLoaderChannel === "latest") return fabricLoaderVersions.latest || fabricLoaderVersions.stable || "";
  return fabricLoaderVersions.stable || fabricLoaderVersions.latest || "";
}

function getSelectedNeoForgeVersion(item) {
  return item?.neoforgeVersion || "";
}

function getInstallTargetId(item) {
  if (installLoaderType === "forge") {
    const forgeVersion = getSelectedForgeVersion(item);
    return item?.id && forgeVersion ? `${item.id}-forge-${forgeVersion}` : "";
  }
  if (installLoaderType === "fabric") {
    const loaderVersion = getSelectedFabricLoader();
    return item?.id && loaderVersion ? `fabric-loader-${loaderVersion}-${item.id}` : "";
  }
  if (installLoaderType === "neoforge") {
    const neoForgeVersion = getSelectedNeoForgeVersion(item);
    if (!item?.id || !neoForgeVersion) return "";
    if (item.artifact === "forge") {
      return `${item.id}-forge-${neoForgeVersion.replace(/^1\.20\.1-/, "")}`;
    }
    return `neoforge-${neoForgeVersion}`;
  }
  return item?.id || "";
}

function isInstallItemInstalled(item) {
  const options = [...document.getElementById("mc-version")?.options || []].map(option => option.value);
  if (installLoaderType === "minecraft") return options.includes(item?.id);
  if (installLoaderType === "fabric") return options.includes(getInstallTargetId(item));
  if (installLoaderType === "neoforge") return options.includes(getInstallTargetId(item));
  const forgeVersion = getSelectedForgeVersion(item);
  const expectedId = getInstallTargetId(item).toLowerCase();
  return options.some(value => {
    const normalized = value.toLowerCase();
    return normalized === expectedId
      || (normalized.includes("forge") && normalized.includes(item.id.toLowerCase()) && normalized.includes(forgeVersion.toLowerCase()));
  });
}

function renderInstallVersionCatalog() {
  const list = document.getElementById("install-version-list");
  const search = document.getElementById("install-version-search")?.value.trim().toLowerCase() || "";
  if (!list) return;
  const sourceCatalog = installLoaderType === "forge"
    ? forgeVersionCatalog
    : (installLoaderType === "fabric"
        ? fabricVersionCatalog
        : (installLoaderType === "neoforge" ? neoForgeVersionCatalog : installVersionCatalog));
  const visible = sourceCatalog.filter(item => {
    const matchesType = ["forge", "neoforge"].includes(installLoaderType) || item.type === installVersionType;
    return matchesType && (!search || item.id.toLowerCase().includes(search));
  });
  list.innerHTML = "";
  if (!visible.length) {
    const empty = document.createElement("div");
    empty.className = "version-install-empty";
    empty.textContent = "No encontramos versiones con esa búsqueda.";
    list.appendChild(empty);
    return;
  }
  visible.forEach(item => {
    const isInstalled = isInstallItemInstalled(item);
    const button = document.createElement("button");
    button.type = "button";
    button.className = `install-version-item${selectedInstallVersion?.id === item.id ? " selected" : ""}`;
    const icon = document.createElement("span");
    icon.className = "install-version-cube";
    icon.textContent = installLoaderType === "forge"
      ? "F"
      : (installLoaderType === "fabric" ? "◆" : (installLoaderType === "neoforge" ? "N" : (installVersionType === "snapshot" ? "◇" : "▣")));
    const info = document.createElement("span");
    info.className = "install-version-info";
    const name = document.createElement("strong");
    name.textContent = item.id;
    const date = document.createElement("span");
    const parsedDate = item.releaseTime ? new Date(item.releaseTime) : null;
    date.textContent = parsedDate && !Number.isNaN(parsedDate.getTime())
      ? `Publicada el ${parsedDate.toLocaleDateString("es-MX", { day:"numeric", month:"short", year:"numeric" })}`
      : (installLoaderType === "fabric" ? "Versión compatible con Fabric" : (installLoaderType === "neoforge" ? "Versión estable de NeoForge" : "Versión de Minecraft Java"));
    info.append(name, date);
    const badge = document.createElement("span");
    badge.className = "install-version-badge";
    if (installLoaderType === "forge") {
      badge.textContent = isInstalled ? "Instalada" : `Forge ${getSelectedForgeVersion(item)}`;
    } else if (installLoaderType === "fabric") {
      badge.textContent = isInstalled ? "Instalada" : `Fabric ${getSelectedFabricLoader()}`;
    } else if (installLoaderType === "neoforge") {
      badge.textContent = isInstalled ? "Instalada" : `NeoForge ${getSelectedNeoForgeVersion(item)}`;
    } else {
      badge.textContent = isInstalled ? "Instalada" : (item.type === "snapshot" ? "Snapshot" : "Normal");
    }
    button.append(icon, info, badge);
    button.addEventListener("click", () => selectInstallVersion(item));
    list.appendChild(button);
  });
}

function selectInstallVersion(item) {
  if (installDownloadInProgress) return;
  selectedInstallVersion = item;
  const isInstalled = isInstallItemInstalled(item);
  const hiddenSelect = document.getElementById("install-version");
  if (hiddenSelect) hiddenSelect.value = item.id;
  const title = document.getElementById("install-selected-version");
  const description = document.getElementById("install-selected-description");
  const confirm = document.getElementById("confirm-version-install");
  const progress = document.getElementById("install-download-progress");
  const progressFill = document.getElementById("install-download-progress-fill");
  progress?.classList.remove("active");
  if (progressFill) { progressFill.style.width = "0"; progressFill.classList.remove("working"); }
  if (installLoaderType === "forge") {
    const forgeVersion = getSelectedForgeVersion(item);
    const isRecommended = item.recommended === forgeVersion;
    if (title) title.textContent = `Forge ${forgeVersion} para Minecraft ${item.id}`;
    if (description) {
      description.textContent = isInstalled
        ? "Esta versión de Forge ya está instalada y lista para jugar."
        : (isRecommended ? "Compilación recomendada por Forge para mayor estabilidad." : "Compilación más reciente; puede incluir cambios nuevos.");
    }
    if (confirm) { confirm.disabled = isInstalled; confirm.textContent = isInstalled ? "Ya instalada" : "Instalar Forge"; }
  } else if (installLoaderType === "fabric") {
    const loaderVersion = getSelectedFabricLoader();
    const isStable = fabricLoaderVersions.stable === loaderVersion;
    if (title) title.textContent = `Fabric Loader ${loaderVersion} para Minecraft ${item.id}`;
    if (description) {
      description.textContent = isInstalled
        ? "Esta versión de Fabric ya está instalada y lista para jugar."
        : (isStable ? "Loader estable recomendado para jugar con mods de Fabric." : "Loader más reciente; puede incluir cambios nuevos.");
    }
    if (confirm) { confirm.disabled = isInstalled; confirm.textContent = isInstalled ? "Ya instalada" : "Instalar Fabric"; }
  } else if (installLoaderType === "neoforge") {
    const neoForgeVersion = getSelectedNeoForgeVersion(item);
    if (title) title.textContent = `NeoForge ${neoForgeVersion} para Minecraft ${item.id}`;
    if (description) {
      description.textContent = isInstalled
        ? "Esta versión estable de NeoForge ya está instalada y lista para jugar."
        : "Compilación estable de NeoForge, sin versiones beta.";
    }
    if (confirm) { confirm.disabled = isInstalled; confirm.textContent = isInstalled ? "Ya instalada" : "Instalar NeoForge"; }
  } else {
    if (title) title.textContent = `Minecraft ${item.id}`;
    if (description) description.textContent = isInstalled ? "Esta versión ya está instalada y lista para jugar." : (item.type === "snapshot" ? "Versión de prueba; puede contener errores." : "Versión estable recomendada para jugar.");
    if (confirm) { confirm.disabled = isInstalled; confirm.textContent = isInstalled ? "Ya instalada" : "Descargar versión"; }
  }
  renderInstallVersionCatalog();
}

function setInstallLoaderType(loader) {
  if (installDownloadInProgress || !["minecraft", "forge", "fabric", "neoforge"].includes(loader)) return;
  installLoaderType = loader;
  selectedInstallVersion = null;
  document.querySelectorAll("[data-install-loader]").forEach(button => {
    button.classList.toggle("active", button.dataset.installLoader === loader);
  });
  document.getElementById("minecraft-version-type-tabs")?.toggleAttribute("hidden", ["forge", "neoforge"].includes(loader));
  document.getElementById("forge-build-options")?.toggleAttribute("hidden", loader !== "forge");
  document.getElementById("fabric-loader-options")?.toggleAttribute("hidden", loader !== "fabric");
  const summary = document.getElementById("install-selected-version");
  const description = document.getElementById("install-selected-description");
  const confirm = document.getElementById("confirm-version-install");
  const search = document.getElementById("install-version-search");
  if (summary) summary.textContent = loader === "minecraft" ? "Selecciona una versión" : "Selecciona una versión compatible";
  if (description) {
    description.textContent = loader === "forge"
      ? "Forge se instalará junto con la versión base de Minecraft si hace falta."
      : (loader === "fabric"
          ? "Fabric se instalará directamente desde su catálogo oficial."
          : (loader === "neoforge" ? "Solo se muestran compilaciones estables de NeoForge desde Minecraft 1.20.1." : "Las versiones normales son recomendadas para la mayoría."));
  }
  if (confirm) {
    confirm.disabled = true;
    confirm.textContent = loader === "forge"
      ? "Instalar Forge"
      : (loader === "fabric" ? "Instalar Fabric" : (loader === "neoforge" ? "Instalar NeoForge" : "Descargar versión"));
  }
  if (search) search.placeholder = loader === "minecraft" ? "Buscar, por ejemplo 1.21.5" : "Buscar versión compatible, por ejemplo 1.20.1";
  renderInstallVersionCatalog();
}

function closeVersionInstaller() {
  if (installDownloadInProgress) return;
  document.getElementById("version-install-modal")?.classList.remove("show");
  document.body.classList.remove("modal-open");
}

function alignLaunchHeroToPlayButton() {
  const playButton = document.getElementById("launch-minecraft-btn");
  const hero = document.querySelector(".launch-hero-card");
  if (!playButton || !hero) return;
  const rect = playButton.getBoundingClientRect();
  if (!rect.width) return;
  hero.style.left = `${rect.left + rect.width / 2}px`;
}

const installedLoaderDetails = {
  minecraft: { label: "Minecraft", icon: "⛏" },
  forge: { label: "Forge", icon: "F" },
  fabric: { label: "Fabric", icon: "◆" },
  neoforge: { label: "NeoForge", icon: "N" }
};

function compareInstalledVersionProfiles(a, b) {
  const versionOrder = String(b.minecraftVersion || b.id).localeCompare(
    String(a.minecraftVersion || a.id),
    undefined,
    { numeric: true, sensitivity: "base" }
  );
  if (versionOrder !== 0) return versionOrder;
  return String(b.id).localeCompare(String(a.id), undefined, { numeric: true, sensitivity: "base" });
}

function setInstalledVersionOptions(profiles, selectedVersion = null) {
  const select = document.getElementById("mc-version");
  if (!select) return;

  installedVersionProfiles = [...profiles].sort(compareInstalledVersionProfiles);
  select.innerHTML = "";

  if (!installedVersionProfiles.length) {
    select.innerHTML = "<option>No hay versiones instaladas</option>";
    rebuildMiniVersionPicker();
    return;
  }

  installedVersionProfiles.forEach(profile => {
    const option = document.createElement("option");
    option.value = profile.id;
    option.textContent = profile.id;
    select.appendChild(option);
  });

  select.value = installedVersionProfiles.some(profile => profile.id === selectedVersion)
    ? selectedVersion
    : installedVersionProfiles[0].id;
  rebuildMiniVersionPicker();
}

function rebuildMiniVersionPicker() {
  const select = document.getElementById("mc-version");
  const picker = document.getElementById("mini-version-picker");
  const optionsList = document.getElementById("mini-version-options");
  const current = document.getElementById("mini-version-current");
  if (!select || !picker || !optionsList || !current) return;

  const loaderCounts = installedVersionProfiles.reduce((counts, profile) => {
    counts[profile.loader] = (counts[profile.loader] || 0) + 1;
    return counts;
  }, {});
  document.querySelectorAll("[data-version-loader-filter]").forEach(button => {
    const filter = button.dataset.versionLoaderFilter;
    const count = filter === "all" ? installedVersionProfiles.length : (loaderCounts[filter] || 0);
    button.classList.toggle("active", filter === installedVersionLoaderFilter);
    button.setAttribute("aria-selected", String(filter === installedVersionLoaderFilter));
    button.disabled = count === 0;
  });

  optionsList.innerHTML = "";
  const visibleProfiles = installedVersionProfiles.filter(profile =>
    installedVersionLoaderFilter === "all" || profile.loader === installedVersionLoaderFilter
  );

  visibleProfiles.forEach(profile => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `mini-version-option${profile.id === select.value ? " selected" : ""}`;

    const icon = document.createElement("span");
    icon.className = `mini-version-icon loader-${profile.loader}`;
    icon.textContent = installedLoaderDetails[profile.loader]?.icon || "⛏";

    const copy = document.createElement("span");
    copy.className = "mini-version-copy";
    const name = document.createElement("strong");
    name.textContent = profile.id;
    const description = document.createElement("span");
    const loaderLabel = installedLoaderDetails[profile.loader]?.label || "Minecraft";
    description.textContent = profile.loader === "minecraft"
      ? "Minecraft sin modloader"
      : `${loaderLabel} · Minecraft ${profile.minecraftVersion}`;
    copy.append(name, description);
    button.append(icon, copy);

    button.addEventListener("click", () => {
      select.value = profile.id;
      select.dispatchEvent(new Event("change"));
      picker.classList.remove("open");
      rebuildMiniVersionPicker();
    });
    optionsList.appendChild(button);
  });

  if (!visibleProfiles.length) {
    const empty = document.createElement("div");
    empty.className = "mini-version-empty";
    empty.textContent = "No hay perfiles instalados para este modloader.";
    optionsList.appendChild(empty);
  }

  const selected = select.options[select.selectedIndex];
  const selectedProfile = installedVersionProfiles.find(profile => profile.id === selected?.value);
  current.querySelector("strong").textContent = selected?.textContent || "Sin versiones instaladas";
  const currentDescription = current.querySelector(".mini-version-copy span");
  if (currentDescription) {
    currentDescription.textContent = selectedProfile
      ? (selectedProfile.loader === "minecraft"
          ? "Minecraft sin modloader"
          : `${installedLoaderDetails[selectedProfile.loader]?.label || "Minecraft"} · Minecraft ${selectedProfile.minecraftVersion}`)
      : "Versiones descargadas";
  }
  const currentIcon = current.querySelector(".mini-version-icon");
  if (currentIcon) {
    currentIcon.className = `mini-version-icon${selectedProfile ? ` loader-${selectedProfile.loader}` : ""}`;
    currentIcon.textContent = selectedProfile
      ? (installedLoaderDetails[selectedProfile.loader]?.icon || "⛏")
      : "⛏";
  }
}

function showLaunchExperience(target, stage = "Preparando el lanzamiento...") {
  launchTargetName = target || "Minecraft";
  launchProgressValue = 8;
  launchProgressComplete = false;
  document.body.classList.add("launching");
  document.getElementById("launch-experience")?.classList.add("active");
  alignLaunchHeroToPlayButton();
  const title = document.getElementById("launch-target-title");
  const label = document.getElementById("launch-stage-label");
  const statusBox = document.getElementById("status-box");
  if (statusBox) statusBox.innerHTML = "";
  if (title) title.textContent = launchTargetName;
  if (label) label.textContent = stage;
  const fill = document.getElementById("launch-progress-fill");
  if (fill) { fill.classList.add("indeterminate"); fill.style.width = "32%"; }
  document.querySelector(".launch-status-card")?.toggleAttribute("hidden", launchStatusMode === "hidden");
}

function updateLaunchProgress(message, forceComplete = false) {
  const text = String(message || "");
  const label = document.getElementById("launch-stage-label");
  const fill = document.getElementById("launch-progress-fill");
  if (!fill) return;
  let stage = "Preparando el lanzamiento...";
  let progress = 12;
  if (/error/i.test(text)) { stage = "No se pudo completar el proceso"; progress = launchProgressValue; }
  else if (/cerrado|closed/i.test(text)) { stage = "Minecraft se cerró"; progress = launchProgressValue; }
  else if (/lanzado|iniciando juego|launch|preparando el lanzamiento/i.test(text)) { stage = "Minecraft está abriendo..."; progress = 88; }
  else if (/java/i.test(text)) { stage = "Esperando a Java..."; progress = 70; }
  else if (/forge/i.test(text)) { stage = "Preparando Forge..."; progress = 58; }
  else if (/librer|client\.jar|mods|config|manifest|descargando|archivo/i.test(text)) { stage = "Preparando archivos..."; progress = 35; }
  if (forceComplete) { stage = "Listo"; progress = 100; }
  if (launchProgressComplete && progress < 100) return;
  launchProgressValue = Math.max(launchProgressValue, progress);
  launchProgressComplete = launchProgressValue >= 100;
  if (label) label.textContent = stage;
  fill.classList.remove("indeterminate");
  fill.style.width = `${launchProgressValue}%`;
}

function finishLaunchExperience(delay = 1800) {
  updateLaunchProgress("Listo", true);
  setTimeout(() => {
    document.body.classList.remove("launching");
    document.getElementById("launch-experience")?.classList.remove("active");
  }, delay);
}

function isAccountSelected() {
  return !!document.querySelector(".account-circle.selected");
}

function setSkinButtonState(isOffline) {
  [document.getElementById("open-skin"), document.getElementById("open-skin-mods")]
    .filter(Boolean)
    .forEach(skinBtn => {
      skinBtn.style.opacity = isOffline ? "1" : "0.3";
      skinBtn.style.pointerEvents = isOffline ? "auto" : "none";
    });
}

function closeAccountMenus(exceptMenu = null) {
  document.querySelectorAll(".account-menu.show").forEach(menu => {
    if (menu !== exceptMenu) {
      menu.classList.remove("show");
    }
  });
}

function updatePlayButtonState() {
  const actionBtn = document.getElementById("event-action-btn");
  if (!actionBtn) return;
  const eventFinalized = isEventFinalized(activeEvent);
  actionBtn.disabled = eventInstallInProgress
    || minecraftRunning
    || eventFinalized
    || (activeEventInstalled && !activeEventUpdateAvailable && !isAccountSelected());
  if (!eventInstallInProgress) {
    actionBtn.textContent = eventFinalized
      ? "Evento finalizado"
      : (activeEventUpdateAvailable
          ? "Actualizar"
          : (activeEventInstalled
              ? (minecraftRunning ? "Jugando" : "Jugar")
              : "Instalar"));
  }
}

function updateLaunchButtonState() {
  const launchBtn = document.getElementById("launch-minecraft-btn");
  if (!launchBtn) return;
  launchBtn.disabled = minecraftRunning;
  launchBtn.textContent = minecraftRunning ? "Jugando" : "Jugar";
  updatePlayButtonState();
}

let steveHeadDataUrl = null;
const accountHeadCache = new Map();

function getSteveHeadDataUrl() {
  if (steveHeadDataUrl) return steveHeadDataUrl;

  const pixels = [
    ["#3f2a1c", "#3f2a1c", "#4a2f1f", "#5a3924", "#5a3924", "#4a2f1f", "#3f2a1c", "#3a2519"],
    ["#4a2f1f", "#c88b62", "#d79b72", "#d79b72", "#d79b72", "#cf936b", "#bd7d55", "#3f2a1c"],
    ["#b97852", "#dca078", "#e5ad86", "#dca078", "#dca078", "#e5ad86", "#d49a72", "#aa6c49"],
    ["#b97852", "#e0a47c", "#ffffff", "#4a6f9e", "#d9966c", "#ffffff", "#4a6f9e", "#b97852"],
    ["#ad6e4c", "#d9966c", "#c9855d", "#c9855d", "#c9855d", "#c9855d", "#d9966c", "#ad6e4c"],
    ["#9c5f40", "#c9855d", "#c9855d", "#7a3f2b", "#7a3f2b", "#c9855d", "#c9855d", "#9c5f40"],
    ["#8e563a", "#ba7651", "#7a3f2b", "#7a3f2b", "#7a3f2b", "#7a3f2b", "#ba7651", "#8e563a"],
    ["#7e4b33", "#8e563a", "#9c5f40", "#9c5f40", "#9c5f40", "#9c5f40", "#8e563a", "#7e4b33"]
  ];

  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  pixels.forEach((row, y) => {
    row.forEach((color, x) => {
      ctx.fillStyle = color;
      ctx.fillRect(x * 8, y * 8, 8, 8);
    });
  });
  steveHeadDataUrl = canvas.toDataURL("image/png");
  return steveHeadDataUrl;
}

function cropMinecraftHead(skinDataUrl) {
  if (!skinDataUrl) return Promise.resolve(getSteveHeadDataUrl());

  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const scale = img.naturalWidth / 64;
      const canvas = document.createElement("canvas");
      canvas.width = 64;
      canvas.height = 64;
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 8 * scale, 8 * scale, 8 * scale, 8 * scale, 0, 0, 64, 64);
      if (img.naturalWidth >= 64) {
        ctx.drawImage(img, 40 * scale, 8 * scale, 8 * scale, 8 * scale, 0, 0, 64, 64);
      }
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => resolve(getSteveHeadDataUrl());
    img.src = skinDataUrl;
  });
}

async function applyAccountHead(circle, account) {
  if (!circle) return;
  circle.style.setProperty("--account-head", `url("${getSteveHeadDataUrl()}")`);

  try {
    const cacheKey = `${account.type || ""}:${account.username || ""}:${account.uuid || ""}`;
    let resultPromise = accountHeadCache.get(cacheKey);
    if (!resultPromise) {
      resultPromise = ipcRenderer.invoke("get-account-head", {
        username: account.username,
        type: account.type,
        uuid: account.uuid
      });
      accountHeadCache.set(cacheKey, resultPromise);
    }
    const result = await resultPromise;
    const headDataUrl = await cropMinecraftHead(result?.skinDataUrl);
    circle.style.setProperty("--account-head", `url("${headDataUrl}")`);
    circle.dataset.headSource = result?.source || "steve";
  } catch (err) {
    console.warn(`No se pudo cargar cabeza de ${account.username}:`, err);
    circle.style.setProperty("--account-head", `url("${getSteveHeadDataUrl()}")`);
    circle.dataset.headSource = "steve";
  }
}

function persistSelectedAccount() {
  ipcRenderer.send("save-config", {
    lastSelectedAccount: selectedAccountUsername || null,
    silent: true
  });
}

function persistSelectedVersion() {
  const version = document.getElementById("mc-version")?.value || null;
  ipcRenderer.send("save-config", {
    lastSelectedVersion: version,
    silent: true
  });
}

function getSelectedLaunchAccount() {
  const selected = document.querySelector(".account-circle.selected");
  if (!selected) return null;
  const item = selected.closest(".account-item");
  if (!item) return null;
  return {
    username: item.dataset.username,
    type: item.dataset.premium === "true" ? "premium" : "offline"
  };
}

function sendLaunchRequest(request) {
  if (!request) return;
  lastLaunchRequest = request;
  if (request.kind === "event") {
    ipcRenderer.send("launch-event", {
      account: request.account,
      eventName: request.eventName,
      minecraftVersion: request.minecraftVersion,
      forgeVersion: request.forgeVersion
    });
    return;
  }
  ipcRenderer.send("launch-account", request.account);
}

function setAccountModalMode(modalId, mode) {
  const modal = document.getElementById(modalId);
  if (!modal) return;
  const choicePanel = modal.querySelector(".account-choice-panel");
  const offlinePanel = modal.querySelector(".account-offline-panel");
  choicePanel?.classList.toggle("active", mode === "choice");
  offlinePanel?.classList.toggle("active", mode === "offline");
}

function openAccountModal(modalId) {
  const modal = document.getElementById(modalId);
  if (!modal) return;
  setAccountModalMode(modalId, "choice");
  const usernameInput = modal.querySelector("input[id^='account-username']");
  if (usernameInput) usernameInput.value = "";
  modal.style.display = "flex";
}

function closeAccountModal(modalId) {
  const modal = document.getElementById(modalId);
  if (!modal) return;
  modal.style.display = "none";
  setAccountModalMode(modalId, "choice");
  const usernameInput = modal.querySelector("input[id^='account-username']");
  if (usernameInput) usernameInput.value = "";
}

function logAccountStatus(boxId, message) {
  const statusBox = document.getElementById(boxId);
  if (!statusBox) return;
  const line = document.createElement("div");
  line.textContent = message;
  statusBox.appendChild(line);
  statusBox.scrollTop = statusBox.scrollHeight;
}

function formatRamGb(mb) {
  return (Number(mb || 0) / 1024).toFixed(2);
}

function clampRamForSlider(value, slider) {
  const max = Number(slider?.max || 16384);
  const min = Number(slider?.min || 512);
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return min;
  return Math.min(Math.max(parsed, min), max);
}

function setConfigTab(name) {
  document.querySelectorAll(".config-tab").forEach(tab => {
    tab.classList.toggle("active", tab.dataset.configTab === name);
  });
  document.querySelectorAll(".config-panel").forEach(panel => {
    panel.classList.toggle("active", panel.dataset.configPanel === name);
  });
}

function setLaunchBehavior(value) {
  document.querySelectorAll("[data-launch-behavior]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.launchBehavior === value);
  });
}

function getLaunchBehavior() {
  return document.querySelector("[data-launch-behavior].active")?.dataset.launchBehavior || "hide";
}

function refreshLauncherVideoPlayback() {
  if (typeof window.updateLauncherVideoPlayback === "function") {
    window.updateLauncherVideoPlayback();
  }
}

function playLauncherVideo(name, options = {}) {
  if (window.launcherVideoManager) {
    window.launcherVideoManager.play(name, options);
  }
}

function unloadLauncherVideo(name) {
  if (window.launcherVideoManager) {
    window.launcherVideoManager.unload(name);
  }
}

function watchModalVideoState() {
  const modalIds = [
    "account-modal",
    "account-modal-mods",
    "config-modal",
    "update-modal",
    "close-launcher-modal",
    "skin-modal",
    "event-password-modal",
    "admin-chat-modal"
  ];

  const observer = new MutationObserver(refreshLauncherVideoPlayback);
  modalIds.forEach(id => {
    const modal = document.getElementById(id);
    if (modal) observer.observe(modal, { attributes: true, attributeFilter: ["class", "style"] });
  });
  refreshLauncherVideoPlayback();
}

function updateRamLabels() {
  const ramSlider = document.getElementById("ram-slider");
  const ramValue = document.getElementById("ram-value");
  const ramValueGb = document.getElementById("ram-value-gb");
  const ramWarning = document.getElementById("ram-warning");
  if (!ramSlider || !ramValue) return;

  const ram = clampRamForSlider(ramSlider.value, ramSlider);
  ramSlider.value = ram;
  ramValue.textContent = ram;
  if (ramValueGb) ramValueGb.textContent = formatRamGb(ram);

  if (ramWarning) {
    const max = Number(ramSlider.max || 0);
    const half = max / 2;
    ramWarning.classList.toggle("error", Number(ram) > half);
    ramWarning.textContent = Number(ram) > half
      ? "Estas asignando mas de la mitad de la RAM detectada."
      : "";
  }
}

async function updateMcFolderStatus() {
  const mcFolderInput = document.getElementById("mc-folder");
  const status = document.getElementById("mc-folder-status");
  if (!mcFolderInput || !status) return;
  const result = await ipcRenderer.invoke("validate-mc-folder", mcFolderInput.value);
  status.textContent = result?.message || "";
  status.classList.toggle("error", !result?.ok);
}

function fillSystemInfo(cfg) {
  const ramSlider = document.getElementById("ram-slider");
  const ramLabel = document.getElementById("system-ram-label");
  const versionLabel = document.getElementById("launcher-version-label");
  const platformLabel = document.getElementById("system-platform-label");
  const dataLabel = document.getElementById("launcher-data-label");
  const maxMb = cfg?.system?.ram?.maxMb || 16384;

  if (ramSlider) ramSlider.max = String(maxMb);
  if (ramLabel) ramLabel.textContent = `${cfg?.system?.ram?.totalGbLabel || "No detectada"} (${maxMb} MB disponibles para el slider)`;
  if (versionLabel) versionLabel.textContent = cfg?.system?.launcherVersion || "-";
  if (platformLabel) platformLabel.textContent = `${cfg?.system?.platform || "-"} ${cfg?.system?.arch || ""}`.trim();
  if (dataLabel) dataLabel.textContent = cfg?.system?.dataDir || "-";
}

function updateSelectedAccountLabel() {
  const label = document.getElementById("selected-account-label");
  if (!label) return;
  label.textContent = selectedAccountUsername || "Ninguna";
}

async function refreshAccountsUI() {
  accountHeadCache.clear();
  document.querySelectorAll(".account-list").forEach(list => {
    list.querySelectorAll(".account-item").forEach(item => item.remove());
  });

  const accounts = await ipcRenderer.invoke("get-accounts");
  cachedAccounts = accounts;
  const selected = selectedAccountUsername
    ? accounts.find(acc => acc.username === selectedAccountUsername)
    : null;

  if (selectedAccountUsername && !selected) {
    selectedAccountUsername = null;
    selectedOfflineUser = null;
    setSkinButtonState(false);
    persistSelectedAccount();
    updateSelectedAccountLabel();
  }

  accounts.forEach(acc => addAccountToUI(acc));

  if (!selectedAccountUsername) {
    selectedOfflineUser = null;
    setSkinButtonState(false);
  }

  updateSelectedAccountLabel();
  updatePlayButtonState();
}

function initAdminChat() {
  const modal = document.getElementById("admin-chat-modal");
  const passwordPanel = document.getElementById("admin-chat-password-panel");
  const roomPanel = document.getElementById("admin-chat-room-panel");
  const passwordInput = document.getElementById("admin-chat-password");
  const unlockBtn = document.getElementById("admin-chat-unlock");
  const closePasswordBtn = document.getElementById("admin-chat-close-password");
  const createBtn = document.getElementById("admin-chat-create");
  const joinBtn = document.getElementById("admin-chat-join");
  const disconnectBtn = document.getElementById("admin-chat-disconnect");
  const closeBtn = document.getElementById("admin-chat-close");
  const roomInput = document.getElementById("admin-chat-room-input");
  const roomIdBox = document.getElementById("admin-chat-room-id");
  const nameBox = document.getElementById("admin-chat-name");
  const logBox = document.getElementById("admin-chat-log");
  const passwordStatus = document.getElementById("admin-chat-password-status");
  const messageInput = document.getElementById("admin-chat-message");
  const sendBtn = document.getElementById("admin-chat-send");
  const configModal = document.getElementById("config-modal");
  if (!modal || !passwordPanel || !roomPanel) return;

  let secretBuffer = "";
  let peer = null;
  let isHost = false;
  let connections = new Map();

  const getAdminChatName = () => {
    const selectedItem = document.querySelector(".account-circle.selected")?.closest(".account-item");
    const selectedName = selectedItem?.dataset?.username || selectedAccountUsername;
    return selectedName || `Admin-${Math.random().toString(36).slice(2, 6)}`;
  };

  let adminChatName = getAdminChatName();

  const setPanel = (name) => {
    passwordPanel.classList.toggle("active", name === "password");
    roomPanel.classList.toggle("active", name === "room");
  };

  const writeLog = (text, type = "system") => {
    if (!logBox) return;
    const line = document.createElement("div");
    line.className = `admin-chat-message ${type}`;
    line.textContent = text;
    logBox.appendChild(line);
    logBox.scrollTop = logBox.scrollHeight;
  };

  const writeChatMessage = (from, message, local = false) => {
    writeLog(`${from}: ${message}`, local ? "local" : "remote");
  };

  const sendToConnection = (conn, payload) => {
    if (conn && conn.open) conn.send(payload);
  };

  const broadcast = (payload, exceptPeerId = null) => {
    connections.forEach((conn, peerId) => {
      if (peerId !== exceptPeerId) sendToConnection(conn, payload);
    });
  };

  const closeConnection = () => {
    const hadSession = !!peer || connections.size > 0;
    connections.forEach(conn => conn.close());
    connections.clear();
    if (peer) {
      peer.destroy();
      peer = null;
    }
    isHost = false;
    if (roomIdBox) roomIdBox.textContent = "";
    if (hadSession) writeLog("Sala cerrada.");
  };

  const bindConnection = (conn) => {
    connections.set(conn.peer, conn);
    writeLog("Conectando con otro administrador...");

    conn.on("open", () => {
      writeLog("Conexion P2P activa.");
      sendToConnection(conn, {
        type: "hello",
        from: adminChatName
      });
    });
    conn.on("data", data => {
      const payload = typeof data === "object" && data ? data : { type: "chat", from: "Admin", message: String(data) };

      if (payload.type === "hello") {
        conn.metadata = {
          ...(conn.metadata || {}),
          adminName: payload.from || "Admin"
        };
        writeLog(`${conn.metadata.adminName} se conecto.`);
        if (isHost) {
          broadcast({
            type: "system",
            message: `${conn.metadata.adminName} se conecto.`
          }, conn.peer);
        }
        return;
      }

      if (payload.type === "chat") {
        writeChatMessage(payload.from || "Admin", payload.message || "");
        if (isHost) broadcast(payload, conn.peer);
        return;
      }

      if (payload.type === "system") {
        writeLog(payload.message || "", "system");
      }
    });
    conn.on("close", () => {
      const name = conn.metadata?.adminName || "Un administrador";
      connections.delete(conn.peer);
      writeLog(`${name} se desconecto.`);
      if (isHost) {
        broadcast({
          type: "system",
          message: `${name} se desconecto.`
        });
      }
    });
    conn.on("error", err => {
      writeLog(`Error de conexion: ${err.message || err}`);
    });
  };

  const openSecretModal = () => {
    if (passwordInput) passwordInput.value = "";
    if (passwordStatus) {
      passwordStatus.style.display = "none";
      passwordStatus.textContent = "";
    }
    setPanel("password");
    modal.style.display = "flex";
    setTimeout(() => passwordInput?.focus(), 30);
  };

  const unlockRoomPanel = () => {
    if ((passwordInput?.value || "") !== TEMP_ADMIN_CHAT_PASSWORD) {
      if (passwordStatus) {
        passwordStatus.textContent = "Contrasena incorrecta.";
        passwordStatus.style.display = "block";
      }
      if (passwordInput) passwordInput.value = "";
      return;
    }
    if (passwordStatus) passwordStatus.style.display = "none";
    adminChatName = getAdminChatName();
    if (nameBox) nameBox.textContent = `Tu nombre en el chat: ${adminChatName}`;
    setPanel("room");
    writeLog("Panel admin desbloqueado.");
  };

  document.addEventListener("keydown", event => {
    const configVisible = !!configModal
      && configModal.classList.contains("show")
      && getComputedStyle(configModal).display !== "none";
    if (!configVisible) {
      secretBuffer = "";
      return;
    }
    if (event.ctrlKey || event.altKey || event.metaKey || event.key.length !== 1) return;

    secretBuffer = `${secretBuffer}${event.key.toLowerCase()}`.slice(-5);
    if (secretBuffer === "irene") {
      secretBuffer = "";
      openSecretModal();
    }
  });

  unlockBtn?.addEventListener("click", unlockRoomPanel);
  passwordInput?.addEventListener("keydown", event => {
    if (event.key === "Enter") unlockRoomPanel();
  });

  createBtn?.addEventListener("click", () => {
    closeConnection();
    adminChatName = getAdminChatName();
    isHost = true;
    const roomId = `suha-admin-${Math.random().toString(36).slice(2, 8)}`;
    peer = new Peer(roomId);

    peer.on("open", id => {
      if (roomIdBox) roomIdBox.textContent = `Comparte este ID: ${id}`;
      if (roomInput) roomInput.value = id;
      writeLog("Sala creada. Esperando conexion...");
    });
    peer.on("connection", bindConnection);
    peer.on("error", err => {
      writeLog(`Error de sala: ${err.message || err}`);
    });
  });

  joinBtn?.addEventListener("click", () => {
    const roomId = (roomInput?.value || "").trim();
    if (!roomId) {
      writeLog("Escribe el ID de sala para unirte.");
      return;
    }
    closeConnection();
    adminChatName = getAdminChatName();
    isHost = false;
    peer = new Peer();
    peer.on("open", () => {
      bindConnection(peer.connect(roomId));
      if (roomIdBox) roomIdBox.textContent = `Unido a: ${roomId}`;
    });
    peer.on("error", err => {
      writeLog(`Error de sala: ${err.message || err}`);
    });
  });

  const sendMessage = () => {
    const msg = (messageInput?.value || "").trim();
    if (!msg) return;
    if (!connections.size) {
      writeLog("No hay una conexion activa.");
      return;
    }
    const payload = {
      type: "chat",
      from: adminChatName,
      message: msg
    };
    broadcast(payload);
    writeChatMessage(adminChatName, msg, true);
    if (messageInput) messageInput.value = "";
  };

  sendBtn?.addEventListener("click", sendMessage);
  messageInput?.addEventListener("keydown", event => {
    if (event.key === "Enter") sendMessage();
  });
  disconnectBtn?.addEventListener("click", closeConnection);
  closePasswordBtn?.addEventListener("click", () => {
    modal.style.display = "none";
  });
  closeBtn?.addEventListener("click", () => {
    modal.style.display = "none";
  });
  window.addEventListener("beforeunload", closeConnection);
}

window.addEventListener("DOMContentLoaded", async () => {
  const versionSelect = document.getElementById("mc-version");
  const installSelect = document.getElementById("install-version");
  const launchExperience = document.getElementById("launch-experience");
  window.setWelcomeLoadingStatus?.("Validando configuración...", 16);
  if (launchExperience?.parentElement !== document.body) document.body.appendChild(launchExperience);
  initAdminChat();
  watchModalVideoState();

  // Cargar configuración automática
  const cfg = await ipcRenderer.invoke("get-config");
  window.setWelcomeLoadingStatus?.("Preparando archivos locales...", 32);
  fillSystemInfo(cfg);
  if (document.getElementById("mc-folder")) {
    document.getElementById("mc-folder").value = cfg.mcFolder;
    await updateMcFolderStatus();
  }
  if (document.getElementById("ram-slider")) {
    document.getElementById("ram-slider").value = cfg.ram;
    updateRamLabels();
  }
  if (cfg && typeof cfg.lastSelectedAccount === "string" && cfg.lastSelectedAccount.trim()) {
    selectedAccountUsername = cfg.lastSelectedAccount;
    updateSelectedAccountLabel();
  }
  setLaunchBehavior(cfg.launchBehavior || "hide");
  const showLaunchLogs = document.getElementById("show-launch-logs");
  if (showLaunchLogs) showLaunchLogs.checked = !!cfg.showLaunchLogs;
  const statusMode = document.getElementById("launch-status-mode");
  if (statusMode) statusMode.value = launchStatusMode;

  // Guardar configuraci�n
  const saveBtn = document.getElementById("save-config");
  if (saveBtn) {
    saveBtn.addEventListener("click", async () => {
      const ram = document.getElementById("ram-slider").value;
      const configModal = document.getElementById("config-modal");
      const mode = configModal?.dataset?.mode || "main";
      let mcFolder = document.getElementById("mc-folder")?.value || "";
      if (mode === "event") {
        const current = await ipcRenderer.invoke("get-config");
        mcFolder = current.mcFolder;
      }
      ipcRenderer.send("save-config", {
        ram,
        mcFolder,
        launchBehavior: getLaunchBehavior(),
        showLaunchLogs: document.getElementById("launch-status-mode")?.value === "detailed"
      });
      launchStatusMode = document.getElementById("launch-status-mode")?.value || "basic";
      localStorage.setItem("launchStatusMode", launchStatusMode);
      // Cerrar modal tras guardar
      if (configModal) {
        configModal.classList.remove("show");
        setTimeout(() => (configModal.style.display = "none"), 400);
      }
    });
  }

  // Listener de noticias
  const newsBtns = [
    document.getElementById("open-news"),
    document.getElementById("open-news-events"),
    document.getElementById("open-news-mods")
  ].filter(Boolean);
  newsBtns.forEach(btn => {
    btn.addEventListener("click", () => {
      shell.openExternal("https://spydchata.github.io/SuHa-launcher/noticias.html");
    });
  });

  const discordBtns = [
    document.getElementById("open-discord"),
    document.getElementById("open-discord-events"),
    document.getElementById("open-discord-mods")
  ].filter(Boolean);
  discordBtns.forEach(btn => {
    btn.addEventListener("click", () => {
      shell.openExternal("https://discord.gg/f6c7awzvah");
    });
  });

  document.getElementById("open-instagram")?.addEventListener("click", () => {
    shell.openExternal("https://www.instagram.com/eliseo_elraro/");
  });

  // Cargar versiones instaladas
  window.setWelcomeLoadingStatus?.("Comprobando versiones instaladas...", 48);
  const installedProfiles = await ipcRenderer.invoke("get-installed-version-profiles");
  setInstalledVersionOptions(installedProfiles, cfg.lastSelectedVersion);
  if (installedProfiles.length) {
    persistSelectedVersion();
  }
  versionSelect.addEventListener("change", persistSelectedVersion);
  document.getElementById("mini-version-current")?.addEventListener("click", () => {
    document.getElementById("mini-version-picker")?.classList.toggle("open");
  });
  document.querySelectorAll("[data-version-loader-filter]").forEach(button => {
    button.addEventListener("click", event => {
      event.stopPropagation();
      if (button.disabled) return;
      installedVersionLoaderFilter = button.dataset.versionLoaderFilter;
      rebuildMiniVersionPicker();
    });
  });
  updateLaunchButtonState();

  // Cargar versiones instalables
  window.setWelcomeLoadingStatus?.("Buscando actualizaciones...", 64);
  const installVersions = await ipcRenderer.invoke("get-installable-versions").catch(error => {
    console.error("No se pudo cargar el catálogo de Minecraft:", error);
    return [];
  });
  installVersionCatalog = installVersions.map(v => typeof v === "string" ? { id:v, type:"release", releaseTime:"" } : v);
  installVersionCatalog.forEach(v => {
    const opt = document.createElement("option");
    opt.value = v.id;
    opt.textContent = v.id;
    installSelect.appendChild(opt);
  });
  forgeVersionCatalog = await ipcRenderer.invoke("get-installable-forge-versions").catch(error => {
    console.error("No se pudo cargar el catálogo de Forge:", error);
    return [];
  });
  const fabricCatalog = await ipcRenderer.invoke("get-installable-fabric-versions").catch(error => {
    console.error("No se pudo cargar el catálogo de Fabric:", error);
    return { versions: [], loaders: { stable: null, latest: null } };
  });
  fabricVersionCatalog = Array.isArray(fabricCatalog?.versions) ? fabricCatalog.versions : [];
  fabricLoaderVersions = {
    stable: fabricCatalog?.loaders?.stable || null,
    latest: fabricCatalog?.loaders?.latest || fabricCatalog?.loaders?.stable || null
  };
  neoForgeVersionCatalog = await ipcRenderer.invoke("get-installable-neoforge-versions").catch(error => {
    console.error("No se pudo cargar el cat\u00e1logo estable de NeoForge:", error);
    return [];
  });
  window.setWelcomeLoadingStatus?.("Organizando archivos...", 84);
  renderInstallVersionCatalog();
  if (!installVersionCatalog.length) {
    const list = document.getElementById("install-version-list");
    if (list) list.innerHTML = '<div class="version-install-empty">No pudimos cargar las versiones. Revisa tu conexión e inténtalo nuevamente.</div>';
  }

  const versionInstallModal = document.getElementById("version-install-modal");
  document.getElementById("open-version-installer")?.addEventListener("click", () => {
    versionInstallModal?.classList.add("show");
    document.body.classList.add("modal-open");
    document.getElementById("install-version-search")?.focus();
  });
  document.getElementById("close-version-installer")?.addEventListener("click", closeVersionInstaller);
  document.querySelectorAll("[data-install-loader]").forEach(button => {
    button.addEventListener("click", () => setInstallLoaderType(button.dataset.installLoader));
  });
  document.querySelectorAll("[data-forge-channel]").forEach(button => {
    button.addEventListener("click", () => {
      if (installDownloadInProgress) return;
      forgeBuildChannel = button.dataset.forgeChannel;
      document.querySelectorAll("[data-forge-channel]").forEach(option => option.classList.toggle("active", option === button));
      if (selectedInstallVersion && installLoaderType === "forge") selectInstallVersion(selectedInstallVersion);
      else renderInstallVersionCatalog();
    });
  });
  document.querySelectorAll("[data-fabric-channel]").forEach(button => {
    button.addEventListener("click", () => {
      if (installDownloadInProgress) return;
      fabricLoaderChannel = button.dataset.fabricChannel;
      document.querySelectorAll("[data-fabric-channel]").forEach(option => option.classList.toggle("active", option === button));
      if (selectedInstallVersion && installLoaderType === "fabric") selectInstallVersion(selectedInstallVersion);
      else renderInstallVersionCatalog();
    });
  });
  versionInstallModal?.addEventListener("click", event => {
    if (event.target === versionInstallModal) closeVersionInstaller();
  });
  window.addEventListener("keydown", event => {
    if (event.key === "Escape" && versionInstallModal?.classList.contains("show")) closeVersionInstaller();
  });
  document.querySelectorAll("[data-version-type]").forEach(button => {
    button.addEventListener("click", () => {
      installVersionType = button.dataset.versionType;
      selectedInstallVersion = null;
      document.querySelectorAll("[data-version-type]").forEach(tab => tab.classList.toggle("active", tab === button));
      const summary = document.getElementById("install-selected-version");
      const description = document.getElementById("install-selected-description");
      const confirm = document.getElementById("confirm-version-install");
      if (summary) summary.textContent = installLoaderType === "fabric" ? "Selecciona una versión compatible" : "Selecciona una versión";
      if (description) description.textContent = installVersionType === "snapshot" ? "Las snapshots son versiones de prueba y pueden contener errores." : "Las versiones normales son recomendadas para la mayoría.";
      if (confirm) { confirm.disabled = true; confirm.textContent = installLoaderType === "fabric" ? "Instalar Fabric" : "Descargar versión"; }
      renderInstallVersionCatalog();
    });
  });
  document.getElementById("install-version-search")?.addEventListener("input", renderInstallVersionCatalog);
  document.getElementById("confirm-version-install")?.addEventListener("click", () => {
    if (!selectedInstallVersion || installDownloadInProgress) return;
    installVersion();
  });

  // Cargar cuentas guardadas
  window.setWelcomeLoadingStatus?.("Sincronizando tus cuentas...", 94);
  await refreshAccountsUI();
  window.finishWelcomeLoading?.();

// Delegación de eventos para cualquier botón "+"
document.addEventListener("click", e => {
  if (!e.target.closest(".account-actions")) {
    closeAccountMenus();
  }

  const addBtn = e.target.closest(".add-account");
  if (addBtn) {
    // Si el botón está dentro del main-container → abre modal normal
    if (addBtn.closest("#main-container")) {
      openAccountModal("account-modal");
    }
    // Si el botón está dentro del mods-container → abre modal mods
    else if (addBtn.closest("#mods-container")) {
      openAccountModal("account-modal-mods");
    }
  }
});




  const microsoftAccountBtn = document.getElementById("login-microsoft-account");
  const offlineAccountBtn = document.getElementById("login-offline-account");
  const cancelAccountChoiceBtn = document.getElementById("cancel-account-choice");

  microsoftAccountBtn?.addEventListener("click", () => {
    ipcRenderer.send("open-login-window");
    logAccountStatus("status-box", "Abriendo ventana de login Microsoft...");
    closeAccountModal("account-modal");
  });

  offlineAccountBtn?.addEventListener("click", () => {
    setAccountModalMode("account-modal", "offline");
    setTimeout(() => document.getElementById("account-username")?.focus(), 30);
  });

  cancelAccountChoiceBtn?.addEventListener("click", () => closeAccountModal("account-modal"));

  document.getElementById("save-account").addEventListener("click", async () => {
    const username = document.getElementById("account-username").value.trim();
    if (!username) return;

    const newAccount = { username, type: "offline" };
    ipcRenderer.send("add-account", newAccount);
    addAccountToUI(newAccount);
    logAccountStatus("status-box", ` Cuenta offline ${username} añadida`);
    closeAccountModal("account-modal");
  });

  document.getElementById("account-username")?.addEventListener("keydown", event => {
    if (event.key === "Enter") document.getElementById("save-account")?.click();
  });

  document.getElementById("cancel-account").addEventListener("click", () => {
    setAccountModalMode("account-modal", "choice");
    document.getElementById("account-username").value = "";
  });

  const microsoftModsBtn = document.getElementById("login-microsoft-account-mods");
  const offlineModsBtn = document.getElementById("login-offline-account-mods");
  const cancelModsChoiceBtn = document.getElementById("cancel-account-choice-mods");

  microsoftModsBtn?.addEventListener("click", () => {
    ipcRenderer.send("open-login-window");
    logAccountStatus("status-box-mods", "Abriendo ventana de login Microsoft...");
    closeAccountModal("account-modal-mods");
  });

  offlineModsBtn?.addEventListener("click", () => {
    setAccountModalMode("account-modal-mods", "offline");
    setTimeout(() => document.getElementById("account-username-mods")?.focus(), 30);
  });

  cancelModsChoiceBtn?.addEventListener("click", () => closeAccountModal("account-modal-mods"));

  // Guardar cuenta offline (modal mods)
  const saveModsBtn = document.getElementById("save-account-mods");
  if (saveModsBtn) {
    saveModsBtn.addEventListener("click", () => {
      const username = document.getElementById("account-username-mods").value.trim();
      if (!username) return;

      const newAccount = { username, type: "offline" };
      ipcRenderer.send("add-account", newAccount);
      addAccountToUI(newAccount);
      logAccountStatus("status-box-mods", ` Cuenta offline ${username} añadida`);
      closeAccountModal("account-modal-mods");
    });
  }

  document.getElementById("account-username-mods")?.addEventListener("keydown", event => {
    if (event.key === "Enter") document.getElementById("save-account-mods")?.click();
  });

  // Cancelar modal mods
  const cancelModsBtn = document.getElementById("cancel-account-mods");
  if (cancelModsBtn) {
    cancelModsBtn.addEventListener("click", () => {
      setAccountModalMode("account-modal-mods", "choice");
      document.getElementById("account-username-mods").value = "";
    });
  }

  // Abrir modal de skin y mostrar preview
  const skinBtns = [
    document.getElementById("open-skin"),
    document.getElementById("open-skin-mods")
  ].filter(Boolean);
  const skinModal = document.getElementById("skin-modal");
  const saveSkinBtn = document.getElementById("save-skin");
  const closeSkinBtn = document.getElementById("close-skin");
  const skinInput = document.getElementById("skinUpload");
  const skinUploadLabel = document.querySelector("label[for='skinUpload']");
  let skinViewer = null;
  let pendingSkinFile = null;

  const getSelectedOfflineAccount = () => {
    return cachedAccounts.find(acc => acc.username === selectedOfflineUser && String(acc.type).toLowerCase() === "offline") || null;
  };

  const ensureSkinViewer = () => {
    if (skinViewer) return skinViewer;
    skinViewer = new skinview3d.SkinViewer({
      canvas: document.getElementById("viewer3d"),
      width: 300,
      height: 300
    });
    skinViewer.controls.enableZoom = true;
    skinViewer.controls.enableRotate = true;
    skinViewer.animation = new skinview3d.WalkingAnimation();
    skinViewer.animation.speed = 1;
    return skinViewer;
  };

  const openSkinModal = async () => {
    if (!selectedOfflineUser) return;
    pendingSkinFile = null;
    if (skinInput) skinInput.value = "";
    skinModal.style.display = "flex";

    const viewer = ensureSkinViewer();
    const selectedAccount = getSelectedOfflineAccount();
    if (skinUploadLabel) {
      skinUploadLabel.textContent = selectedAccount?.skin ? "Cambiar skin (.png)" : "Subir skin (.png)";
    }

    const previewUrl = await ipcRenderer.invoke("get-skin-preview", selectedOfflineUser);
    if (previewUrl) {
      viewer.loadSkin(`${previewUrl}?t=${Date.now()}`);
    }
  };
  skinBtns.forEach(skinBtn => skinBtn.addEventListener("click", openSkinModal));

  saveSkinBtn.addEventListener("click", () => {
    const file = pendingSkinFile || skinInput?.files?.[0];
    if (!file || !selectedOfflineUser) return;
    ipcRenderer.send("save-skin", { username: selectedOfflineUser, skinPath: file.path });
    if (skinUploadLabel) skinUploadLabel.textContent = "Cambiar skin (.png)";
    skinModal.style.display = "none";
  });

  skinInput?.addEventListener("change", e => {
    const file = e.target.files[0];
    if (!file) return;
    pendingSkinFile = file;
    if (skinUploadLabel) skinUploadLabel.textContent = file.name;
    const reader = new FileReader();
    reader.onload = ev => ensureSkinViewer().loadSkin(ev.target.result);
    reader.readAsDataURL(file);
  });

  closeSkinBtn.addEventListener("click", () => {
    skinModal.style.display = "none";
  });

  // Configuraci�n (modal) con modo main/event
  const configModal = document.getElementById("config-modal");
  const openConfigMain = document.getElementById("open-config");
  const openConfigEvents = document.getElementById("open-config-events");
  const openConfigMods = document.getElementById("open-config-mods");
  const closeConfig = document.getElementById("close-config");
  const ramSlider = document.getElementById("ram-slider");
  const mcFolderRow = document.getElementById("config-mc-folder-row");
  const mcFolderInput = document.getElementById("mc-folder");
  const browseBtn = document.getElementById("browse-folder");
  const openMcFolderBtn = document.getElementById("open-mc-folder");
  const resetMcFolderBtn = document.getElementById("reset-mc-folder");
  const openEventsFolderBtn = document.getElementById("open-events-folder");
  const clearEventTempBtn = document.getElementById("clear-event-temp");
  const eventTempStatus = document.getElementById("event-temp-status");

  document.querySelectorAll(".config-tab").forEach(tab => {
    tab.addEventListener("click", () => setConfigTab(tab.dataset.configTab));
  });

  document.querySelectorAll("[data-launch-behavior]").forEach(btn => {
    btn.addEventListener("click", () => setLaunchBehavior(btn.dataset.launchBehavior));
  });

  document.querySelectorAll(".ram-preset").forEach(btn => {
    btn.addEventListener("click", () => {
      if (!ramSlider) return;
      ramSlider.value = clampRamForSlider(btn.dataset.ram, ramSlider);
      updateRamLabels();
    });
  });

  const openConfig = async (mode) => {
    if (!configModal) return;
    configModal.dataset.mode = mode;

    const current = await ipcRenderer.invoke("get-config");
    fillSystemInfo(current);
    if (ramSlider) {
      ramSlider.value = current.ram;
      updateRamLabels();
    }
    if (mcFolderInput) {
      mcFolderInput.value = current.mcFolder;
      updateMcFolderStatus();
    }
    setLaunchBehavior(current.launchBehavior || "hide");
    const showLaunchLogsInput = document.getElementById("show-launch-logs");
    if (showLaunchLogsInput) showLaunchLogsInput.checked = !!current.showLaunchLogs;
    updateSelectedAccountLabel();

    if (mcFolderRow) {
      mcFolderRow.style.display = mode === "event" ? "none" : "block";
    }
    if (browseBtn) {
      browseBtn.style.display = mode === "event" ? "none" : "inline-block";
    }

    configModal.style.display = "flex";
    setTimeout(() => configModal.classList.add("show"), 10);
  };

  if (openConfigMain) {
    openConfigMain.addEventListener("click", () => openConfig("main"));
  }
  if (openConfigEvents) {
    openConfigEvents.addEventListener("click", () => openConfig("event"));
  }
  if (openConfigMods) {
    openConfigMods.addEventListener("click", () => openConfig("event"));
  }
  if (closeConfig && configModal) {
    closeConfig.addEventListener("click", () => {
      configModal.classList.remove("show");
      setTimeout(() => (configModal.style.display = "none"), 400);
    });
  }
  if (ramSlider) {
    ramSlider.addEventListener("input", () => {
      updateRamLabels();
    });
  }
  if (browseBtn && mcFolderInput) {
    browseBtn.addEventListener("click", async () => {
      const folder = await ipcRenderer.invoke("select-folder");
      if (!folder) return;
      mcFolderInput.value = folder;
      updateMcFolderStatus();
    });
  }
  if (openMcFolderBtn && mcFolderInput) {
    openMcFolderBtn.addEventListener("click", async () => {
      const result = await ipcRenderer.invoke("open-path", mcFolderInput.value);
      if (!result?.ok) {
        const status = document.getElementById("mc-folder-status");
        if (status) {
          status.textContent = result?.message || "No se pudo abrir la carpeta.";
          status.classList.add("error");
        }
      }
    });
  }
  if (resetMcFolderBtn && mcFolderInput) {
    resetMcFolderBtn.addEventListener("click", async () => {
      mcFolderInput.value = await ipcRenderer.invoke("get-default-mc-folder");
      updateMcFolderStatus();
    });
  }
  if (openEventsFolderBtn) {
    openEventsFolderBtn.addEventListener("click", async () => {
      const result = await ipcRenderer.invoke("open-events-folder");
      if (eventTempStatus && !result?.ok) {
        eventTempStatus.textContent = result?.message || "No se pudo abrir la carpeta de eventos.";
        eventTempStatus.classList.add("error");
      }
    });
  }
  if (clearEventTempBtn) {
    clearEventTempBtn.addEventListener("click", async () => {
      const result = await ipcRenderer.invoke("clear-event-temp");
      if (!eventTempStatus) return;
      eventTempStatus.textContent = result?.ok
        ? `Temporales eliminados: ${result.removed || 0}`
        : "No se pudieron limpiar los temporales.";
      eventTempStatus.classList.toggle("error", !result?.ok);
    });
  }
});

// Añadir cuenta a la UI
function addAccountToUI(acc) {
  const accountType = String(acc.type || "").toLowerCase();
  const isOffline = accountType === "offline";

  document.querySelectorAll(".account-list").forEach(list => {
    const newItem = document.createElement("div");
    newItem.classList.add("account-item");
    newItem.dataset.username = acc.username;
    newItem.dataset.premium = (acc.type === "premium");

    const circle = document.createElement("div");
    circle.className = "account-circle";
    circle.setAttribute("aria-hidden", "true");
    applyAccountHead(circle, acc);

    const name = document.createElement("div");
    name.className = "account-name";
    name.textContent = `${acc.username} (${acc.type})`;

    const actions = document.createElement("div");
    actions.className = "account-actions";

    const optionsBtn = document.createElement("button");
    optionsBtn.type = "button";
    optionsBtn.className = "account-menu-btn";
    optionsBtn.textContent = "⋮";
    optionsBtn.title = "Opciones de cuenta";

    const menu = document.createElement("div");
    menu.className = "account-menu";

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "account-menu-action delete";
    deleteBtn.textContent = "Borrar";
    deleteBtn.addEventListener("click", async event => {
      event.stopPropagation();
      menu.classList.remove("show");

      const confirmed = confirm(`Eliminar la cuenta ${acc.username}?`);
      if (!confirmed) return;

      const result = await ipcRenderer.invoke("delete-account", { username: acc.username });
      if (!result || !result.ok) {
        alert(result?.error || "No se pudo borrar la cuenta.");
        return;
      }

      if (selectedAccountUsername === acc.username) {
        selectedAccountUsername = null;
        selectedOfflineUser = null;
        setSkinButtonState(false);
        persistSelectedAccount();
        updateSelectedAccountLabel();
      }
    });
    menu.appendChild(deleteBtn);

    optionsBtn.addEventListener("click", event => {
      event.stopPropagation();
      const willOpen = !menu.classList.contains("show");
      closeAccountMenus();
      if (willOpen) menu.classList.add("show");
    });

    actions.appendChild(optionsBtn);
    actions.appendChild(menu);

    newItem.appendChild(circle);
    newItem.appendChild(name);
    newItem.appendChild(actions);

    list.insertBefore(newItem, list.querySelector(".add-account"));

    if (selectedAccountUsername && acc.username === selectedAccountUsername) {
      circle.classList.add("selected");
      selectedOfflineUser = isOffline ? acc.username : null;
      setSkinButtonState(isOffline);
      updatePlayButtonState();
    }

    newItem.addEventListener("click", () => {
      closeAccountMenus();
      document.querySelectorAll(".account-circle").forEach(c => c.classList.remove("selected"));
      circle.classList.add("selected");
      selectedAccountUsername = acc.username;
      persistSelectedAccount();
      updateSelectedAccountLabel();
      selectedOfflineUser = isOffline ? acc.username : null;
      setSkinButtonState(isOffline);
      updatePlayButtonState();
    });
  });
}


// Botón para iniciar Minecraft
function launchMinecraft() {
  if (minecraftRunning) return;
  const account = getSelectedLaunchAccount();
  if (!account) {
    alert("Selecciona una cuenta primero");
    return;
  }
  const version = document.getElementById("mc-version").value;
  if (!version || version === "No hay versiones instaladas") return;

  persistSelectedVersion();
  showLaunchExperience(version, `Preparando Minecraft ${version}...`);
  sendLaunchRequest({
    kind: "minecraft",
    account: { ...account, version }
  });
}

// Botón para instalar versión
function installVersion() {
  const versionId = installLoaderType === "minecraft"
    ? document.getElementById("install-version").value
    : selectedInstallVersion?.id;
  if (!versionId) return;
  installDownloadInProgress = true;
  document.getElementById("version-install-modal")?.classList.add("downloading");
  const confirm = document.getElementById("confirm-version-install");
  if (confirm) {
    confirm.disabled = true;
    confirm.textContent = installLoaderType === "forge"
      ? "Instalando Forge..."
      : (installLoaderType === "fabric"
          ? "Instalando Fabric..."
          : (installLoaderType === "neoforge" ? "Instalando NeoForge..." : "Descargando..."));
  }
  updateInstallDownloadProgress("", 6);
  if (installLoaderType === "forge") {
    const forgeVersion = getSelectedForgeVersion(selectedInstallVersion);
    if (!forgeVersion) {
      installDownloadInProgress = false;
      document.getElementById("version-install-modal")?.classList.remove("downloading");
      if (confirm) { confirm.disabled = false; confirm.textContent = "Instalar Forge"; }
      return;
    }
    ipcRenderer.send("install-forge-version", { mcVersion: selectedInstallVersion.id, forgeVersion });
  } else if (installLoaderType === "fabric") {
    const loaderVersion = getSelectedFabricLoader();
    if (!loaderVersion) {
      installDownloadInProgress = false;
      document.getElementById("version-install-modal")?.classList.remove("downloading");
      if (confirm) { confirm.disabled = false; confirm.textContent = "Instalar Fabric"; }
      return;
    }
    ipcRenderer.send("install-fabric-version", { mcVersion: selectedInstallVersion.id, loaderVersion });
  } else if (installLoaderType === "neoforge") {
    const neoForgeVersion = getSelectedNeoForgeVersion(selectedInstallVersion);
    if (!neoForgeVersion) {
      installDownloadInProgress = false;
      document.getElementById("version-install-modal")?.classList.remove("downloading");
      if (confirm) { confirm.disabled = false; confirm.textContent = "Instalar NeoForge"; }
      return;
    }
    ipcRenderer.send("install-neoforge-version", { mcVersion: selectedInstallVersion.id });
  } else {
    ipcRenderer.send("install-version", versionId);
  }
}

// Mostrar mensajes de estado
ipcRenderer.on("game-status", (event, message) => {
  updateInstallDownloadProgress(message);
  updateLaunchProgress(message);
  ["status-box", "status-box-mods"].forEach(id => {
    const box = document.getElementById(id);
    if (box) {
      const line = document.createElement("div");
      line.textContent = message;
      box.appendChild(line);
      box.scrollTop = box.scrollHeight;
    }
  });
});

ipcRenderer.on("version-install-progress", (event, progress) => {
  if (!installDownloadInProgress) return;
  const percent = Math.max(0, Math.min(99, Number(progress?.percent) || 0));
  const activeLoader = progress?.loader || installLoaderType;
  const loaderLabel = activeLoader === "forge"
    ? "Instalando Forge"
    : (activeLoader === "fabric"
        ? "Instalando Fabric"
        : (activeLoader === "neoforge" ? "Instalando NeoForge" : "Descargando Minecraft"));
  updateInstallDownloadProgress(loaderLabel, percent);
  const description = document.getElementById("install-selected-description");
  if (description) description.textContent = `${loaderLabel}... ${percent}%`;
});


// Login requerido (cuando el token expiró más de 24h o no se pudo refrescar)
ipcRenderer.on("minecraft-running-changed", (event, running) => {
  minecraftRunning = !!running;
  if (minecraftRunning) pendingLaunchAfterLogin = null;
  if (minecraftRunning) updateLaunchProgress("Minecraft está abriendo...");
  if (!minecraftRunning && document.body.classList.contains("launching")) {
    if (launchProgressComplete) {
      finishLaunchExperience();
    } else {
      const label = document.getElementById("launch-stage-label");
      if (label) label.textContent = "Minecraft se cerró antes de terminar de abrir";
      setTimeout(() => {
        document.body.classList.remove("launching");
        document.getElementById("launch-experience")?.classList.remove("active");
      }, 2800);
    }
  }
  updateLaunchButtonState();
});

ipcRenderer.on("minecraft-launch-ready", () => {
  if (activeEvent) setEventInstallUi(false);
  updateLaunchProgress("Minecraft está abierto", true);
});

window.addEventListener("resize", () => {
  if (document.getElementById("launch-experience")?.classList.contains("active")) alignLaunchHeroToPlayButton();
});

ipcRenderer.on("require-login", () => {
  pendingLaunchAfterLogin = lastLaunchRequest;
  const statusBox = document.getElementById("status-box");
  if (statusBox) {
    const line = document.createElement("div");
    line.textContent = "Tu sesion premium expiro. Debes iniciar nuevamente con Microsoft. Al terminar se iniciara automaticamente.";
    statusBox.appendChild(line);
    statusBox.scrollTop = statusBox.scrollHeight;
  }

  // Abre la ventana de login de Microsoft
  ipcRenderer.send("open-login-window");
});


// Refrescar cuentas
ipcRenderer.on("accounts-updated", async () => {
  const selected = document.querySelector(".account-circle.selected");
  if (selected) {
    const item = selected.closest(".account-item");
    if (item && item.dataset.username) {
      selectedAccountUsername = item.dataset.username;
    }
  }
  await refreshAccountsUI();
  if (pendingLaunchAfterLogin) {
    const request = pendingLaunchAfterLogin;
    pendingLaunchAfterLogin = null;
    setTimeout(() => sendLaunchRequest(request), 300);
  }
});


// Refrescar versiones
ipcRenderer.on("version-installed", async (event, versionId) => {
  const versionSelect = document.getElementById("mc-version");
  const installedProfiles = await ipcRenderer.invoke("get-installed-version-profiles");
  setInstalledVersionOptions(installedProfiles, versionId);
  if (installedProfiles.length) {
    persistSelectedVersion();
  }
  versionSelect.value = versionId;
  versionSelect.dispatchEvent(new Event("change"));
  rebuildMiniVersionPicker();
  renderInstallVersionCatalog();
  installDownloadInProgress = false;
  document.getElementById("version-install-modal")?.classList.remove("downloading");
  updateInstallDownloadProgress("", 100);
  const installDescription = document.getElementById("install-selected-description");
  const installConfirm = document.getElementById("confirm-version-install");
  if (installDescription) installDescription.textContent = "Instalación terminada. Ya puedes cerrar esta ventana y jugar.";
  if (installConfirm) { installConfirm.disabled = true; installConfirm.textContent = "Instalada"; }

  const statusBox = document.getElementById("status-box");
  const line = document.createElement("div");
  line.textContent = `Versión ${versionId} instalada y lista para usar`;
  statusBox.appendChild(line);
  statusBox.scrollTop = statusBox.scrollHeight;
});

//  Eventos de actualización enviados desde main.js
function setUpdateDownloadUi({
  active = true,
  label = "",
  percent = null,
  transferred = 0,
  total = 0,
  bytesPerSecond = 0,
  stats = ""
} = {}) {
  const progressWrap = document.getElementById("update-progress-wrap");
  const progressFill = document.getElementById("update-progress");
  const labelNode = document.getElementById("update-download-label");
  const statsNode = document.getElementById("update-percent");

  progressWrap?.classList.toggle("active", !!active);
  if (labelNode && label) labelNode.textContent = label;
  if (!progressFill) return;

  if (percent === null) {
    progressFill.classList.add("indeterminate");
    progressFill.style.width = "32%";
    progressFill.removeAttribute("aria-valuenow");
    progressFill.setAttribute("aria-busy", "true");
  } else {
    const safePercent = Math.max(0, Math.min(100, Number(percent) || 0));
    progressFill.classList.remove("indeterminate");
    progressFill.style.width = `${safePercent}%`;
    progressFill.setAttribute("aria-valuenow", String(Math.round(safePercent)));
    progressFill.setAttribute("aria-busy", "false");
  }

  if (!stats && percent !== null) {
    stats = `${Math.round(Math.max(0, Math.min(100, Number(percent) || 0)))}%`;
    if (Number(total) > 0) {
      stats += ` · ${formatEventBytes(transferred)} / ${formatEventBytes(total)}`;
    }
    if (Number(bytesPerSecond) > 0) {
      stats += ` · ${formatEventBytes(bytesPerSecond)}/s`;
    }
  }
  if (statsNode) statsNode.textContent = stats;
}

function setUpdateStatusState(state = "") {
  const statusDot = document.getElementById("update-status-dot");
  if (!statusDot) return;
  statusDot.classList.remove("downloading", "ready", "error");
  if (state) statusDot.classList.add(state);
}

ipcRenderer.on("update-available", (e, info) => {
  window.pauseWelcomeForUpdate?.();
  const modal = document.getElementById("update-modal");
  const title = document.getElementById("update-title");
  const infoText = document.getElementById("update-info");
  const versionLabel = document.getElementById("update-version-label");
  const startBtn = document.getElementById("start-update");
  const dismissBtn = document.getElementById("dismiss-update");
  const restartBtn = document.getElementById("restart-update");

  title.textContent = "Actualización disponible";
  infoText.textContent = "Hay una nueva versión lista para descargar.";
  versionLabel.textContent = info?.version ? `Versión disponible: ${info.version}` : "";
  versionLabel.hidden = !info?.version;
  setUpdateStatusState();
  setUpdateDownloadUi({ active: false, label: "Preparando descarga...", percent: 0 });
  startBtn.style.display = "inline-block";
  dismissBtn.style.display = "inline-block";
  dismissBtn.textContent = "Más tarde";
  restartBtn.style.display = "none";
  restartBtn.disabled = true;

  startBtn.onclick = () => {
    ipcRenderer.send("confirm-update");
    title.textContent = "Descargando actualización";
    infoText.textContent = "Preparando los archivos de la nueva versión...";
    setUpdateStatusState("downloading");
    setUpdateDownloadUi({ active: true, label: "Preparando descarga...", percent: null });
    startBtn.style.display = "none";
    dismissBtn.style.display = "none";
  };
  dismissBtn.onclick = () => {
    modal.style.display = "none";
    document.body.classList.remove("modal-open");
    window.resumeWelcomeAfterUpdate?.();
  };

  modal.style.display = "flex";
  document.body.classList.add("modal-open");
});

ipcRenderer.on("launcher-update-check-complete", () => {
  window.completeWelcomeUpdateCheck?.();
});

ipcRenderer.send("renderer-ready-for-updates");

ipcRenderer.on("download-progress", (e, p) => {
  setUpdateStatusState("downloading");
  setUpdateDownloadUi({
    active: true,
    label: "Descargando actualización...",
    percent: p?.percent,
    transferred: p?.transferred,
    total: p?.total,
    bytesPerSecond: p?.bytesPerSecond
  });

  const infoText = document.getElementById("update-info");
  if (infoText) {
    infoText.textContent = "No cierres el launcher mientras se completa la descarga.";
  }
});
ipcRenderer.on("update-downloaded", () => {
  const title = document.getElementById("update-title");
  const infoText = document.getElementById("update-info");
  if (title) title.textContent = "Actualización lista";
  if (infoText) infoText.textContent = "Reinicia el launcher para aplicar los cambios.";
  setUpdateStatusState("ready");
  setUpdateDownloadUi({
    active: true,
    label: "Descarga completada",
    percent: 100,
    stats: "100% · Lista para instalar"
  });

  const restartBtn = document.getElementById("restart-update");
  restartBtn.style.display = "inline-block";
  restartBtn.style.cursor = "pointer";
  restartBtn.style.opacity = "1";
  restartBtn.disabled = false;
  restartBtn.onclick = () => {
    ipcRenderer.send("restart-app");
  };
});

ipcRenderer.on("update-error", (e, message) => {
  window.pauseWelcomeForUpdate?.("No se pudo comprobar la actualización");
  const modal = document.getElementById("update-modal");
  const title = document.getElementById("update-title");
  const infoText = document.getElementById("update-info");
  const startBtn = document.getElementById("start-update");
  const dismissBtn = document.getElementById("dismiss-update");
  const restartBtn = document.getElementById("restart-update");

  if (title) title.textContent = "No se pudo actualizar";
  if (infoText) infoText.textContent = message || "Ocurrió un error al descargar la actualización.";
  setUpdateStatusState("error");
  setUpdateDownloadUi({ active: false });
  if (startBtn) startBtn.style.display = "none";
  if (restartBtn) restartBtn.style.display = "none";
  if (dismissBtn) {
    dismissBtn.style.display = "inline-block";
    dismissBtn.textContent = "Cerrar";
    dismissBtn.onclick = () => {
      modal.style.display = "none";
      document.body.classList.remove("modal-open");
      window.resumeWelcomeAfterUpdate?.();
    };
  }
  if (modal) {
    modal.style.display = "flex";
    document.body.classList.add("modal-open");
  }
});

const closeLauncherModal = document.getElementById("close-launcher-modal");
const closeLauncherBackgroundBtn = document.getElementById("close-launcher-background");
const closeLauncherNowBtn = document.getElementById("close-launcher-now");

function showCloseLauncherModal() {
  if (!closeLauncherModal) {
    ipcRenderer.send("close-launcher-cancel");
    return;
  }
  closeLauncherModal.style.display = "flex";
  document.body.classList.add("modal-open");
  requestAnimationFrame(() => closeLauncherModal.classList.add("show"));
  closeLauncherBackgroundBtn?.focus();
}

function hideCloseLauncherModal(notifyMain = true) {
  if (!closeLauncherModal) return;
  closeLauncherModal.classList.remove("show");
  setTimeout(() => {
    closeLauncherModal.style.display = "none";
    document.body.classList.remove("modal-open");
  }, 240);
  if (notifyMain) ipcRenderer.send("close-launcher-cancel");
}

ipcRenderer.on("show-close-launcher-modal", () => {
  showCloseLauncherModal();
});

closeLauncherBackgroundBtn?.addEventListener("click", () => {
  hideCloseLauncherModal(false);
  ipcRenderer.send("close-launcher-background");
});

closeLauncherNowBtn?.addEventListener("click", () => {
  hideCloseLauncherModal(false);
  ipcRenderer.send("close-launcher-now");
});

closeLauncherModal?.addEventListener("click", event => {
  if (event.target === closeLauncherModal) hideCloseLauncherModal();
});

window.addEventListener("keydown", event => {
  if (event.key === "Escape" && closeLauncherModal?.style.display === "flex") {
    hideCloseLauncherModal();
  }
});

let eventoActivoId = null;
let eventsRefreshTimer = null;

function isEventFinalized(evento) {
  return String(evento?.estado || "").trim().toLocaleLowerCase("es") === "finalizado";
}

function startEventsRefresh() {
  if (eventsRefreshTimer) return;
  eventsRefreshTimer = setInterval(cargarEventos, 60000);
}

function stopEventsRefresh() {
  if (!eventsRefreshTimer) return;
  clearInterval(eventsRefreshTimer);
  eventsRefreshTimer = null;
}

function closeEventPasswordModal() {
  const modal = document.getElementById("event-password-modal");
  const input = document.getElementById("event-password-input");
  const error = document.getElementById("event-password-error");
  if (modal) modal.style.display = "none";
  if (input) input.value = "";
  if (error) error.style.display = "none";
  pendingProtectedEvent = null;
  document.body.classList.remove("modal-open");
}

function showEventPasswordModal(evento) {
  pendingProtectedEvent = evento;
  const modal = document.getElementById("event-password-modal");
  const input = document.getElementById("event-password-input");
  const name = document.getElementById("event-password-name");
  const error = document.getElementById("event-password-error");
  if (name) name.textContent = evento.nombre || evento.id;
  if (input) input.value = "";
  if (error) error.style.display = "none";
  if (modal) modal.style.display = "flex";
  document.body.classList.add("modal-open");
  setTimeout(() => input?.focus(), 30);
}

async function requestOpenEvent(evento) {
  if (isEventFinalized(evento)) return;
  const access = await ipcRenderer.invoke("get-event-access", { eventName: evento.id });
  if (!access?.ok) {
    alert(access?.message || "No se pudo comprobar el acceso al evento");
    return;
  }
  if (access.unlocked) {
    iniciarEvento(evento.id);
    return;
  }
  showEventPasswordModal(evento);
}

async function submitEventPassword() {
  if (!pendingProtectedEvent) return;
  const input = document.getElementById("event-password-input");
  const error = document.getElementById("event-password-error");
  const submit = document.getElementById("event-password-submit");
  if (submit) submit.disabled = true;
  const result = await ipcRenderer.invoke("unlock-event", {
    eventName: pendingProtectedEvent.id,
    password: input?.value || ""
  });
  if (submit) submit.disabled = false;
  if (!result?.ok || !result?.unlocked) {
    if (error) {
      error.textContent = result?.message || "Contrasena incorrecta.";
      error.style.display = "block";
    }
    if (input) {
      input.value = "";
      input.focus();
    }
    return;
  }
  const evento = pendingProtectedEvent;
  closeEventPasswordModal();
  iniciarEvento(evento.id);
}

document.getElementById("event-password-submit")?.addEventListener("click", submitEventPassword);
document.getElementById("event-password-cancel")?.addEventListener("click", closeEventPasswordModal);
document.getElementById("event-password-input")?.addEventListener("keydown", event => {
  if (event.key === "Enter") submitEventPassword();
});
document.getElementById("event-password-modal")?.addEventListener("click", event => {
  if (event.target === event.currentTarget) closeEventPasswordModal();
});
window.addEventListener("keydown", event => {
  if (event.key === "Escape" && document.getElementById("event-password-modal")?.style.display === "flex") {
    closeEventPasswordModal();
  }
});

// Abrir sección de eventos
document.getElementById("open-events").addEventListener("click", () => {
  const mainContainer = document.getElementById("main-container");
  const menuVideo = document.getElementById("menu-video");
  const eventsContainer = document.getElementById("events-container");

  // Ocultar menú y video
  mainContainer.style.display = "none";
  unloadLauncherVideo("menu");
  menuVideo.style.display = "none";

  // Mostrar contenedor de eventos
  eventsContainer.style.display = "flex";
  setTimeout(() => eventsContainer.classList.add("show"), 10);

  // Cargar eventos desde JSON
  cargarEventos();
  startEventsRefresh();
});

// 🔥 URL fija del eventos.json en Dropbox
async function cargarEventos() {
  const eventsList = document.getElementById("events-list");
  const noEvents = document.getElementById("no-events");

  try {
    const eventos = await ipcRenderer.invoke("get-eventos");

    eventsList.innerHTML = "";

    const visibleEvents = Array.isArray(eventos)
      ? eventos.filter(ev => ev && ev.visible !== false && ev.id && ev.nombre)
      : [];

    if (visibleEvents.length === 0) {
      noEvents.style.display = "block";
    } else {
      noEvents.style.display = "none";
      visibleEvents.forEach(ev => {
        const card = document.createElement("div");
        card.className = "event-card";
        const image = document.createElement("img");
        image.src = String(ev.imagen || "");
        image.alt = String(ev.nombre || "Evento");
        const info = document.createElement("div");
        info.className = "event-info";
        const title = document.createElement("h3");
        title.textContent = String(ev.nombre);
        const description = document.createElement("p");
        description.textContent = String(ev.descripcion || "");
        const button = document.createElement("button");
        button.type = "button";
        const finalized = isEventFinalized(ev);
        if (finalized) {
          button.disabled = true;
          if (ev.localUninstallStatus === "removed") {
            button.textContent = "Evento desinstalado";
          } else if (ev.localUninstallStatus === "deferred") {
            button.textContent = "Se desinstalara al cerrar Minecraft";
          } else if (ev.localUninstallStatus === "error") {
            button.textContent = "No se pudo desinstalar";
          } else {
            button.textContent = "Evento finalizado";
          }
        } else {
          button.textContent = "Abrir evento";
          button.addEventListener("click", () => requestOpenEvent(ev));
        }
        info.append(title, description, button);
        card.append(image, info);
        eventsList.appendChild(card);
      });
    }
  } catch (error) {
    console.error("Error cargando eventos:", error);
    noEvents.style.display = "block";
  }
}

// 🔄 Refrescar automáticamente cada 60 segundos
async function iniciarEventoLegacy(eventoId) {
  const playBtn = document.getElementById("play-btn");
  const eventsContainer = document.getElementById("events-container");
  const modsContainer = document.getElementById("mods-container");
  const modsEventTitle = document.getElementById("mods-event-title");
  const installModsBtn = document.getElementById("install-mods");
  const installForgeBtn = document.getElementById("install-forge");
  const statusBox = document.getElementById("status-box");

  // Ocultar eventos y mostrar mods
  eventsContainer.style.display = "none";
  modsContainer.style.display = "flex";
  stopEventsRefresh();

  try {
    const eventos = await ipcRenderer.invoke("get-eventos");
    const evento = eventos.find(e => e.id === eventoId);

    // Guardar evento activo
    eventoActivoId = evento.id;

    // Mostrar nombre del evento
    modsEventTitle.textContent = evento.nombre;

    // Botón para instalar mods
    installModsBtn.onclick = async () => {
      showLaunchExperience(evento.nombre || evento.id, "Descargando contenido del evento...");
      ipcRenderer.send("install-mods", { 
        eventName: evento.id, 
        modsZipUrl: evento.modsZip, 
        configZipUrl: evento.configZip
      });
    };

    // Botón para instalar Forge (si existe)
    if (installForgeBtn) {
      installForgeBtn.onclick = async () => {
        showLaunchExperience(evento.nombre || evento.id, "Instalando Forge para el evento...");
        ipcRenderer.send("install-forge", { 
          eventName: evento.id, 
          forgeZipUrl: evento.forgeZip
        });
      };
    }

    // Botón para jugar evento
    updatePlayButtonState();
    playBtn.onclick = async () => {
      if (minecraftRunning) return;
      const selectedAccount = getSelectedAccount();
      if (!selectedAccount) {
        updatePlayButtonState();
        return;
      }
      console.log("Click en Jugar Evento, enviando IPC:", selectedAccount, eventoActivoId);
      showLaunchExperience(evento.nombre || eventoActivoId, "Preparando contenido del evento...");
      sendLaunchRequest({
        kind: "event",
        account: selectedAccount,
        eventName: eventoActivoId
      });
    };

  } catch (error) {
    console.error("Error cargando datos del evento:", error);
    modsEventTitle.textContent = "Error al cargar evento";
  }

  // Función auxiliar para obtener la cuenta seleccionada
  function getSelectedAccount() {
    const selected = document.querySelector(".account-circle.selected");
    if (!selected) {
      alert("Selecciona una cuenta primero");
      return null;
    }
    const item = selected.closest(".account-item");
    return {
      username: item.dataset.username,
      type: item.dataset.premium === "true" ? "premium" : "offline"
    };
  }

  function logStatus(msg) {
    const p = document.createElement("p");
    p.textContent = msg;
    statusBox.appendChild(p);
    statusBox.scrollTop = statusBox.scrollHeight;
  }
}

// Listener global: habilita el botón cuando se instalan mods
function formatEventBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

function setEventArtwork(imageUrl) {
  const url = String(imageUrl || activeEvent?.imagen || "").trim();
  const icon = document.getElementById("event-profile-icon");
  const container = document.getElementById("mods-container");
  if (icon) icon.src = url;
  if (container && url) container.style.setProperty("--event-background-image", `url("${url.replace(/"/g, "%22")}")`);
}

function applyEventInstallState(state) {
  activeEventInstalled = !!state?.installed;
  activeEventUpdateAvailable = !!state?.updateAvailable;
  const subtitle = document.getElementById("event-profile-subtitle");
  const lockMark = document.getElementById("event-lock-mark");
  if (lockMark) lockMark.hidden = activeEventInstalled;
  if (subtitle) {
    subtitle.textContent = activeEventUpdateAvailable
      ? `Hay una actualizacion para ${activeEvent?.nombre || activeEvent?.id}`
      : (activeEventInstalled
          ? `${activeEvent?.nombre || activeEvent?.id} listo para jugar`
          : `Instala ${activeEvent?.nombre || "el evento"} para continuar`);
  }
  if (state?.imageUrl) setEventArtwork(state.imageUrl);
  updatePlayButtonState();
}

function setEventInstallUi(active, label = "", percent = null, stats = "") {
  const panel = document.getElementById("event-download-panel");
  const fill = document.getElementById("event-download-fill");
  const labelNode = document.getElementById("event-download-label");
  const statsNode = document.getElementById("event-download-stats");
  panel?.classList.toggle("active", !!active);
  if (labelNode && label) labelNode.textContent = label;
  if (statsNode) statsNode.textContent = stats;
  if (!fill) return;
  if (percent === null) {
    fill.classList.add("indeterminate");
    fill.style.width = "32%";
  } else {
    fill.classList.remove("indeterminate");
    fill.style.width = `${Math.max(0, Math.min(100, Number(percent) || 0))}%`;
  }
}

async function refreshActiveEventState() {
  if (!activeEvent) return null;
  const state = await ipcRenderer.invoke("get-event-install-state", {
    eventName: activeEvent.id,
    minecraftVersion: activeEvent.minecraftVersion,
    forgeVersion: activeEvent.forgeVersion,
    packageUrl: activeEvent.packageUrl
  });
  applyEventInstallState(state);
  return state;
}

async function runActiveEventAction() {
  if (!activeEvent || eventInstallInProgress || minecraftRunning) return;
  const actionBtn = document.getElementById("event-action-btn");
  if (isEventFinalized(activeEvent)) {
    updatePlayButtonState();
    return;
  }

  if (!activeEventInstalled || activeEventUpdateAvailable) {
    const statusBox = document.getElementById("status-box-mods");
    if (statusBox) statusBox.innerHTML = "";
    const isUpdate = activeEventUpdateAvailable;
    eventInstallInProgress = true;
    actionBtn?.classList.add("installing");
    if (actionBtn) actionBtn.textContent = isUpdate ? "Actualizando..." : "Instalando...";
    updatePlayButtonState();
    setEventInstallUi(
      true,
      isUpdate ? "Preparando actualizacion del evento..." : "Preparando Minecraft y Forge...",
      null,
      ""
    );
    const result = await ipcRenderer.invoke("install-event", { eventName: activeEvent.id });
    eventInstallInProgress = false;
    actionBtn?.classList.remove("installing");
    if (result?.ok) {
      applyEventInstallState(result);
      setEventInstallUi(true, "Evento listo para jugar", 100, "100%");
      setTimeout(() => setEventInstallUi(false), 1800);
    } else {
      await refreshActiveEventState();
      setEventInstallUi(true, result?.message || "No se pudo instalar el evento", 0, "Error");
    }
    return;
  }

  const selectedAccount = getSelectedLaunchAccount();
  if (!selectedAccount) {
    alert("Selecciona una cuenta primero");
    updatePlayButtonState();
    return;
  }
  if (actionBtn) actionBtn.textContent = "Iniciando...";
  setEventInstallUi(true, `Iniciando ${activeEvent.nombre || activeEvent.id}...`, null, "");
  sendLaunchRequest({
    kind: "event",
    account: selectedAccount,
    eventName: activeEvent.id,
    minecraftVersion: activeEvent.minecraftVersion,
    forgeVersion: activeEvent.forgeVersion
  });
}

async function iniciarEvento(eventoId) {
  const eventsContainer = document.getElementById("events-container");
  const modsContainer = document.getElementById("mods-container");
  eventsContainer.style.display = "none";
  modsContainer.style.display = "flex";
  stopEventsRefresh();

  try {
    const eventos = await ipcRenderer.invoke("get-eventos");
    const evento = Array.isArray(eventos) ? eventos.find(e => e.id === eventoId && e.visible !== false) : null;
    if (!evento) throw new Error("El evento no esta disponible");
    if (isEventFinalized(evento)) throw new Error("El evento ha finalizado");
    activeEvent = evento;
    activeEventInstalled = false;
    activeEventUpdateAvailable = false;
    eventInstallInProgress = false;

    document.getElementById("mods-event-title").textContent = evento.nombre;
    document.getElementById("event-profile-name").textContent = evento.nombre;
    document.getElementById("event-profile-description").textContent = evento.descripcion || "Contenido exclusivo del evento.";
    document.getElementById("event-profile-label").textContent = evento.etiqueta || "Evento de Su-Ha";
    document.getElementById("event-profile-status").textContent = evento.estado || "Disponible";
    document.getElementById("event-profile-forge").textContent = `Forge ${evento.forgeVersion}`;
    setEventInstallUi(false);
    document.getElementById("event-action-btn").onclick = runActiveEventAction;
    const installState = await refreshActiveEventState();
    if (!installState?.imageUrl) setEventArtwork(evento.imagen);
  } catch (error) {
    console.error("Error cargando datos del evento:", error);
    document.getElementById("mods-event-title").textContent = "Error al cargar evento";
    const actionBtn = document.getElementById("event-action-btn");
    if (actionBtn) actionBtn.disabled = true;
  }
}

ipcRenderer.on("event-install-progress", (event, progress) => {
  if (!activeEvent || progress?.eventName !== activeEvent.id) return;
  const isDownload = ["package", "forge-download"].includes(progress.phase);
  let stats = "";
  if (isDownload && progress.total > 0) {
    stats = `${Math.round(Number(progress.percent) || 0)}% · ${formatEventBytes(progress.transferred)} / ${formatEventBytes(progress.total)}`;
    if (progress.bytesPerSecond > 0) stats += ` · ${formatEventBytes(progress.bytesPerSecond)}/s`;
  }
  setEventInstallUi(true, progress.message || "Preparando instalacion...", isDownload ? progress.percent : null, stats);
});

ipcRenderer.on("mods-installed", () => {
  console.log("Mods instalados, habilitando botón Jugar Evento");
  updatePlayButtonState();
});




// Botón para regresar de eventos al menú principal
document.getElementById("back-to-main").addEventListener("click", () => {
  const eventsContainer = document.getElementById("events-container");
  const eventsList = document.getElementById("events-list");

  eventsContainer.classList.remove("show");
  stopEventsRefresh();
  setTimeout(() => {
    eventsContainer.style.display = "none";
    eventsList.innerHTML = "";

    document.getElementById("main-container").style.display = "flex";
    const menuVideo = document.getElementById("menu-video");
    menuVideo.style.display = "block";
    playLauncherVideo("menu", { restart: true });
  }, 400);
});

document.getElementById("account-modal-mods").style.display = "none";

document.getElementById("back-to-events").addEventListener("click", () => {
  const modsContainer = document.getElementById("mods-container");
  const eventsContainer = document.getElementById("events-container");

  activeEvent = null;
  activeEventInstalled = false;
  activeEventUpdateAvailable = false;
  eventInstallInProgress = false;
  setEventInstallUi(false);
  const statusBox = document.getElementById("status-box-mods");
  if (statusBox) statusBox.innerHTML = "";
  modsContainer.style.display = "none";
  eventsContainer.style.display = "flex";
  cargarEventos();
  startEventsRefresh();
});
    // Verificar mods después de instalación
ipcRenderer.on("mods-installed", () => {
  updatePlayButtonState();
});
// Exponer funciones al HTML
window.installVersion = installVersion;
window.launchMinecraft = launchMinecraft;
