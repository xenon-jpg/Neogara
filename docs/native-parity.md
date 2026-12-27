# Electron / Tauri parity matrix

Neogara keeps the same React/TypeScript interface in the web preview, Electron and Tauri. The native shells are **not** interchangeable: this matrix records the implemented boundary instead of treating a successful build or startup smoke test as feature parity.

## Capabilities

| Capability | Electron fallback | Tauri / Rust shell | Verification and boundary |
| --- | --- | --- | --- |
| React UI, Crimson Eye and `eye-and-sides` layout | Shared UI | Shared UI | Preserved; covered by the Vitest renderer/component suites. |
| Address bar, search, tabs and tab shortcuts | Native `<webview>` tabs | Native child webviews managed by Rust | Shared URL/tab logic has unit tests. The Electron E2E scenario exercises the real guest webview and tab lifecycle; it does not establish Tauri interactive parity. |
| Settings, bookmarks, history and restored normal tabs | Shared `localStorage` state | Shared `localStorage` state | Settings and persistence have unit tests. Restored native webview contents still depend on the shell. |
| Reader mode | `webview:reader` IPC evaluates extraction in the guest | Rust `reader_content` evaluates `reader.js` in the child webview | Both use JavaScript extraction, not a native readability engine. Electron E2E covers the IPC path; real-site results can vary. |
| Downloads | Electron `DownloadItem`: started/updated/finished plus pause, resume and cancel | Tauri download events: requested/finished; item pause/resume/cancel API is not exposed | **Not parity.** Tauri disables those item controls. The Electron E2E scenario checks a completed native download; it does not claim pause/cancel coverage. |
| Automatic updates | `electron-updater` in the main process; private GitHub API feed, automatic download and install on quit | `tauri-plugin-updater` in Rust; authenticated API discovery of `latest.json`, signature verification and passive NSIS installation | Both shells check and download automatically, but install timing differs. The published channel is Windows x64 NSIS; no end-to-end update installation is claimed. Runtime tokens and signing keys are shell-specific and are not exposed to React. |
| Site permissions | Saved allow/deny rules plus asynchronous `ask` and private-tab confirmation | Saved allow/deny rules; `ask` uses the platform default (deny on Linux), and private tabs deny | **Not parity.** Tauri intentionally omits Electron's asynchronous React permission bridge. The Electron E2E scenario checks persistence of a saved rule, not a real device permission prompt. |
| Ad/tracker blocking | Ghostery with Brave, EasyList and uBlock Origin lists | Not exposed by Tauri's high-level webview API; the setting is disabled | **Not parity.** Do not infer request interception from the shared settings UI. |
| Incognito tabs | Non-persistent Electron partition, isolated from normal tabs and cleared on cleanup | Separate process-specific data directory and native incognito mode where supported; temporary on-disk isolation elsewhere | **Different implementations.** Electron E2E covers private-tab creation/removal, not cookie isolation or cleanup completeness. |
| Native load errors, favicons and detailed history | Chromium/Electron webview events | Platform WebView2/WKWebView/WebKitGTK events | Platform-dependent; no claim of identical event payloads or history details. |
| Web preview | iframe preview with limited navigation, permissions and network isolation | Not applicable | Preview is not a native browser parity target. |

## E2E scope

`scripts/e2e-electron.cjs` launches the actual Electron binary against a local HTTP fixture. Its scenarios cover:

- settings changes and their persisted values;
- navigation into a real Electron guest webview and reader-mode IPC;
- saved site-permission rules through the preload bridge;
- new/close tab shortcuts and incognito tab lifecycle;
- restoration of normal tabs after a renderer reload;
- a completed native download written to an isolated test directory.

The scenario is run by `.github/workflows/native.yml` under Xvfb. It uses no external website, so it is deterministic and does not depend on a third-party page's markup or availability. It is **Electron-only evidence**: Tauri still needs interactive E2E coverage for navigation, downloads, permissions, incognito, reader mode and session restoration.

Not covered by this scenario: asynchronous permission prompts, real camera/microphone/geolocation devices, ad-blocker filter interception, incognito cookie/storage isolation, download pause/resume/cancel, private-feed update checks/downloads/installations, and any Tauri interactive behavior. Those remain explicit follow-up work rather than implied passes.

## Validation commands

```bash
npm ci
npm test
npm run build
xvfb-run -a npm run test:e2e:electron
```

On a headless Linux machine, install the Electron runtime libraries and Xvfb first. `ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci` is only for jobs such as the Tauri build that do not launch Electron; it must not be used when running the Electron E2E scenario.
