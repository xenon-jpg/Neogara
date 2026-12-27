#!/usr/bin/env node

// Electron 45 ships the installer as a bin instead of running it from a
// postinstall script. Keep the conventional `npm ci` developer experience,
// while allowing the Tauri CI job to skip the large Electron download.
const path = require('node:path');
const { spawnSync } = require('node:child_process');

if (process.env.ELECTRON_SKIP_BINARY_DOWNLOAD === '1') {
  process.exit(0);
}

let electronDirectory;
try {
  electronDirectory = path.dirname(require.resolve('electron/package.json'));
} catch {
  // Production installs may omit devDependencies, including Electron.
  process.exit(0);
}

// The Electron installer performs its own installed-version check.
const result = spawnSync(process.execPath, [path.join(electronDirectory, 'install.js')], {
  stdio: 'inherit',
  env: process.env,
});
if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
