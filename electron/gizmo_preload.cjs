const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("gizmo", {
  axis: (axis) => ipcRenderer.send("gizmo:axis", axis),
  center: () => ipcRenderer.send("gizmo:center"),
  onOrientation: (callback) => {
    const listener = (_event, matrix) => callback(matrix);
    ipcRenderer.on("gizmo:orientation", listener);
  },
});
