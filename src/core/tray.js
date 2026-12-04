const { Tray, Menu, nativeImage, app } = require('electron');
const path = require('path');
const modules = require('./modules');

let tray = null;

function buildMenu(openSettings) {
  const items = [];
  for (const group of modules.hooks.trayItems) {
    const list = typeof group.items === 'function' ? group.items() : group.items;
    if (list && list.length) { items.push(...list, { type: 'separator' }); }
  }
  items.push(
    { label: 'Settings', click: () => openSettings() },
    { label: 'Restart My Desktop Buddy', click: () => { try { modules.hooks.flushAll && modules.hooks.flushAll('restart'); } catch {} app.relaunch(); app.exit(0); } },
    { label: 'Quit', click: () => app.quit() },
  );
  return Menu.buildFromTemplate(items);
}

module.exports = {
  init(openSettings) {
    const file = path.join(__dirname, 'assets', process.platform === 'win32' ? 'tray.ico' : 'tray.png');
    tray = new Tray(nativeImage.createFromPath(file));
    tray.setToolTip('My Desktop Buddy');
    const pop = () => tray.popUpContextMenu(buildMenu(openSettings));
    tray.on('right-click', pop);
    tray.on('click', () => openSettings());
    return tray;
  },
};
