const { app, BrowserWindow, ipcMain, session, shell, webContents } = require('electron');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

let mainWindow;

function sendDownload(payload) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('download:event', payload);
  }
}

function downloadSnapshot(item, id, type, error) {
  return {
    id,
    type,
    url: item.getURL(),
    filename: item.getFilename() || 'Загрузка',
    state: type === 'finished' ? item.getState() : 'progressing',
    receivedBytes: item.getReceivedBytes(),
    totalBytes: item.getTotalBytes(),
    path: item.getSavePath(),
    error,
  };
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 900,
    minHeight: 620,
    frame: false,
    show: false,
    backgroundColor: '#0d0f14',
    title: 'Neogara',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  app.setName('Neogara');

  // Webview tabs use an isolated, persistent session. Downloads are routed to
  // the user's real Downloads folder and reported back to the downloads panel.
  const browserSession = session.fromPartition('persist:neogara');
  browserSession.on('will-download', (event, item) => {
    event.preventDefault();
    const id = randomUUID();
    const suggested = item.getFilename() || 'neogara-download';
    const destination = path.join(app.getPath('downloads'), suggested);
    item.setSavePath(destination);
    sendDownload(downloadSnapshot(item, id, 'started'));

    item.on('updated', () => sendDownload(downloadSnapshot(item, id, 'updated')));
    item.on('done', (_event, state) => {
      const error = state === 'interrupted' ? 'Не удалось сохранить файл' : undefined;
      sendDownload(downloadSnapshot(item, id, 'finished', error));
    });
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('webview:register', (event, webContentsId) => {
  const contents = webContents.fromId(webContentsId);
  if (!contents || contents.isDestroyed()) return;

  // A webview guest has its own webContents. Intercept window.open there and
  // ask the embedder to create a Neogara tab instead of a separate OS window.
  contents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        if (!event.sender.isDestroyed()) {
          event.sender.send('webview:open-window', { webContentsId, url: parsed.toString() });
        }
      }
    } catch {
      // Invalid and non-web URLs are denied by returning the handler response.
    }
    return { action: 'deny' };
  });
});

ipcMain.handle('window:minimize', () => mainWindow?.minimize());
ipcMain.handle('window:maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.handle('window:close', () => mainWindow?.close());

ipcMain.handle('shell:open-external', async (_event, value) => {
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Neogara может открыть только HTTP и HTTPS ссылки');
  }
  await shell.openExternal(url.toString());
});

ipcMain.handle('downloads:open-folder', () => shell.openPath(app.getPath('downloads')));
