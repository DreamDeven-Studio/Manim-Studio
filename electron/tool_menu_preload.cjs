const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("toolMenu", {
  onOpen(callback) {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("tool-menu:open", listener);
    return () => ipcRenderer.removeListener("tool-menu:open", listener);
  },
  choose(mode) { ipcRenderer.send("tool-menu:choose", mode); },
  hover(active) { ipcRenderer.send("tool-menu:hover", Boolean(active)); },
  close() { ipcRenderer.send("tool-menu:close"); },
});
