const fs = require('node:fs');
const path = require('node:path');

const file = path.join(__dirname, '../dist/index.html');
let html = fs.readFileSync(file, 'utf8');

// The Vite bundle is a single self-contained IIFE. Electron's file:// origin
// can reject module scripts with crossorigin, so use a normal deferred script
// in the packaged renderer while keeping webSecurity enabled.
html = html
  .replace(/<script type="module" crossorigin src="([^"]+)"><\/script>/g, '<script defer src="$1"></script>')
  .replace(/ crossorigin/g, '');

fs.writeFileSync(file, html);

if (html.includes('type="module"') || html.includes('crossorigin')) {
  throw new Error('Could not prepare dist/index.html for Electron file:// loading');
}
