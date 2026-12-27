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

function start() {
  watchRoot(document);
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
