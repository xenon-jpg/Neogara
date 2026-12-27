# Neogara Tauri + Rust shell

This directory contains the Tauri v2 native shell. The React/TypeScript interface is shared with the web and Electron versions; it is not a Rust-only UI rewrite.

## Run and validate

Install Rust/Cargo **1.94 or newer** (the project's declared `rust-version`; the current `tauri-plugin-dialog` dependency also requires it) and the platform Tauri prerequisites, then run from the repository root:

```bash
npm run tauri:dev
npm run tauri:build
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
```

On Debian/Ubuntu the native build also needs the WebKitGTK 4.1, GTK, SSL and SVG development packages. Child webviews use Tauri's desktop `unstable` feature; this is a desktop shell, not a mobile port.

## Native implementation

Rust commands create and destroy child webviews, position/show/hide them, navigate and reload them, and evaluate the reader-mode extraction script. The Rust backend tracks tab history for back/forward controls, routes `window.open` requests back to React, and emits tab/download events to the compatibility bridge.

Normal tabs use a shared application data directory. Incognito tabs use a separate process-specific data directory and native incognito mode where the platform supports it; on platforms without native incognito support this is an isolated temporary profile, not an in-memory Electron session. Closing the last private tab requests browsing-data cleanup and removes that temporary directory on a best-effort basis.

The window commands also provide validated HTTP(S) external links, opening the selected downloads folder, native folder selection, page zoom, browsing-data cleanup, and native save-file export. Native downloads report started/finished events and use a safe filename in the selected downloads directory (the system Downloads directory by default).

The updater runs entirely in the Rust process. Packaged Windows release builds resolve the latest release and its `latest.json` through the GitHub asset API after startup and every six hours, then download and verify the signed NSIS package before installation. The runtime token is optional: it is sent only when set (required while the repository stays private; a public repository needs no token), and only GitHub asset API URLs are allowed to receive it. Development builds skip update requests. `NEOGARA_GITHUB_TOKEN` (or `GH_TOKEN`/`GITHUB_TOKEN`) is read only from the native process environment; it is never sent to React. See the repository README for token and signing-key setup and the first manual updater-enabled release requirement.

## Compatibility boundary

Electron remains the full native browser implementation and fallback. The following Electron behaviors are **not** claimed as Tauri parity:

- Ghostery's external-request interception and cosmetic-filter IPC are not exposed by Tauri's high-level webview API. The Tauri settings UI disables that toggle instead of pretending that subresource blocking works.
- Tauri's download hook does not expose Electron's pause/resume/cancel item API. Tauri reports native started/finished downloads, but those controls are disabled in its downloads panel.
- Tauri's permission hook is synchronous. Saved allow/deny choices are honored for the permission kinds exposed by the platform; `ask` uses the platform default (which denies on Linux), and private tabs deny permission requests because the asynchronous React confirmation flow and `permissionsReady` bridge are Electron-only. The capability query disables controls for unsupported variants instead of claiming they are enforced.
- Native load-error, favicon and some history details depend on the platform webview. Reader mode uses JavaScript evaluation and does not claim a native readability engine.
- Video picture-in-picture has a Rust `toggle_browser_picture_in_picture` command which evaluates the shared real-video helper with `eval_with_callback` and emits state events. The injected guest menu also handles PiP directly. This is an implementation, not a runtime parity claim: WebView2/WKWebView/WebKitGTK activation and native PiP behavior still require shell E2E verification. No second window or reparented webview is substituted.
- Linux incognito isolation is temporary on-disk isolation. Windows and macOS have additional WebView2/WKWebView version requirements documented by Tauri.

See the repository README for the shared browser features and `electron/README.md` for the full Electron implementation. The [Electron/Tauri parity matrix](../docs/native-parity.md) records each capability and the remaining E2E gaps. The Crimson Eye canvas and its `eye-and-sides` layout are independent of this shell and are preserved unchanged.
