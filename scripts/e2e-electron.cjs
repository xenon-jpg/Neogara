const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const article = `<!doctype html>
<html><head><title>Neogara E2E</title></head><body>
<article><h1>Native navigation works</h1><p>This text came from the Electron guest webview.</p></article>
</body></html>`;

// A canvas capture stream is a real HTMLVideoElement with real video frames,
// but it needs no downloaded media fixture. The E2E clicks Neogara's toolbar,
// rather than a page button, to exercise the native user-activation path.
const pipArticle = `<!doctype html>
<html><head><title>Neogara PiP E2E</title></head><body>
<canvas id="pip-canvas" width="640" height="360"></canvas>
<video id="pip-video" muted autoplay playsinline></video>
<script>
const canvas = document.getElementById('pip-canvas');
const context = canvas.getContext('2d');
let frame = 0;
setInterval(() => {
  context.fillStyle = frame++ % 2 ? '#123456' : '#654321';
  context.fillRect(0, 0, canvas.width, canvas.height);
}, 33);
const video = document.getElementById('pip-video');
video.srcObject = canvas.captureStream(30);
video.play().catch(() => {});
</script>
</body></html>`;

async function createFixture() {
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'neogara-electron-e2e-'));
  const downloads = path.join(temporaryDirectory, 'downloads');
  fs.mkdirSync(downloads);
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://fixture.invalid');
    if (url.pathname === '/pip') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(pipArticle);
      return;
    }
    if (url.pathname === '/download.txt') {
      response.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': 'attachment; filename="e2e-download.txt"',
      });
      response.end('downloaded by the native Electron session');
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(article);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert(address && typeof address === 'object');
  return {
    temporaryDirectory,
    downloads,
    profile: path.join(temporaryDirectory, 'profile'),
    baseUrl: `http://127.0.0.1:${address.port}`,
    async close() {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(temporaryDirectory, { recursive: true, force: true });
    },
  };
}

async function launch(fixture) {
  const app = await electron.launch({
    cwd: root,
    args: [`--user-data-dir=${fixture.profile}`, '.'],
    env: {
      ...process.env,
      XDG_CONFIG_HOME: path.join(fixture.temporaryDirectory, 'config'),
      XDG_CACHE_HOME: path.join(fixture.temporaryDirectory, 'cache'),
    },
    timeout: 45_000,
  });
  // Keep downloaded files inside the test fixture instead of the developer's
  // real Downloads folder. This changes only the test Electron main process.
  await app.evaluate(({ app: electronApp }, directory) => {
    electronApp.setPath('downloads', directory);
  }, fixture.downloads);
  const page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  await page.locator('.browser-shell').waitFor();
  return { app, page };
}

async function navigate(page, url) {
  const address = page.getByRole('textbox', { name: 'Адресная строка', exact: true });
  await address.fill(url);
  await address.press('Enter');
}

async function guestSnapshots(app) {
  return app.evaluate(({ webContents }) => webContents.getAllWebContents()
    .filter((contents) => contents.getType() === 'webview')
    .map((contents) => ({ url: contents.getURL(), title: contents.getTitle() })));
}

async function waitForGuest(app, url, title) {
  const deadline = Date.now() + 20_000;
  let snapshots = [];
  while (Date.now() < deadline) {
    snapshots = await guestSnapshots(app);
    const match = snapshots.find((snapshot) => snapshot.url === url
      && (title === undefined || snapshot.title === title));
    if (match) return match;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Guest webview did not reach ${url}${title ? ` with title ${title}` : ''}; snapshots: ${JSON.stringify(snapshots)}`);
}

async function guestPiPSnapshot(app, url) {
  return app.evaluate(({ webContents }, guestUrl) => {
    const contents = webContents.getAllWebContents().find((item) => item.getType() === 'webview' && item.getURL() === guestUrl);
    if (!contents) return null;
    return contents.executeJavaScript(`({
      active: Boolean(document.pictureInPictureElement),
      ready: (() => {
        const video = document.querySelector('video');
        return Boolean(video && video.readyState >= 1 && video.videoWidth > 0);
      })()
    })`).catch(() => null);
  }, url);
}

async function waitForPiPReady(app, url) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const snapshot = await guestPiPSnapshot(app, url);
    if (snapshot?.ready) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Guest video did not become ready for PiP at ${url}`);
}

async function waitForPiPState(app, url, active) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const snapshot = await guestPiPSnapshot(app, url);
    if (snapshot && snapshot.active === active) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Guest PiP state did not become ${active ? 'active' : 'inactive'} at ${url}`);
}

async function waitForTabTitle(page, title) {
  await page.waitForFunction(
    (expected) => document.querySelector('.browser-tab.active .tab-title')?.textContent === expected,
    title,
    { timeout: 20_000 },
  );
}

async function runScenario(name, scenario) {
  const fixture = await createFixture();
  let app;
  try {
    const launched = await launch(fixture);
    app = launched.app;
    await scenario({ ...launched, fixture });
    console.log(`Electron E2E passed: ${name}`);
  } catch (error) {
    error.message = `[${name}] ${error.message}`;
    throw error;
  } finally {
    if (app) {
      try { await app.close(); } catch (error) { console.error(`Electron cleanup: ${error.message}`); }
    }
    await fixture.close();
  }
}

async function openMenuItem(page, options) {
  await page.getByRole('button', { name: 'Меню', exact: true }).click();
  const item = page.getByRole('menuitem', options);
  await item.click();
  return item;
}

async function browserScenario({ app, page, fixture }) {
  await page.locator('.start-input-field').waitFor();
  assert.equal(await page.locator('.browser-tab').count(), 1, 'starts with one tab');

  await openMenuItem(page, { name: /Настройки/ });
  await page.getByRole('button', { name: 'Светлая', exact: true }).click();
  await page.getByLabel('Поисковая система', { exact: true }).selectOption('google');
  await page.waitForFunction(() => {
    const saved = JSON.parse(localStorage.getItem('neogara.settings') || '{}');
    return document.documentElement.dataset.theme === 'light'
      && saved.theme === 'light'
      && saved.searchEngine === 'google';
  });
  await page.getByRole('button', { name: 'Закрыть настройки', exact: true }).click();

  const articleUrl = `${fixture.baseUrl}/article`;
  await navigate(page, articleUrl);
  const guest = await waitForGuest(app, articleUrl, 'Neogara E2E');
  assert.equal(guest.title, 'Neogara E2E');
  await waitForTabTitle(page, 'Neogara E2E');
  const guestText = await app.evaluate(({ webContents }, url) => {
    const contents = webContents.getAllWebContents().find((item) => item.getType() === 'webview' && item.getURL() === url);
    return contents ? contents.executeJavaScript('document.body.innerText') : '';
  }, articleUrl);
  assert.match(guestText, /This text came from the Electron guest webview/);

  // Verify that the real preload IPC persists a site rule, without claiming
  // that Tauri has Electron's asynchronous permission prompt.
  // The permissions panel derives its current-site row from the active
  // tab URL; wait until the shell address bar shows the article URL before
  // opening it, so the row cannot race tab-state propagation.
  await page.waitForFunction(() => {
    const value = document.querySelector('.address-bar input')?.value || '';
    return value.includes('127.0.0.1') && value.includes('/article');
  }, null, { timeout: 30_000 });
  await openMenuItem(page, { name: 'Разрешения сайтов', exact: true });
  const geolocationSelect = page.getByLabel('Геолокация — 127.0.0.1', { exact: true });
  try {
    await geolocationSelect.waitFor({ timeout: 30_000 });
  } catch (error) {
    const address = await page.getByRole('textbox', { name: 'Адресная строка', exact: true }).inputValue().catch(() => '(no address bar)');
    const bodyText = await page.locator('body').innerText().catch(() => '(no body text)');
    console.error(`Permissions panel diagnostics: address=${address}\n${bodyText.slice(0, 2000)}`);
    throw error;
  }
  await geolocationSelect.selectOption('deny');
  await page.waitForFunction(() => {
    const rules = JSON.parse(localStorage.getItem('neogara.permissions') || '{}');
    return rules['127.0.0.1']?.geolocation === 'deny';
  });
  await page.getByRole('button', { name: 'Закрыть панель', exact: true }).click();

  await openMenuItem(page, { name: 'Режим чтения', exact: true });
  await page.locator('.reader-article').waitFor();
  assert.match(await page.locator('.reader-article').innerText(), /Native navigation works/);
  await page.getByRole('button', { name: 'Вернуться к странице', exact: true }).click();

  await page.keyboard.press('Control+t');
  await page.waitForFunction(() => document.querySelectorAll('.browser-tab').length === 2);
  await page.keyboard.press('Control+w');
  await page.waitForFunction(() => document.querySelectorAll('.browser-tab').length === 1);

  // Incognito tabs use the real non-persistent Electron partition. This check
  // covers tab lifecycle; cookie isolation is intentionally a separate claim.
  await page.getByRole('button', { name: 'Новая инкогнито-вкладка', exact: true }).click();
  await page.waitForFunction(() => Boolean(document.querySelector('.browser-tab.active.incognito')));
  const incognitoUrl = `${fixture.baseUrl}/article?incognito=1`;
  await navigate(page, incognitoUrl);
  await waitForGuest(app, incognitoUrl);
  await page.keyboard.press('Control+w');
  await page.waitForFunction(() => !document.querySelector('.browser-tab.incognito'));
  assert.equal(await page.locator('.browser-tab').count(), 1);

  await page.waitForFunction((url) => {
    const tabs = JSON.parse(localStorage.getItem('neogara.tabs') || '[]');
    return tabs.some((tab) => tab.url === url);
  }, articleUrl);
  await page.reload();
  await page.locator('.browser-tab').waitFor();
  await waitForTabTitle(page, 'Neogara E2E');
  await waitForGuest(app, articleUrl);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
}

async function pipScenario({ app, page, fixture }) {
  await page.locator('.start-input-field').waitFor();
  const url = `${fixture.baseUrl}/pip`;
  await navigate(page, url);
  await waitForGuest(app, url, 'Neogara PiP E2E');
  await waitForPiPReady(app, url);

  await openMenuItem(page, { name: 'Открыть видео в picture-in-picture', exact: true });
  await waitForPiPState(app, url, true);

  await openMenuItem(page, { name: 'Вернуть видео в вкладку', exact: true });
  await waitForPiPState(app, url, false);
}

async function downloadScenario({ app, page, fixture }) {
  await page.locator('.start-input-field').waitFor();
  await navigate(page, `${fixture.baseUrl}/download.txt`);
  await openMenuItem(page, { name: 'Загрузки', exact: true });
  try {
    await page.waitForFunction(() => [...document.querySelectorAll('.download-row')].some((row) => (
      row.textContent.includes('e2e-download.txt') && row.textContent.includes('Готово')
    )), undefined, { timeout: 20_000 });
  } catch (error) {
    const panel = await page.locator('.side-panel').innerText().catch(() => '<no downloads panel>');
    const files = fs.readdirSync(fixture.downloads);
    const guests = await guestSnapshots(app);
    const diagnostic = `Download diagnostics: panel=${JSON.stringify(panel)} files=${JSON.stringify(files)} guests=${JSON.stringify(guests)}`;
    console.log(`::error::${diagnostic.replace(/%/g, '%25').replace(/\r/g, '%0D')}`);
    throw new Error(`${diagnostic}; ${error.message}`);
  }
  assert.equal(
    fs.readFileSync(path.join(fixture.downloads, 'e2e-download.txt'), 'utf8'),
    'downloaded by the native Electron session',
  );
}

async function main() {
  const selected = process.env.E2E_SCENARIO;
  if (!selected || selected === 'browser') {
    await runScenario('settings, native navigation, reader, permissions, tabs, incognito and restoration', browserScenario);
  }
  if (!selected || selected === 'download') {
    await runScenario('native download and completed file', downloadScenario);
  }
  if (selected === 'pip') {
    await runScenario('real video picture-in-picture through the toolbar and guest IPC', pipScenario);
  }
  if (selected && !['browser', 'download', 'pip'].includes(selected)) {
    throw new Error(`Unknown E2E_SCENARIO=${selected}`);
  }
}

main().catch((error) => {
  const message = error?.stack || String(error);
  console.error(message);
  // GitHub Actions exposes these as check annotations even when the job log
  // archive is unavailable to a local diagnostic client.
  for (const line of message.split(/\r?\n/)) {
    const escaped = line.replace(/%/g, '%25').replace(/\r/g, '%0D');
    console.log(`::error::${escaped}`);
  }
  process.exitCode = 1;
});
