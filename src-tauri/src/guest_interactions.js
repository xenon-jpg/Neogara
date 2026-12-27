/*
 * Tauri guest-page interactions.
 *
 * This script is injected by Rust into each guest document. The context menu
 * lives in a closed shadow root in the guest page, so it does not depend on a
 * remote site's Tauri IPC object. Only navigation-level actions cross into
 * Rust; media actions operate on the actual video element in this document.
 */
(() => {
  const TOKEN = '__NEOGARA_GUEST_TOKEN__';
  if (window.__neogaraGuestInteractionsInstalled) return;
  Object.defineProperty(window, '__neogaraGuestInteractionsInstalled', { value: true });

  const ACTION_SCHEME = 'neogara-action:';
  const host = document.createElement('div');
  host.setAttribute('data-neogara-guest-menu', '');
  host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
    :host { all: initial; }
    .menu, .notice { box-sizing: border-box; position: fixed; z-index: 2147483647; pointer-events: auto; }
    .menu { display: none; min-width: 224px; max-width: min(320px, calc(100vw - 16px)); max-height: calc(100vh - 16px); overflow-y: auto; padding: 5px 0; border: 1px solid #3a3a3a; border-radius: 7px; background: #202020; box-shadow: 0 8px 28px #0008; color: #f1f1f1; font: 13px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    .menu.open { display: block; }
    .item { display: block; box-sizing: border-box; width: 100%; margin: 0; padding: 7px 14px; border: 0; border-radius: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: default; }
    .item:hover:not(:disabled), .item:focus:not(:disabled) { outline: none; background: #3a3a3a; }
    .item:disabled { color: #777; cursor: default; }
    .separator { height: 1px; margin: 5px 0; background: #3a3a3a; }
    .notice { display: none; max-width: min(340px, calc(100vw - 16px)); padding: 9px 12px; border: 1px solid #3a3a3a; border-radius: 7px; background: #202020; box-shadow: 0 8px 28px #0008; color: #f1f1f1; font: 12px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    .notice.open { display: block; }
  `;
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.setAttribute('role', 'menu');
  const notice = document.createElement('div');
  notice.className = 'notice';
  notice.setAttribute('role', 'status');
  shadow.append(style, menu, notice);

  let activeVideo = null;
  let activeLink = null;
  let noticeTimer = null;

  function attachHost() {
    const parent = document.body || document.documentElement;
    // Initialization scripts can run before body exists. Move the host when
    // body appears instead of leaving a non-HTML div directly under <html>.
    if (parent && host.parentNode !== parent) parent.appendChild(host);
  }
  attachHost();
  document.addEventListener('DOMContentLoaded', attachHost, { once: true });

  function closeMenu() {
    menu.classList.remove('open');
    activeVideo = null;
    activeLink = null;
  }

  function notify(message) {
    if (noticeTimer) clearTimeout(noticeTimer);
    notice.textContent = message;
    notice.classList.add('open');
    const rect = menu.getBoundingClientRect();
    notice.style.left = `${Math.max(8, rect.left)}px`;
    notice.style.top = `${Math.max(8, rect.bottom + 6)}px`;
    noticeTimer = setTimeout(() => notice.classList.remove('open'), 4000);
  }

  function webUrl(value) {
    if (typeof value !== 'string' || !value) return null;
    try {
      const url = new URL(value, window.location.href);
      return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname ? url.toString() : null;
    } catch {
      return null;
    }
  }

  function nativeAction(action, payload, navigate = false) {
    const query = `token=${encodeURIComponent(TOKEN)}&data=${encodeURIComponent(JSON.stringify(payload || {}))}`;
    const url = `${ACTION_SCHEME}${action}?${query}`;
    if (navigate) {
      // Tauri's navigation hook cancels this URL after forwarding the action.
      // Unlike window.open, this also works for wheel events without transient
      // user activation.
      window.location.href = url;
      return;
    }
    try {
      window.open(url, '_blank', 'noopener');
    } catch {
      // The next explicit user action can retry the navigation-level action.
    }
  }

  function openLink(value) {
    const url = webUrl(value);
    if (!url) {
      notify('Neogara может открыть только HTTP и HTTPS ссылки');
      return;
    }
    nativeAction('open', { url });
  }

  function pathFor(event) {
    return typeof event.composedPath === 'function' ? event.composedPath() : [];
  }

  function linkFromEvent(event) {
    for (const item of pathFor(event)) {
      if (item && String(item.tagName).toUpperCase() === 'A' && typeof item.href === 'string') return item.href;
    }
    const target = event.target;
    if (target && typeof target.closest === 'function') {
      const anchor = target.closest('a[href]');
      if (anchor) return anchor.href;
    }
    return null;
  }

  function videoFromEvent(event) {
    for (const item of pathFor(event)) {
      if (item && String(item.tagName).toUpperCase() === 'VIDEO') return item;
    }
    return null;
  }

  function mediaUrl(video) {
    return video && (video.currentSrc || video.src) || '';
  }

  function hasFrame(video) {
    return Boolean(video && video.readyState >= 1 && (video.videoWidth > 0 || video.videoHeight > 0));
  }

  function supportsPip(video) {
    return Boolean(video && !video.disablePictureInPicture && (
      typeof video.requestPictureInPicture === 'function'
      || typeof video.webkitSetPresentationMode === 'function'
    ));
  }

  function item(label, action, options = {}) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'item';
    button.textContent = label;
    button.dataset.action = action;
    button.setAttribute('role', options.checkbox ? 'menuitemcheckbox' : 'menuitem');
    button.disabled = Boolean(options.disabled);
    if (options.checkbox) button.setAttribute('aria-checked', String(Boolean(options.checked)));
    return button;
  }

  function separator() {
    const line = document.createElement('div');
    line.className = 'separator';
    line.setAttribute('role', 'separator');
    return line;
  }

  function videoItems(video) {
    const media = mediaUrl(video);
    const frame = hasFrame(video);
    return [
      item('Loop', 'loop', { checkbox: true, checked: video.loop }),
      item('Show all controls', 'controls'),
      separator(),
      item('Open video in new tab', 'open-video', { disabled: !webUrl(media) }),
      item('Save video frame as…', 'save-frame', { disabled: !frame }),
      item('Save video…', 'save-video', { disabled: !media }),
      item('Copy video frame', 'copy-frame', { disabled: !frame }),
      item('Copy video address', 'copy-address', { disabled: !media }),
      item('Picture in picture', 'pip', { disabled: !supportsPip(video) }),
      item('Cast…', 'cast', { disabled: true }),
      separator(),
      item('Inspect', 'inspect'),
    ];
  }

  function linkItems(link) {
    return [
      item('Open link in new tab', 'open-link', { disabled: !webUrl(link) }),
      item('Copy link address', 'copy-link', { disabled: !link }),
      separator(),
      item('Inspect', 'inspect'),
    ];
  }

  function showMenu(event, video, link) {
    attachHost();
    closeMenu();
    activeVideo = video;
    activeLink = link;
    menu.replaceChildren(...(video ? videoItems(video) : linkItems(link)));
    menu.classList.add('open');
    menu.style.left = '0px';
    menu.style.top = '0px';
    const rect = menu.getBoundingClientRect();
    const width = rect.width || 224;
    const height = rect.height || 300;
    const x = Number.isFinite(event.clientX) ? event.clientX : 8;
    const y = Number.isFinite(event.clientY) ? event.clientY : 8;
    menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - height - 8))}px`;
  }

  function onContextMenu(event) {
    closeMenu();
    const video = videoFromEvent(event);
    const link = linkFromEvent(event);
    if (!video && !link) return;
    event.preventDefault();
    event.stopPropagation();
    showMenu(event, video, link);
  }

  function onClick(event) {
    if (event.button !== 0 || (!event.ctrlKey && !event.metaKey)) return;
    const link = linkFromEvent(event);
    if (!link) return;
    event.preventDefault();
    event.stopPropagation();
    openLink(link);
  }

  function onAuxClick(event) {
    if (event.button !== 1) return;
    const link = linkFromEvent(event);
    if (!link) return;
    event.preventDefault();
    event.stopPropagation();
    openLink(link);
  }

  function onWheel(event) {
    if ((!event.ctrlKey && !event.metaKey) || !event.deltaY) return;
    event.preventDefault();
    event.stopPropagation();
    nativeAction('zoom', { deltaY: event.deltaY }, true);
  }

  function onKeyDown(event) {
    if (event.key === 'Escape' && menu.classList.contains('open')) {
      event.preventDefault();
      closeMenu();
      return;
    }
    if (event.key !== 'F11' && event.code !== 'F11') return;
    event.preventDefault();
    event.stopPropagation();
    nativeAction('fullscreen', {}, true);
  }

  async function togglePip(video) {
    if (!video) throw new Error('Видео не найдено');
    const doc = video.ownerDocument;
    const pipElement = doc.pictureInPictureElement;
    if (pipElement === video) {
      if (typeof doc.exitPictureInPicture !== 'function') throw new Error('Picture-in-picture не поддерживается');
      await doc.exitPictureInPicture();
      return;
    }
    // If another video owns PiP, leave it alone here and let the requested
    // video's native request switch presentations. In particular, never exit
    // a different player merely because this menu was opened on another one.
    if (video.webkitPresentationMode === 'picture-in-picture' && typeof video.webkitSetPresentationMode === 'function') {
      video.webkitSetPresentationMode('inline');
      return;
    }
    if (!hasFrame(video)) throw new Error('Видео еще не загружено для picture-in-picture');
    if (video.disablePictureInPicture) throw new Error('Сайт отключил picture-in-picture для этого видео');
    if (typeof video.requestPictureInPicture === 'function') {
      await video.requestPictureInPicture();
      return;
    }
    if (typeof video.webkitSetPresentationMode === 'function'
      && (typeof video.webkitSupportsPresentationMode !== 'function'
        || video.webkitSupportsPresentationMode('picture-in-picture'))) {
      video.webkitSetPresentationMode('picture-in-picture');
      return;
    }
    throw new Error('Picture-in-picture не поддерживается этим WebView');
  }

  let lastPipState = null;
  function reportPipState() {
    let active = false;
    try {
      active = Boolean(document.pictureInPictureElement);
      if (!active) {
        for (const video of document.querySelectorAll('video')) {
          if (video.webkitPresentationMode === 'picture-in-picture') {
            active = true;
            break;
          }
        }
      }
    } catch {
      return;
    }
    if (active === lastPipState) return;
    lastPipState = active;
    nativeAction('pip-state', { active });
  }
  document.addEventListener('enterpictureinpicture', reportPipState, true);
  document.addEventListener('leavepictureinpicture', reportPipState, true);
  document.addEventListener('webkitpresentationmodechanged', reportPipState, true);

  function viewFor(video) {
    return video.ownerDocument.defaultView || window;
  }

  async function copyText(value, video) {
    if (!value) throw new Error('Адрес не найден');
    const view = video ? viewFor(video) : window;
    if (view.navigator.clipboard && typeof view.navigator.clipboard.writeText === 'function') {
      await view.navigator.clipboard.writeText(value);
      return;
    }
    const doc = video ? video.ownerDocument : document;
    const field = doc.createElement('textarea');
    field.value = value;
    field.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    (doc.body || doc.documentElement).appendChild(field);
    field.select();
    const copied = typeof doc.execCommand === 'function' && doc.execCommand('copy');
    field.remove();
    if (!copied) throw new Error('Не удалось скопировать адрес');
  }

  function frameBlob(video) {
    if (!hasFrame(video)) return Promise.reject(new Error('Видео еще не заготовлено'));
    const doc = video.ownerDocument;
    const canvas = doc.createElement('canvas');
    canvas.width = Math.max(1, video.videoWidth);
    canvas.height = Math.max(1, video.videoHeight);
    const context = canvas.getContext('2d');
    if (!context) return Promise.reject(new Error('Не удалось получить кадр видео'));
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Не удалось получить кадр видео')), 'image/png');
    });
  }

  function downloadBlob(blob, filename, video) {
    const view = video ? viewFor(video) : window;
    const url = view.URL.createObjectURL(blob);
    const doc = video ? video.ownerDocument : document;
    const anchor = doc.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = 'none';
    (doc.body || doc.documentElement).appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => view.URL.revokeObjectURL(url), 1000);
  }

  async function saveFrame(video) {
    const blob = await frameBlob(video);
    downloadBlob(blob, 'neogara-frame.png', video);
  }

  async function copyFrame(video) {
    const blob = await frameBlob(video);
    const view = viewFor(video);
    if (!view.navigator.clipboard || typeof view.navigator.clipboard.write !== 'function' || typeof view.ClipboardItem !== 'function') {
      throw new Error('Копирование кадра не поддерживается этим WebView');
    }
    const data = new view.ClipboardItem({ 'image/png': blob });
    await view.navigator.clipboard.write([data]);
  }

  function videoFilename(video) {
    const value = mediaUrl(video);
    try {
      const name = decodeURIComponent(new URL(value).pathname.split('/').pop());
      return (name || 'neogara-video').replace(/[^a-zA-Z0-9_.-]/g, '_');
    } catch {
      return 'neogara-video';
    }
  }

  async function saveVideo(video) {
    const value = mediaUrl(video);
    if (!value) throw new Error('Адрес видео не найден');
    const view = viewFor(video);
    const response = await view.fetch(value, { credentials: 'include' });
    if (!response.ok) throw new Error('Не удалось сохранить видео');
    downloadBlob(await response.blob(), videoFilename(video), video);
  }

  async function runAction(action, video, link) {
    switch (action) {
      case 'loop': if (video) video.loop = !video.loop; break;
      case 'controls': if (video) video.controls = true; break;
      case 'open-video': openLink(mediaUrl(video)); break;
      case 'open-link': openLink(link); break;
      case 'copy-address': await copyText(mediaUrl(video), video); break;
      case 'copy-link': await copyText(link, null); break;
      case 'pip':
        await togglePip(video);
        reportPipState();
        break;
      case 'save-frame': await saveFrame(video); break;
      case 'save-video': await saveVideo(video); break;
      case 'copy-frame': await copyFrame(video); break;
      case 'inspect': nativeAction('inspect', {}); break;
      case 'cast': notify('Cast не поддерживается в Neogara'); break;
      default: notify('Действие недоступно');
    }
  }

  menu.addEventListener('click', (event) => {
    const button = event.target && typeof event.target.closest === 'function'
      ? event.target.closest('button[data-action]')
      : null;
    if (!button || button.disabled) return;
    event.preventDefault();
    event.stopPropagation();
    const action = button.dataset.action;
    const video = activeVideo;
    const link = activeLink;
    closeMenu();
    void runAction(action, video, link).catch((error) => {
      notify(error instanceof Error ? error.message : 'Действие не удалось');
    });
  });

  document.addEventListener('contextmenu', onContextMenu, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('auxclick', onAuxClick, true);
  document.addEventListener('wheel', onWheel, { capture: true, passive: false });
  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('click', (event) => {
    if (!menu.classList.contains('open')) return;
    if (!pathFor(event).includes(host)) closeMenu();
  }, true);
  document.addEventListener('scroll', closeMenu, true);
  window.addEventListener('resize', closeMenu);
  window.addEventListener('blur', closeMenu);

  // Keep the closed shadow host attached if a site replaces the document's
  // top-level children. The observer does not inspect or modify page content.
  if (typeof MutationObserver === 'function' && document.documentElement) {
    const observer = new MutationObserver(() => {
      attachHost();
      observeHostParent();
    });
    const observeHostParent = () => {
      observer.observe(document.documentElement, { childList: true });
      if (document.body) observer.observe(document.body, { childList: true });
    };
    observeHostParent();
    window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
  }
})();
