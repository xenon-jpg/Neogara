const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('neogara', {
  platform: process.platform,
  kind: 'electron',
  nativeWebviews: true,
  minimize: () => ipcRenderer.invoke('window:minimize'),
  maximize: () => ipcRenderer.invoke('window:maximize'),
  close: () => ipcRenderer.invoke('window:close'),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  openDownloadsFolder: () => ipcRenderer.invoke('downloads:open-folder'),
  registerWebview: (webContentsId) => ipcRenderer.invoke('webview:register', webContentsId),
  webviewAudioPlaying: (webContentsId) => ipcRenderer.invoke('webview:audio-playing', webContentsId),
  webviewHasFormInput: (webContentsId) => ipcRenderer.invoke('webview:has-form-input', webContentsId),
  webviewScrollPosition: (webContentsId) => ipcRenderer.invoke('webview:scroll-position', webContentsId),
  setAdBlocker: (enabled) => ipcRenderer.invoke('adblock:set-enabled', enabled),
  setAdBlockExceptions: (exceptions) => ipcRenderer.invoke('adblock:set-exceptions', exceptions),
  setSitePermissions: (permissions) => ipcRenderer.invoke('permissions:set', permissions),
  setDefaultPermissions: (permissions) => ipcRenderer.invoke('permissions:defaults:set', permissions),
  getPermissionCapabilities: () => ipcRenderer.invoke('permissions:capabilities'),
  setPageZoom: (factor) => ipcRenderer.invoke('page-zoom:set', factor),
  setDownloadFolder: (folder) => ipcRenderer.invoke('downloads:set-folder', folder),
  chooseDownloadFolder: () => ipcRenderer.invoke('downloads:choose-folder'),
  clearBrowsingData: () => ipcRenderer.invoke('browsing-data:clear'),
  respondToPermission: (id, allowed) => ipcRenderer.invoke('permissions:respond', id, allowed),
  permissionsReady: () => ipcRenderer.invoke('permissions:ready'),
  controlDownload: (id, action) => ipcRenderer.invoke('downloads:control', id, action),
  getReaderContent: (webContentsId) => ipcRenderer.invoke('webview:reader', webContentsId),
  togglePictureInPicture: (webContentsId) => ipcRenderer.invoke('webview:picture-in-picture', webContentsId),
  toggleFullscreen: () => ipcRenderer.invoke('window:toggle-fullscreen'),
  saveTextFile: (filename, content) => ipcRenderer.invoke('shell:save-text', { filename, content }),
  clearIncognito: () => ipcRenderer.invoke('incognito:clear'),
  listExtensions: () => ipcRenderer.invoke('extensions:list'),
  openExtensionOptions: (id) => ipcRenderer.invoke('extensions:open-options', id),
  installExtension: (input, enableAfterInstall = true) =>
    ipcRenderer.invoke('extensions:install', { input, enableAfterInstall }),
  setExtensionEnabled: (id, enabled) => ipcRenderer.invoke('extensions:set-enabled', { id, enabled }),
  removeExtension: (id) => ipcRenderer.invoke('extensions:remove', id),
  onExtensionsChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('extensions:changed', listener);
    return () => ipcRenderer.removeListener('extensions:changed', listener);
  },
  onUpdateState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('update:state', listener);
    return () => ipcRenderer.removeListener('update:state', listener);
  },
  // Legacy alias kept for any older renderer build sharing this preload.
  onUpdateAvailable: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('update:state', listener);
    return () => ipcRenderer.removeListener('update:state', listener);
  },
  setUpdatePolicy: (policy) => ipcRenderer.invoke('update:set-policy', policy),
  checkForUpdatesNow: () => ipcRenderer.invoke('update:check-now'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  applyUpdate: () => ipcRenderer.invoke('update:apply'),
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
  onPermissionRequest: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('permission:request', listener);
    return () => ipcRenderer.removeListener('permission:request', listener);
  },
  onPictureInPicture: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('neogara:pip-state', listener);
    return () => ipcRenderer.removeListener('neogara:pip-state', listener);
  },
  onZoomWheel: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('neogara:zoom-wheel', listener);
    return () => ipcRenderer.removeListener('neogara:zoom-wheel', listener);
  },
});
