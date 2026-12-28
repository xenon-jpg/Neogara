const { ipcRenderer } = require('electron');

// This preload runs inside each guest webview. It deliberately exposes no
// API to the page: it only reports actual PiP state changes to the main
// process, which validates the sender before notifying Neogara's UI.
const roots = new Set();
const watchedVideos = new WeakSet();
const interactionRoots = new WeakSet();
let lastState = null;

function linkFromEvent(event) {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  for (const item of path) {
    if (item && item.tagName === 'A' && typeof item.href === 'string') return item.href;
  }
  const target = event.target;
  if (target && typeof target.closest === 'function') {
    const anchor = target.closest('a[href]');
    if (anchor) return anchor.href;
  }
  return null;
}

function webUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function openLinkInNewTab(event) {
  const url = webUrl(linkFromEvent(event));
  if (!url) return false;
  event.preventDefault();
  event.stopPropagation();
  ipcRenderer.send('neogara:open-link', { url, forceNewTab: true });
  return true;
}

function onClick(event) {
  if (event.button !== 0 || (!event.ctrlKey && !event.metaKey)) return;
  openLinkInNewTab(event);
}

function onAuxClick(event) {
  if (event.button !== 1) return;
  openLinkInNewTab(event);
}

function onWheel(event) {
  if ((!event.ctrlKey && !event.metaKey) || !event.deltaY) return;
  event.preventDefault();
  event.stopPropagation();
  ipcRenderer.send('neogara:zoom-wheel', { deltaY: event.deltaY });
}

function onKeyDown(event) {
  if (event.key !== 'F11' && event.code !== 'F11') return;
  event.preventDefault();
  event.stopPropagation();
  ipcRenderer.send('neogara:fullscreen');
}

function watchInteractions(root) {
  if (!root || interactionRoots.has(root)) return;
  interactionRoots.add(root);
  root.addEventListener('click', onClick, true);
  root.addEventListener('auxclick', onAuxClick, true);
  root.addEventListener('wheel', onWheel, { capture: true, passive: false });
  root.addEventListener('keydown', onKeyDown, true);
}

function report() {
  let active = false;
  for (const root of roots) {
    try {
      // PiP state is available on both Document and ShadowRoot.
      if (root.pictureInPictureElement) active = true;
      for (const video of root.querySelectorAll('video')) {
        if (video.webkitPresentationMode === 'picture-in-picture') active = true;
      }
    } catch {
      // A frame can disappear between an event and this scan.
    }
    if (active) break;
  }
  if (active === lastState) return;
  lastState = active;
  ipcRenderer.send('neogara:pip-state', { active });
}

function watchRoot(root) {
  if (!root) return;
  watchInteractions(root);
  const isNew = !roots.has(root);
  if (isNew) {
    roots.add(root);
    if (root.nodeType === 9) {
      const update = () => report();
      // Capture also covers videos inserted after this initial scan. Direct
      // listeners below are required for non-bubbling shadow-DOM events.
      root.addEventListener('enterpictureinpicture', update, true);
      root.addEventListener('leavepictureinpicture', update, true);
      root.addEventListener('webkitpresentationmodechanged', update, true);
      root.addEventListener('unload', () => {
        for (const candidate of [...roots]) {
          if (candidate === root || candidate.ownerDocument === root) roots.delete(candidate);
        }
        report();
      }, { once: true });
    }
  }

  let videos;
  try {
    videos = root.querySelectorAll('video');
  } catch {
    return;
  }
  for (const video of videos) {
    if (watchedVideos.has(video)) continue;
    watchedVideos.add(video);
    video.addEventListener('enterpictureinpicture', report);
    video.addEventListener('leavepictureinpicture', report);
    video.addEventListener('webkitpresentationmodechanged', report);
  }

  let elements;
  try {
    elements = root.querySelectorAll('*');
  } catch {
    return;
  }
  for (const element of elements) {
    if (element.shadowRoot) watchRoot(element.shadowRoot);
    if (element.tagName === 'IFRAME') {
      try {
        if (element.contentDocument) watchRoot(element.contentDocument);
      } catch {
        // Cross-origin frames are not accessible to this preload.
      }
    }
  }
}

// --- Chrome Web Store: make "Add to Chrome" actually install -------------
// The store disables its install button outside Chrome ("Switch to Chrome")
// and Electron cannot run the store's own install flow. So on store pages we
// replace the button with a clone wired to Neogara's extension installer in
// the main process (which re-validates the sender and the extension ID).
const STORE_HOST = 'chromewebstore.google.com';
const STORE_ID_PATTERN = /[a-p]{32}/;
let storeObserver = null;
let storeInstallBusy = false;

function storeExtensionId() {
  try {
    const url = new URL(location.href);
    if (url.hostname !== STORE_HOST) return null;
    const match = url.pathname.match(STORE_ID_PATTERN);
    return match ? match[0] : null;
  } catch {
    return null;
  }
}

function isStoreInstallButton(element) {
  const text = (element.textContent || '').trim().replace(/\s+/g, ' ').toLowerCase();
  return (
    text === 'add to chrome' ||
    text === 'add to chromium' ||
    text === 'добавить в chrome' ||
    text === 'добавить в chromium' ||
    text.startsWith('add to chrome ') ||
    text.startsWith('добавить в chrome ')
  );
}

let storeBannerHidden = false;

function hideSwitchToChromeBanner() {
  if (storeBannerHidden) return;
  for (const element of document.querySelectorAll('div, section, aside')) {
    const text = element.textContent || '';
    if (text.length > 280) continue;
    if (/switch to chrome/i.test(text) || /переключитесь на chrome/i.test(text)) {
      element.style.display = 'none';
      storeBannerHidden = true;
      return;
    }
  }
}

async function installFromStore(button) {
  const id = storeExtensionId();
  if (!id || storeInstallBusy) return;
  storeInstallBusy = true;
  const originalText = button.textContent;
  button.textContent = 'Добавление…';
  button.setAttribute('disabled', '');
  let finalText = 'Ошибка установки';
  try {
    // Download unpacked first, surface the manifest permissions like the
    // real store dialog, and enable only after the user confirms. Declining
    // removes the just-downloaded copy again.
    const downloaded = await ipcRenderer.invoke('extensions:install-from-store', {
      input: id,
      enableAfterInstall: false,
    });
    if (downloaded && downloaded.ok) {
      const permissions = (downloaded.permissions || []).filter(Boolean);
      let enable = true;
      if (permissions.length > 0) {
        enable = window.confirm(
          `Расширение запрашивает разрешения:\n\n${permissions.map((permission) => `• ${permission}`).join('\n')}\n\nУстановить расширение?`,
        );
      }
      if (enable) {
        const enabled = await ipcRenderer.invoke('extensions:set-enabled-from-store', {
          id,
          enabled: true,
        });
        if (enabled && enabled.ok) {
          finalText = 'Установлено';
        } else if (enabled && enabled.error) {
          button.title = enabled.error;
        }
      } else {
        await ipcRenderer.invoke('extensions:remove-from-store', id).catch(() => undefined);
        finalText = 'Отменено';
      }
    } else if (downloaded && downloaded.error) {
      button.title = downloaded.error;
    }
  } catch (error) {
    button.title = error && error.message ? error.message : String(error);
  }
  button.textContent = finalText;
  button.removeAttribute('disabled');
  setTimeout(() => {
    button.textContent = originalText;
    storeInstallBusy = false;
  }, 2600);
}

function enhanceStoreButton() {
  hideSwitchToChromeBanner();
  if (!storeExtensionId()) return;
  for (const element of document.querySelectorAll('button, [role="button"]')) {
    if (element.dataset && element.dataset.neogaraStoreInstall) continue;
    if (!isStoreInstallButton(element)) continue;
    // Cloning drops the store's own (disabled) click wiring; ours calls the
    // Neogara installer in the main process instead.
    const clone = element.cloneNode(true);
    clone.dataset.neogaraStoreInstall = '1';
    clone.removeAttribute('disabled');
    clone.removeAttribute('aria-disabled');
    clone.removeAttribute('jsaction');
    clone.style.opacity = '1';
    clone.style.pointerEvents = 'auto';
    clone.style.cursor = 'pointer';
    clone.addEventListener(
      'click',
      (event) => {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        void installFromStore(clone);
      },
      true,
    );
    element.replaceWith(clone);
    return;
  }
}

function startStoreEnhancer() {
  let hostname = null;
  try {
    hostname = new URL(location.href).hostname;
  } catch {
    return;
  }
  if (hostname !== STORE_HOST) return;
  enhanceStoreButton();
  if (storeObserver) return;
  storeObserver = new MutationObserver(() => enhanceStoreButton());
  storeObserver.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
}

function start() {
  watchRoot(document);
  startStoreEnhancer();
  report();
  // Re-scan on load so iframes and videos added during parsing get direct
  // listeners as well as the document-level capture fallback.
  window.addEventListener('load', () => watchRoot(document), { once: true });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', start, { once: true });
} else {
  start();
}
