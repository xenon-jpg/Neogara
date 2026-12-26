# Electron shell

`main.cjs` creates the frameless desktop window and enables the native `<webview>` tag.
`preload.cjs` exposes a small, context-isolated IPC bridge for window controls and downloads.
The renderer never receives Node.js or Electron privileges.
