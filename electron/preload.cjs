const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('neogara', {
  platform: process.platform,
  minimize: () => ipcRenderer.invoke('window:minimize'),
  maximize: () => ipcRenderer.invoke('window:maximize'),
  close: () => ipcRenderer.invoke('window:close'),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  openDownloadsFolder: () => ipcRenderer.invoke('downloads:open-folder'),
  registerWebview: (webContentsId) => ipcRenderer.invoke('webview:register', webContentsId),
  onOpenWindow: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('webview:open-window', listener);
    return () => ipcRenderer.removeListener('webview:open-window', listener);
  },
  onDownload: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('download:event', listener);
    return () => ipcRenderer.removeListener('download:event', listener);
  },
});
