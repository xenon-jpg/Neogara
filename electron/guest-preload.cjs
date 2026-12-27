const { ipcRenderer } = require('electron');

// This preload runs inside each guest webview. It deliberately exposes no
// API to the page: it only reports actual PiP state changes to the main
// process, which validates the sender before notifying Neogara's UI.
const roots = new Set();
const watchedVideos = new WeakSet();
let lastState = null;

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
