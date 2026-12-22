const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("floatingMenu", {
  onOpen(callback) {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("floating-menu:open", listener);
    return () => ipcRenderer.removeListener("floating-menu:open", listener);
  },
  action(payload) { ipcRenderer.send("floating-menu:action", payload); },
  close() { ipcRenderer.send("floating-menu:close"); },
});
