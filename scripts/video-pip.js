/*
 * Neogara video PiP helper. This file is evaluated inside a guest page, never
 * in Neogara's own React document. It only toggles the page's real video;
 * native window reparenting is deliberately not part of this implementation.
 */
(() => {
  // Electron's context-menu action wraps this script in a function parameter.
  // Keeping the option optional preserves the ordinary toolbar invocation and
  // makes direct evaluation of this file useful in tests and other shells.
  const requested = typeof neogaraPipTarget === 'object' && neogaraPipTarget
    ? neogaraPipTarget
    : null;
  const roots = [];
  const visited = new Set();

  function visit(root) {
    if (!root || visited.has(root)) return;
    visited.add(root);
    roots.push(root);
    let elements;
    try {
      elements = root.querySelectorAll('*');
    } catch {
      return;
    }
    for (const element of elements) {
      if (element.shadowRoot) visit(element.shadowRoot);
      if (element.tagName === 'IFRAME') {
        try {
          // Accessing contentDocument is the same-origin check. Cross-origin
          // frames are intentionally skipped rather than inspected in part.
          if (element.contentDocument) visit(element.contentDocument);
        } catch {
          // Cross-origin frames cannot be inspected from the top document.
        }
      }
    }
  }

  visit(document);

  const videos = [];
  for (const root of roots) {
    let candidates;
    try {
      candidates = root.querySelectorAll('video');
    } catch {
      continue;
    }
    for (const video of candidates) videos.push({ video, root });
  }

  function documentFor(root) {
    return root.nodeType === 9 ? root : root.ownerDocument || document;
  }

  function isActive(root, video) {
    const doc = documentFor(root);
    try {
      // Chromium exposes this property on both Document and ShadowRoot. Check
      // identity: one document can have a PiP element belonging to another
      // video, which must not make this video look active.
      if (root.pictureInPictureElement === video || doc.pictureInPictureElement === video) return true;
    } catch {
      // A frame may have navigated away during inspection.
    }
    return video.webkitPresentationMode === 'picture-in-picture';
  }

  function activeItem() {
    const known = videos.find(({ video, root }) => isActive(root, video));
    if (known) return known;
    // A video can be removed from the DOM while PiP is still open, or live in
    // a closed shadow root which cannot be traversed. The document API can
    // still exit that presentation even though no video item was collected.
    for (const root of roots) {
      const doc = documentFor(root);
      try {
        const element = root.pictureInPictureElement || doc.pictureInPictureElement;
        if (element) return { video: element, root: doc };
      } catch {
        // Ignore a frame which disappeared during inspection.
      }
    }
    return null;
  }

  function usable({ video }) {
    return Boolean(
      video
      && !video.disablePictureInPicture
      && video.readyState >= 1
      && (video.videoWidth > 0 || video.videoHeight > 0),
    );
  }

  function score(item) {
    const { video } = item;
    let area = 0;
    try {
      const rect = video.getBoundingClientRect();
      area = rect.width * rect.height;
    } catch {
      // A detached video can still be the best available playback target.
    }
    return (video.paused ? 0 : 1000000000) + area + video.videoWidth * video.videoHeight;
  }

  function matchesRequest(item) {
    if (!requested) return false;
    const { video } = item;
    const source = typeof requested.source === 'string' ? requested.source : '';
    if (source && (video.currentSrc === source || video.src === source)) return true;
    const x = Number.isFinite(requested.x) ? requested.x : null;
    const y = Number.isFinite(requested.y) ? requested.y : null;
    if (x === null || y === null) return false;
    try {
      const rect = video.getBoundingClientRect();
      return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    } catch {
      return false;
    }
  }

  function chooseVideo() {
    const candidates = requested ? videos.filter(matchesRequest) : videos;
    return candidates.filter(usable).sort((left, right) => score(right) - score(left))[0] || null;
  }

  function noVideoError() {
    if (requested) return 'Видео из контекстного меню больше недоступно';
    if (videos.some(({ video }) => video.disablePictureInPicture)) {
      return 'Сайт отключил picture-in-picture для этого видео';
    }
    if (videos.some(({ video }) => video.readyState < 1)) {
      return 'Видео еще не загружено. Дождитесь начала воспроизведения';
    }
    return 'На странице не найдено доступное видео';
  }

  function errorText(error) {
    switch (error && error.name) {
      case 'NotAllowedError':
        return 'Picture-in-picture требует взаимодействия со страницей. Нажмите кнопку еще раз';
      case 'NotSupportedError':
        return 'Picture-in-picture не поддерживается этим WebView';
      case 'InvalidStateError':
        return 'Видео еще не готово для picture-in-picture';
      case 'SecurityError':
        return 'Сайт запретил picture-in-picture для этого видео';
      default:
        return 'Не удалось изменить picture-in-picture';
    }
  }

  function failure(error, message) {
    return { ok: false, active: false, error: message || errorText(error) };
  }

  function success(active) {
    return { ok: true, active: Boolean(active) };
  }

  function settle(operation, root, video, expected) {
    return Promise.resolve(operation)
      .then(() => {
        // A resolved request is not enough on all webviews: inspect the actual
        // document/shadow-root presentation state before reporting success.
        const active = isActive(root, video);
        if (active !== expected) {
          return failure({ name: expected ? 'NotSupportedError' : 'InvalidStateError' });
        }
        return success(active);
      })
      .catch(failure);
  }

  const requestedItem = requested ? videos.find(matchesRequest) || null : null;
  const active = activeItem();
  const shouldExitActive = active && (!requested || (requestedItem && active.video === requestedItem.video));
  if (shouldExitActive) {
    const root = active.root;
    const doc = documentFor(root);
    const video = active.video;
    try {
      const element = root.pictureInPictureElement || doc.pictureInPictureElement;
      const exit = typeof root.exitPictureInPicture === 'function'
        ? root.exitPictureInPicture.bind(root)
        : typeof doc.exitPictureInPicture === 'function'
          ? doc.exitPictureInPicture.bind(doc)
          : null;
      if (element && exit) return settle(exit(), root, video, false);
      if (video.webkitPresentationMode === 'picture-in-picture'
        && typeof video.webkitSetPresentationMode === 'function') {
        video.webkitSetPresentationMode('inline');
        return settle(Promise.resolve(), root, video, false);
      }
      return failure({ name: 'NotSupportedError' });
    } catch (error) {
      return failure(error);
    }
  }

  const item = chooseVideo();
  if (!item) return failure({ name: 'NotSupportedError' }, noVideoError());
  const root = item.root;
  const doc = documentFor(root);
  const video = item.video;
  try {
    const enabled = typeof root.pictureInPictureEnabled === 'boolean'
      ? root.pictureInPictureEnabled
      : doc.pictureInPictureEnabled;
    if (typeof video.requestPictureInPicture === 'function' && enabled !== false) {
      return settle(video.requestPictureInPicture(), root, video, true);
    }
    if (typeof video.webkitSetPresentationMode === 'function'
      && (typeof video.webkitSupportsPresentationMode !== 'function'
        || video.webkitSupportsPresentationMode('picture-in-picture'))) {
      video.webkitSetPresentationMode('picture-in-picture');
      return settle(Promise.resolve(), root, video, true);
    }
  } catch (error) {
    return failure(error);
  }
  return failure({ name: 'NotSupportedError' });
})()
