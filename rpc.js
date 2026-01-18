const RPC = require('discord-rpc');
const clientId = '1455614987413229639'; // tu clientId
const servidoresPublicos = [ 
"sololegends.net", 
"mc.hypixel.net",
"play.mineplex.com" 
];

RPC.register(clientId);
const rpc = new RPC.Client({ transport: 'ipc' });

rpc.on('ready', () => {
  // Estado inicial: launcher abierto
  setLauncherActivity();
  console.log('Rich Presence activado');
});

rpc.login({ clientId }).catch(console.error);

// Función para mostrar actividad del launcher
function setLauncherActivity() {
  rpc.setActivity({
    details: 'En la página principal del launcher',
    state: 'Menu principal',
    largeImageKey: 'hola',
    largeImageText: 'Su-Ha Launcher',
    instance: false,
    buttons: [
      { label: 'Únete a nuestro Discord', url: 'https://discord.gg/mQFWjfD9W7' },
      { label: 'Actualizaciones del launcher', url: 'https://sites.google.com/view/su-ha-client/actualizaciones' }
    ]
  });
}

// Función para mostrar actividad de Minecraft con versión
function setMinecraftActivity(versionNumber) {
  rpc.setActivity({
    details: `Jugando Minecraft: Menu principal`,
    state: `Versión ${versionNumber}`,
    largeImageKey: 'hola',
    largeImageText: `Minecraft ${versionNumber}`,
    smallImageKey: 'mine',
    instance: false,
    buttons: [
      { label: 'Únete a nuestro Discord', url: 'https://discord.gg/mQFWjfD9W7' },
      { label: 'Actualizaciones del launcher', url: 'https://sites.google.com/view/su-ha-client/actualizaciones' }
    ]
  });
}

function setMundoActivity(versionNumber) {
  rpc.setActivity({
    details: `Jugando Minecraft: Singleplayer`,
    state: `Versión ${versionNumber}`,
    largeImageKey: 'hola',
    largeImageText: `Minecraft ${versionNumber}`,
    smallImageKey: 'mine',
    instance: false,
    buttons: [
      { label: 'Únete a nuestro Discord', url: 'https://discord.gg/mQFWjfD9W7' },
      { label: 'Actualizaciones del launcher', url: 'https://sites.google.com/view/su-ha-client/actualizaciones' }
    ]
  });
}


function setServerActivity(serverInfo, versionNumber) {
  // Verifica si el servidor está en la lista blanca
  const esPublico = servidoresPublicos.some(s => serverInfo.includes(s));

  const detalles = 'Jugando servidor de Minecraft';
  const estado = esPublico
    ? `IP: ${serverInfo} Versión: ${versionNumber}`
    : `Versión: ${versionNumber}`;

  rpc.setActivity({
    details: detalles,
    state: estado,
    largeImageKey: 'hola',
    largeImageText: 'Minecraft Multijugador',
    smallImageKey: 'mine',
    instance: false,
    buttons: [
      { label: 'Únete a nuestro Discord', url: 'https://discord.gg/mQFWjfD9W7' },
      { label: 'Actualizaciones del launcher', url: 'https://sites.google.com/view/su-ha-client/actualizaciones' }
    ]
  });
}


module.exports = { setLauncherActivity, setMinecraftActivity, setServerActivity, setMundoActivity };