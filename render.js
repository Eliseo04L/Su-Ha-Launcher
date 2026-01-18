const { ipcRenderer, shell } = require("electron");

console.log("render.js cargado en renderer");

let selectedOfflineUser = null;

window.addEventListener("DOMContentLoaded", async () => {
  const versionSelect = document.getElementById("mc-version");
  const installSelect = document.getElementById("install-version");

  // Cargar configuración automática
  const cfg = await ipcRenderer.invoke("get-config");
  if (document.getElementById("mc-folder")) {
    document.getElementById("mc-folder").value = cfg.mcFolder;
  }
  if (document.getElementById("ram-slider")) {
    document.getElementById("ram-slider").value = cfg.ram;
    document.getElementById("ram-value").textContent = cfg.ram;
  }

  // Guardar configuración
  const saveBtn = document.getElementById("save-config");
  if (saveBtn) {
    saveBtn.addEventListener("click", () => {
      const ram = document.getElementById("ram-slider").value;
      const mcFolder = document.getElementById("mc-folder").value;
      ipcRenderer.send("save-config", { ram, mcFolder });
    });
  }
// 🔹 Listener de noticias
const newsBtn = document.getElementById("open-news");
if (newsBtn) {
  newsBtn.addEventListener("click", () => {
    shell.openExternal("https://sites.google.com/view/su-ha-client/actualizaciones");
  });
}


  // Cargar versiones instaladas
  const versions = await ipcRenderer.invoke("get-versions");
  versionSelect.innerHTML = "";
  if (versions.length === 0) {
    versionSelect.innerHTML = "<option>No hay versiones instaladas</option>";
  } else {
    versions.forEach(v => {
      const opt = document.createElement("option");
      opt.value = v;
      opt.textContent = v;
      versionSelect.appendChild(opt);
    });
    versionSelect.value = versions[0];
  }

  // Cargar versiones instalables
  const installVersions = await ipcRenderer.invoke("get-installable-versions");
  installVersions.forEach(v => {
    const opt = document.createElement("option");
    opt.value = v;
    opt.textContent = v;
    installSelect.appendChild(opt);
  });

  // Cargar cuentas guardadas
  const accounts = await ipcRenderer.invoke("get-accounts");
  accounts.forEach(acc => addAccountToUI(acc));

  // Botón "+"
  document.querySelector(".add-account").addEventListener("click", () => {
    document.getElementById("account-modal").style.display = "flex";
  });

  // Guardar cuenta (premium u offline)
  document.getElementById("save-account").addEventListener("click", async () => {
    const username = document.getElementById("account-username").value.trim();
    const type = document.getElementById("account-type").value;
    const statusBox = document.getElementById("status-box");

    if (!username && type === "offline") return;

    if (type === "premium") {
      // Dispara el flujo antiguo que abre la ventana de login
      ipcRenderer.send("open-login-window");

      const line = document.createElement("div");
      line.textContent = `Abriendo ventana de login Microsoft...`;
      statusBox.appendChild(line);
      statusBox.scrollTop = statusBox.scrollHeight;
    }

    if (type === "offline") {
      const newAccount = { username, type: "offline" };
      ipcRenderer.send("add-account", newAccount);1
      addAccountToUI(newAccount);

      const line = document.createElement("div");
      line.textContent = ` Cuenta offline ${username} añadida`;
      statusBox.appendChild(line);
      statusBox.scrollTop = statusBox.scrollHeight;
    }

    document.getElementById("account-modal").style.display = "none";
    document.getElementById("account-username").value = "";
  });

  // Cancelar modal
  document.getElementById("cancel-account").addEventListener("click", () => {
    document.getElementById("account-modal").style.display = "none";
    document.getElementById("account-username").value = "";
  });

  // Abrir modal de skin y mostrar preview
  const skinBtn = document.getElementById("open-skin");
  const skinModal = document.getElementById("skin-modal");
  const saveSkinBtn = document.getElementById("save-skin");
  const closeSkinBtn = document.getElementById("close-skin");

  skinBtn.addEventListener("click", () => {
    if (!selectedOfflineUser) return; // Solo funciona si hay cuenta offline seleccionada
    skinModal.style.display = "flex";

    // Inicializar visor 3D
    const skinViewer = new skinview3d.SkinViewer({
      canvas: document.getElementById("viewer3d"),
      width: 300,
      height: 300
    });
    skinViewer.controls.enableZoom = true;
    skinViewer.controls.enableRotate = true;
    skinViewer.animation = new skinview3d.WalkingAnimation();
    skinViewer.animation.speed = 1;

    // Cargar skin al subir archivo
    document.getElementById("skinUpload").addEventListener("change", e => {
      const f = e.target.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = ev => skinViewer.loadSkin(ev.target.result);
      r.readAsDataURL(f);
    }, { once: true });
  });

  // Guardar skin
  saveSkinBtn.addEventListener("click", () => {
    const file = document.getElementById("skinUpload").files[0];
    if (!file || !selectedOfflineUser) return;
    ipcRenderer.send("save-skin", { username: selectedOfflineUser, skinPath: file.path });
    skinModal.style.display = "none";
  });

  // Cerrar modal
  closeSkinBtn.addEventListener("click", () => {
    skinModal.style.display = "none";
  });
});

// 🔹 Añadir cuenta a la UI
function addAccountToUI(acc) {
  const list = document.querySelector(".account-list");
  const newItem = document.createElement("div");
  newItem.classList.add("account-item");
  newItem.dataset.username = acc.username;
  newItem.dataset.premium = (acc.type === "premium");
  newItem.innerHTML = `<div class="account-circle"></div><div class="account-name">${acc.username} (${acc.type})</div>`;
  list.insertBefore(newItem, document.querySelector(".add-account"));

  newItem.addEventListener("click", () => {
    document.querySelectorAll(".account-circle").forEach(c => c.classList.remove("selected"));
    newItem.querySelector(".account-circle").classList.add("selected");

    // Habilitar botón de skin solo si es offline
    const skinBtn = document.getElementById("open-skin");
    const isOffline = acc.type === "offline";
    selectedOfflineUser = isOffline ? acc.username : null;
    skinBtn.style.opacity = isOffline ? "1" : "0.3";
    skinBtn.style.pointerEvents = isOffline ? "auto" : "none";
  });
}

// 🎮 Botón para iniciar Minecraft
function launchMinecraft() {
  const selected = document.querySelector(".account-circle.selected");
  if (!selected) {
    alert("Selecciona una cuenta primero");
    return;
  }
  const item = selected.closest(".account-item");
  const username = item.dataset.username;
  const premium = item.dataset.premium === "true";
  const version = document.getElementById("mc-version").value;

  ipcRenderer.send("launch-account", { username, type: premium ? "premium" : "offline", version });
}

// Botón para instalar versión
function installVersion() {
  const versionId = document.getElementById("install-version").value;
  ipcRenderer.send("install-version", versionId);
}

// Mostrar mensajes de estado enviados desde main.js
ipcRenderer.on("game-status", (event, message) => {
  const statusBox = document.getElementById("status-box");
  const line = document.createElement("div");
  line.textContent = message;
  statusBox.appendChild(line);
  statusBox.scrollTop = statusBox.scrollHeight;
});

// Si el main pide login nuevo (token caducado)
ipcRenderer.on("require-login", () => {
  ipcRenderer.send("open-login-window");

  const statusBox = document.getElementById("status-box");
  const line = document.createElement("div");
  line.textContent = ` Token caducado, abre login Microsoft`;
  statusBox.appendChild(line);
  statusBox.scrollTop = statusBox.scrollHeight;
});

// Refrescar lista de cuentas cuando main.js avisa
ipcRenderer.on("accounts-updated", async () => {
  const list = document.querySelector(".account-list");
  list.querySelectorAll(".account-item").forEach(item => item.remove());
  const accounts = await ipcRenderer.invoke("get-accounts");
  accounts.forEach(acc => addAccountToUI(acc));
});

// Refrescar lista de versiones instaladas cuando main.js avisa
ipcRenderer.on("version-installed", async (event, versionId) => {
  const versionSelect = document.getElementById("mc-version");
  const versions = await ipcRenderer.invoke("get-versions");

  versionSelect.innerHTML = "";
  if (versions.length === 0) {
    versionSelect.innerHTML = "<option>No hay versiones instaladas</option>";
  } else {
        versions.forEach(v => {
      const opt = document.createElement("option");
      opt.value = v;
      opt.textContent = v;
      versionSelect.appendChild(opt);
    });
    versionSelect.value = versionId; // seleccionar la recién instalada
  }

  const statusBox = document.getElementById("status-box");
  const line = document.createElement("div");
  line.textContent = `Versión ${versionId} instalada y lista para usar`;
  statusBox.appendChild(line);
  statusBox.scrollTop = statusBox.scrollHeight;
});
// 🔄 Eventos de actualización enviados desde main.js
ipcRenderer.on("update-available", (e, info) => {
  const statusBox = document.getElementById("status-box");
  const line = document.createElement("div");
  line.textContent = ` Nueva versión disponible: ${info.version}`;
  statusBox.appendChild(line);
  statusBox.scrollTop = statusBox.scrollHeight;

  // Mostrar modal de actualización
  const modal = document.getElementById("update-modal");
  const infoText = document.getElementById("update-info");
  if (modal && infoText) {
    infoText.textContent = `Descargando versión ${info.version}...`;
    modal.style.display = "flex";
  }
});

ipcRenderer.on("download-progress", (e, p) => {
  const progressBar = document.getElementById("update-progress");
  if (progressBar) {
    progressBar.value = p.percent.toFixed(2);
  }

  const statusBox = document.getElementById("status-box");
  const line = document.createElement("div");
  line.textContent = `⬇️ Descargando actualización: ${p.percent.toFixed(2)}%`;
  statusBox.appendChild(line);
  statusBox.scrollTop = statusBox.scrollHeight;
});

ipcRenderer.on("update-downloaded", () => {
  const statusBox = document.getElementById("status-box");
  const line = document.createElement("div");
  line.textContent = " Actualización descargada. Reiniciando...";
  statusBox.appendChild(line);
  statusBox.scrollTop = statusBox.scrollHeight;

  // Cerrar modal automáticamente
  const modal = document.getElementById("update-modal");
  if (modal) {
    modal.style.display = "none";
  }
});

// Botón de cerrar modal manualmente
const closeUpdateBtn = document.getElementById("close-update");
if (closeUpdateBtn) {
  closeUpdateBtn.addEventListener("click", () => {
    const modal = document.getElementById("update-modal");
    if (modal) modal.style.display = "none";
  });
}

// Exponemos funciones al HTML
window.installVersion = installVersion;
window.launchMinecraft = launchMinecraft;
