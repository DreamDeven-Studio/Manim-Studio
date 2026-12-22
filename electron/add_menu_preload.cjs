const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("addMenu", {
  onOpen(callback) {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("add-menu:open", listener);
    return () => ipcRenderer.removeListener("add-menu:open", listener);
  },
  choose(kind) {
    ipcRenderer.send("add-menu:choose", kind);
  },
  hover(active) {
    ipcRenderer.send("add-menu:hover", Boolean(active));
  },
  close() {
    ipcRenderer.send("add-menu:close");
  },
});
