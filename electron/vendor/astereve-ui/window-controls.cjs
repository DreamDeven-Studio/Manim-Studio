'use strict';
// Only desktop window operations live here. App-specific close protection remains on the window.
function windowChromeOptions(platform = process.platform) { return platform === 'win32' ? { frame: false, titleBarStyle: 'hidden', titleBarOverlay: false } : { titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#cccccc', height: 35 } }; }
function windowState(win, platform) { return { maximized: win.isMaximized(), customChrome: platform === 'win32' }; }
function attachWindowState(win, { platform = process.platform } = {}) { const send = () => { if (!win.isDestroyed() && !win.webContents.isDestroyed())
    win.webContents.send('window:state', windowState(win, platform)); }; win.on('maximize', send); win.on('unmaximize', send); return () => { win.removeListener('maximize', send); win.removeListener('unmaximize', send); }; }
function installWindowCommands({ ipcMain, getWindow, platform = process.platform }) { ipcMain.handle('window:command', (event, command) => { const win = getWindow(); if (!win || win.isDestroyed() || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame)
    return { ok: false }; switch (command) {
    case 'minimize':
        win.minimize();
        break;
    case 'toggleMaximize':
        if (win.isMaximized())
            win.unmaximize();
        else
            win.maximize();
        break;
    case 'close':
        win.close();
        return { ok: true };
    case 'state': break;
    default: return { ok: false };
} return { ok: true, ...windowState(win, platform) }; }); return () => ipcMain.removeHandler('window:command'); }
module.exports = { windowChromeOptions, attachWindowState, installWindowCommands };
