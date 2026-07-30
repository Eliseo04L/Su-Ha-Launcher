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

  // Listener de noticias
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

// Delegación de eventos para cualquier botón "+"
document.addEventListener("click", e => {
  const addBtn = e.target.closest(".add-account");
  if (addBtn) {
    // Si el botón está dentro del main-container → abre modal normal
    if (addBtn.closest("#main-container")) {
      document.getElementById("account-modal").style.display = "flex";
    }
    // Si el botón está dentro del mods-container → abre modal mods
    else if (addBtn.closest("#mods-container")) {
      document.getElementById("account-modal-mods").style.display = "flex";
    }
  }
});




  // Guardar cuenta (premium u offline)
  document.getElementById("save-account").addEventListener("click", async () => {
    const username = document.getElementById("account-username").value.trim();
    const type = document.getElementById("account-type").value;
    const statusBox = document.getElementById("status-box");

    if (!username && type === "offline") return;

    if (type === "premium") {
      ipcRenderer.send("open-login-window");
      const line = document.createElement("div");
      line.textContent = `Abriendo ventana de login Microsoft...`;
      statusBox.appendChild(line);
      statusBox.scrollTop = statusBox.scrollHeight;
    }

    if (type === "offline") {
      const newAccount = { username, type: "offline" };
      ipcRenderer.send("add-account", newAccount);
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
    if (!selectedOfflineUser) return;
    skinModal.style.display = "flex";

    const skinViewer = new skinview3d.SkinViewer({
      canvas: document.getElementById("viewer3d"),
      width: 300,
      height: 300
    });
    skinViewer.controls.enableZoom = true;
    skinViewer.controls.enableRotate = true;
    skinViewer.animation = new skinview3d.WalkingAnimation();
    skinViewer.animation.speed = 1;

    document.getElementById("skinUpload").addEventListener("change", e => {
      const f = e.target.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = ev => skinViewer.loadSkin(ev.target.result);
      r.readAsDataURL(f);
    }, { once: true });
  });

  saveSkinBtn.addEventListener("click", () => {
    const file = document.getElementById("skinUpload").files[0];
    if (!file || !selectedOfflineUser) return;
    ipcRenderer.send("save-skin", { username: selectedOfflineUser, skinPath: file.path });
    skinModal.style.display = "none";
  });

  closeSkinBtn.addEventListener("click", () => {
    skinModal.style.display = "none";
  });
});

// Añadir cuenta a la UI
function addAccountToUI(acc) {
  document.querySelectorAll(".account-list").forEach(list => {
    const newItem = document.createElement("div");
    newItem.classList.add("account-item");
    newItem.dataset.username = acc.username;
    newItem.dataset.premium = (acc.type === "premium");
    newItem.innerHTML = `
      <div class="account-circle"></div>
      <div class="account-name">${acc.username} (${acc.type})</div>
    `;
    list.insertBefore(newItem, list.querySelector(".add-account"));

    newItem.addEventListener("click", () => {
      document.querySelectorAll(".account-circle").forEach(c => c.classList.remove("selected"));
      newItem.querySelector(".account-circle").classList.add("selected");

      const skinBtn = document.getElementById("open-skin");
      const isOffline = acc.type === "offline";
      selectedOfflineUser = isOffline ? acc.username : null;
      skinBtn.style.opacity = isOffline ? "1" : "0.3";
      skinBtn.style.pointerEvents = isOffline ? "auto" : "none";
    });
  });
}


// Botón para iniciar Minecraft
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

// Mostrar mensajes de estado
ipcRenderer.on("game-status", (event, message) => {
  const statusBox = document.getElementById("status-box");
  const line = document.createElement("div");
  line.textContent = message;
  statusBox.appendChild(line);
  statusBox.scrollTop = statusBox.scrollHeight;
});

// Login requerido (cuando el token expiró más de 24h o no se pudo refrescar)
ipcRenderer.on("require-login", () => {
  const statusBox = document.getElementById("status-box");
  const line = document.createElement("div");
  line.textContent = "Tu sesión premium expiró. Debes iniciar nuevamente con Microsoft.";
  statusBox.appendChild(line);
  statusBox.scrollTop = statusBox.scrollHeight;

  // Abre la ventana de login de Microsoft
  ipcRenderer.send("open-login-window");
});


// Refrescar cuentas
ipcRenderer.on("accounts-updated", async () => {
  document.querySelectorAll(".account-list").forEach(list => {
    list.querySelectorAll(".account-item").forEach(item => item.remove());
  });
const accounts = await ipcRenderer.invoke("get-accounts");
accounts.forEach(acc => addAccountToUI(acc));

});


// Refrescar versiones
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

//  Eventos de actualización enviados desde main.js
ipcRenderer.on("update-available", (e, info) => {
  const modal = document.getElementById("update-modal");
  const infoText = document.getElementById("update-info");
  const progressBar = document.getElementById("update-progress");

  // Mensaje inicial
  infoText.textContent = `Nueva versión ${info.version} disponible. ¿Deseas actualizar?`;
  progressBar.style.display = "none";

  // Crear botones Sí / No dinámicamente
  const confirmBtn = document.createElement("button");
  confirmBtn.textContent = "Sí, actualizar";
  confirmBtn.className = "config-btn green";
  confirmBtn.onclick = () => {
    ipcRenderer.send("confirm-update"); //  avisa al main.js
    infoText.textContent = "Actualización en progreso...";
    progressBar.style.display = "block";
    confirmBtn.remove();
    cancelBtn.remove();
  };

  const cancelBtn = document.createElement("button");
  cancelBtn.textContent = "No";
  cancelBtn.className = "config-btn gray";
  cancelBtn.onclick = () => {
    modal.style.display = "none";
    document.body.classList.remove("modal-open");
  };

  const content = modal.querySelector(".update-content");
  content.appendChild(confirmBtn);
  content.appendChild(cancelBtn);

  modal.style.display = "flex";
  document.body.classList.add("modal-open"); // bloquea interacción con el resto
});

ipcRenderer.on("download-progress", (e, p) => {
  const progressBar = document.getElementById("update-progress");
  if (progressBar) {
    progressBar.value = p.percent.toFixed(2);
  }

  const infoText = document.getElementById("update-info");
  if (infoText) {
    infoText.textContent = `Descargando actualización: ${p.percent.toFixed(2)}%`;
  }
});
ipcRenderer.on("update-downloaded", () => {
  const infoText = document.getElementById("update-info");
  infoText.textContent = "Actualización descargada. Reinicia el launcher para aplicar cambios.";

  const restartBtn = document.getElementById("restart-update");
  restartBtn.style.display = "inline-block"; //  ahora sí aparece
  restartBtn.style.cursor = "pointer";
  restartBtn.style.opacity = "1";
  restartBtn.disabled = false;
  restartBtn.onclick = () => {
    ipcRenderer.send("restart-app");
  };
});

// Abrir sección de eventos
document.getElementById("open-events").addEventListener("click", () => {
  const mainContainer = document.getElementById("main-container");
  const menuVideo = document.getElementById("menu-video");
  const eventsContainer = document.getElementById("events-container");

  // Ocultar menú y video
  mainContainer.style.display = "none";
  menuVideo.style.display = "none";

  // Mostrar contenedor de eventos
  eventsContainer.style.display = "flex";
  setTimeout(() => eventsContainer.classList.add("show"), 10);

  // Cargar eventos desde JSON
  cargarEventos();
});

// 🔥 URL fija del eventos.json en Dropbox
async function cargarEventos() {
  const eventsList = document.getElementById("events-list");
  const noEvents = document.getElementById("no-events");

  try {
    const eventos = await ipcRenderer.invoke("get-eventos"); // 🔥 pide al main.js

    eventsList.innerHTML = "";

    if (!eventos || eventos.length === 0) {
      noEvents.style.display = "block";
    } else {
      noEvents.style.display = "none";
      eventos.forEach(ev => {
        const card = document.createElement("div");
        card.className = "event-card";
        card.innerHTML = `
          <img src="${ev.imagen}" alt="${ev.nombre}">
          <div class="event-info">
            <h3>${ev.nombre}</h3>
            <p>${ev.descripcion}</p>
            <button onclick="iniciarEvento('${ev.id}')">Jugar</button>
          </div>
        `;
        eventsList.appendChild(card);
      });
    }
  } catch (error) {
    console.error("Error cargando eventos:", error);
    noEvents.style.display = "block";
  }
}


// 🔄 Refrescar automáticamente cada 60 segundos
setInterval(cargarEventos, 60000);


async function iniciarEvento(eventoId) {
  const eventsContainer = document.getElementById("events-container");
  const modsContainer = document.getElementById("mods-container");
  const modsEventTitle = document.getElementById("mods-event-title");
  const installModsBtn = document.getElementById("install-mods");
  const installForgeBtn = document.getElementById("install-forge");
  const statusBox = document.getElementById("status-box");

  // Ocultar eventos y mostrar mods
  eventsContainer.style.display = "none";
  modsContainer.style.display = "flex";

  // 🔄 Abrir modal de cuentas específico de mods
  modsContainer.querySelectorAll(".add-account").forEach(btn => {
    btn.addEventListener("click", () => {
      document.getElementById("account-modal-mods").style.display = "flex";
    });
  });
// Guardar cuenta en mods
document.getElementById("save-account-mods").addEventListener("click", async () => {
  const username = document.getElementById("account-username-mods").value.trim();
  const type = document.getElementById("account-type-mods").value;

  if (!username && type === "offline") return;

  if (type === "premium") {
    ipcRenderer.send("open-login-window");
  }

  if (type === "offline") {
    const newAccount = { username, type: "offline" };
    ipcRenderer.send("add-account", newAccount);
    addAccountToUI(newAccount);
  }

  document.getElementById("account-modal-mods").style.display = "none";
  document.getElementById("account-username-mods").value = "";
});

// Cancelar modal en mods
document.getElementById("cancel-account-mods").addEventListener("click", () => {
  document.getElementById("account-modal-mods").style.display = "none";
  document.getElementById("account-username-mods").value = "";
});


  try {
    const eventos = await ipcRenderer.invoke("get-eventos");
    const evento = eventos.find(e => e.id === eventoId);

    // Mostrar nombre del evento
    modsEventTitle.textContent = evento.nombre;

    // Botón para instalar mods
installModsBtn.onclick = async () => {
  ipcRenderer.send("install-mods", { eventName: evento.id, modsZipUrl: evento.modsZip });
};

installForgeBtn.onclick = async () => {
  ipcRenderer.send("install-forge", { eventName: evento.id, forgeUrl: evento.forgeUrl });
};

// Verificar mods después de instalación
ipcRenderer.on("mods-installed", async () => {
  const result = await ipcRenderer.invoke("verify-mods", { eventName: evento.id, modsJsonUrl: evento.modsJson });
  if (result.missing.length === 0) {
    document.getElementById("play-btn").disabled = false;
  }
});


  } catch (error) {
    console.error("Error cargando datos del evento:", error);
    modsEventTitle.textContent = "Error al cargar evento";
  }

  function logStatus(msg) {
    const p = document.createElement("p");
    p.textContent = msg;
    statusBox.appendChild(p);
    statusBox.scrollTop = statusBox.scrollHeight;
  }

  async function fakeInstall(successMsg) {
    return new Promise(resolve => {
      setTimeout(() => {
        logStatus(successMsg);
        resolve();
      }, 2000);
    });
  }
}


// Botón para regresar de eventos al menú principal
document.getElementById("back-to-main").addEventListener("click", () => {
  const eventsContainer = document.getElementById("events-container");
  const eventsList = document.getElementById("events-list");

  eventsContainer.classList.remove("show");
  setTimeout(() => {
    eventsContainer.style.display = "none";
    eventsList.innerHTML = "";

    document.getElementById("main-container").style.display = "flex";
    document.getElementById("menu-video").style.display = "block";
  }, 400);
});
document.getElementById("account-modal-mods").style.display = "none";
document.getElementById("back-to-events").addEventListener("click", () => {
  const modsContainer = document.getElementById("mods-container");
  const eventsContainer = document.getElementById("events-container");

  modsContainer.style.display = "none";
  eventsContainer.style.display = "flex";
});


// Exponer funciones al HTML
window.installVersion = installVersion;
window.launchMinecraft = launchMinecraft;
