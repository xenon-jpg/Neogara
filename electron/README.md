# Electron shell

Electron remains the full native browser implementation: its webview tabs, isolated sessions, ad blocker, permissions, and download controls are not yet drop-in Tauri APIs. It is retained as the feature-complete desktop fallback, not as evidence that the Rust shell is already complete.

`main.cjs` creates the frameless desktop window and enables the native `<webview>` tag.
It also manages the ad blocker for the `persist:neogara` session using Brave, EasyList and uBlock Origin filter lists, with an offline fallback and a daily serialized cache.
Incognito tabs use the non-persistent `neogara-incognito` session. Its cookies, storage, cache and authentication data are isolated from normal tabs and cleared when the last incognito tab or the window closes. The `incognito:clear` IPC endpoint is exposed through `preload.cjs`.
`preload.cjs` exposes a small, context-isolated IPC bridge for window controls, downloads, the ad-blocker setting and incognito cleanup.
The renderer never receives Node.js or Electron privileges. The browser iframe preview cannot apply network blocking or isolate cookies for cross-origin frames; use the desktop version for those features.

The optional Tauri shell in `src-tauri/` retains React/TypeScript and the same visual interface but has a narrower native capability set. See [`src-tauri/README.md`](../src-tauri/README.md) for its compilation status and compatibility boundaries. Do not equate a successful frontend build with a successfully compiled or launched Tauri application.

Run `xvfb-run -a npm run test:e2e:electron` for the real Electron interaction scenarios. The [parity matrix](../docs/native-parity.md) lists what those scenarios do and do not establish.
