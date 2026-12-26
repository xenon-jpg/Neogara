# Electron shell

`main.cjs` creates the frameless desktop window and enables the native `<webview>` tag.
It also manages the ad blocker for the `persist:neogara` session using Brave, EasyList and uBlock Origin filter lists, with an offline fallback and a daily serialized cache.
Incognito tabs use the non-persistent `neogara-incognito` session. Its cookies, storage, cache and authentication data are isolated from normal tabs and cleared when the last incognito tab or the window closes. The `incognito:clear` IPC endpoint is exposed through `preload.cjs`.
`preload.cjs` exposes a small, context-isolated IPC bridge for window controls, downloads, the ad-blocker setting and incognito cleanup.
The renderer never receives Node.js or Electron privileges. The browser iframe preview cannot apply network blocking or isolate cookies for cross-origin frames; use the desktop version for those features.
