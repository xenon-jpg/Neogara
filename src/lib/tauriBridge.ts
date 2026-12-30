import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type {
  NativeWebviewBounds,
  NativeWebviewRequest,
  NeogaraDownloadEvent,
  NeogaraOpenWindowEvent,
  NeogaraPictureInPictureEvent,
  NeogaraTabEvent,
  NeogaraZoomWheelEvent,
  NeogaraViewId,
  PictureInPictureResult,
  UpdatePolicy,
  UpdateState,
} from '../types';

type TauriWindow = Window & {
  __TAURI_INTERNALS__?: unknown;
};

type NativeEventName = 'tab' | 'openWindow' | 'download' | 'zoomWheel' | 'pictureInPicture' | 'update';
type Subscriber = (payload: any) => void;

/** Tauri exposes its internals before the React application is loaded. */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean((window as TauriWindow).__TAURI_INTERNALS__);
}

/**
 * Build the small compatibility bridge shared by the React UI and the Rust
 * backend. Native child webviews are created by Rust commands rather than by
 * the JavaScript Webview constructor: that constructor cannot attach the
 * navigation, download, and permission handlers used by Neogara.
 */
export function createTauriBridge(): NonNullable<Window['neogara']> {
  const subscribers = new Map<NativeEventName, Set<Subscriber>>();
  const queues = new Map<string, Promise<unknown>>();
  let listenersPromise: Promise<void> | null = null;

  const emitToSubscribers = (name: NativeEventName, payload: unknown) => {
    for (const subscriber of subscribers.get(name) || []) subscriber(payload);
  };

  const ensureListeners = (): Promise<void> => {
    if (!listenersPromise) {
      listenersPromise = Promise.all([
        listen<NeogaraTabEvent>('neogara:tab-event', (event) => emitToSubscribers('tab', event.payload)),
        listen<NeogaraOpenWindowEvent>('neogara:open-window', (event) => emitToSubscribers('openWindow', event.payload)),
        listen<NeogaraDownloadEvent>('neogara:download', (event) => emitToSubscribers('download', event.payload)),
        listen<NeogaraZoomWheelEvent>('neogara:zoom-wheel', (event) => emitToSubscribers('zoomWheel', event.payload)),
        listen<NeogaraPictureInPictureEvent>('neogara:pip-state', (event) => emitToSubscribers('pictureInPicture', event.payload)),
        listen<UpdateState>('update://state', (event) => emitToSubscribers('update', event.payload)),
      ]).then(() => undefined);
    }
    return listenersPromise;
  };

  const subscribe = <T>(name: NativeEventName, callback: (payload: T) => void): (() => void) => {
    let group = subscribers.get(name);
    if (!group) {
      group = new Set();
      subscribers.set(name, group);
    }
    group.add(callback as Subscriber);
    // Starting the listeners here also covers downloads and permission-related
    // events which can arrive before a particular tab component mounts.
    void ensureListeners().catch(() => {
      // The command which needs the events will surface the actual failure.
    });
    return () => {
      group?.delete(callback as Subscriber);
    };
  };

  // React StrictMode mounts effects twice in development. Serializing commands
  // per label makes create -> destroy -> create deterministic in that case and
  // prevents a resize from overtaking the initial native-webview creation.
  const runSerial = <T>(label: string, operation: () => Promise<T>): Promise<T> => {
    const previous = queues.get(label) || Promise.resolve();
    const next = previous.catch(() => undefined).then(operation);
    queues.set(label, next);
    void next.then(
      () => {
        if (queues.get(label) === next) queues.delete(label);
      },
      () => {
        if (queues.get(label) === next) queues.delete(label);
      },
    );
    return next;
  };

  const boundsArgs = (label: string, bounds: NativeWebviewBounds) => ({ label, ...bounds });

  return {
    platform: 'tauri',
    kind: 'tauri',
    nativeWebviews: true,
    minimize: () => invoke<void>('minimize_window'),
    maximize: () => invoke<void>('maximize_window'),
    close: () => invoke<void>('close_window'),
    toggleFullscreen: () => invoke<void>('toggle_fullscreen_window'),
    openExternal: (url) => invoke<void>('open_external', { url }),
    openDownloadsFolder: () => invoke<void>('open_downloads_folder'),
    saveTextFile: (filename, content) => invoke<boolean>('save_text_file', { filename, content }),
    createWebview: (request) => runSerial(request.label, async () => {
      // Do not let the first native navigation race the event listeners.
      await ensureListeners();
      await invoke<void>('create_browser_webview', { ...request });
    }),
    destroyWebview: (label) => runSerial(label, () => invoke<void>('destroy_browser_webview', { label })),
    setWebviewBounds: (label, bounds) => runSerial(label, () => invoke<void>('set_browser_webview_bounds', boundsArgs(label, bounds))),
    setWebviewActive: (label, active) => runSerial(label, () => invoke<void>('set_browser_webview_active', { label, active })),
    navigateWebview: (label, url) => runSerial(label, () => invoke<void>('navigate_browser_webview', { label, url })),
    reloadWebview: (label) => runSerial(label, () => invoke<void>('reload_browser_webview', { label })),
    goBackWebview: (label) => runSerial(label, () => invoke<void>('go_back_browser_webview', { label })),
    goForwardWebview: (label) => runSerial(label, () => invoke<void>('go_forward_browser_webview', { label })),
    setSitePermissions: (permissions) => invoke('set_site_permissions', { permissions }),
    setDefaultPermissions: (permissions) => invoke('set_default_permissions', { permissions }),
    getPermissionCapabilities: () => invoke('permission_capabilities'),
    setPageZoom: (factor) => invoke<void>('set_page_zoom', { factor }),
    setDownloadFolder: (folder) => invoke<string>('set_download_folder', { folder }),
    chooseDownloadFolder: () => invoke<string | null>('choose_download_folder'),
    clearBrowsingData: () => invoke<void>('clear_browsing_data'),
    clearIncognito: () => invoke<void>('clear_incognito'),
    getReaderContent: (id: NeogaraViewId) => {
      if (typeof id !== 'string') return Promise.reject(new Error('Tauri reader mode requires a native webview label'));
      return invoke('reader_content', { label: id });
    },
    togglePictureInPicture: (id) => {
      if (typeof id !== 'string') return Promise.reject(new Error('Tauri picture-in-picture requires a native webview label'));
      return invoke<PictureInPictureResult>('toggle_browser_picture_in_picture', { label: id });
    },
    onTabEvent: (callback) => subscribe<NeogaraTabEvent>('tab', callback),
    onOpenWindow: (callback) => subscribe<NeogaraOpenWindowEvent>('openWindow', callback),
    onDownload: (callback) => subscribe<NeogaraDownloadEvent>('download', callback),
    onZoomWheel: (callback) => subscribe<NeogaraZoomWheelEvent>('zoomWheel', callback),
    onPictureInPicture: (callback) => subscribe<NeogaraPictureInPictureEvent>('pictureInPicture', callback),
    onUpdateState: (callback) => subscribe<UpdateState>('update', callback),
    // Legacy alias kept for parity with the Electron preload bridge.
    onUpdateAvailable: (callback) => subscribe<UpdateState>('update', callback),
    setUpdatePolicy: (policy: UpdatePolicy) => invoke('set_update_policy', { policy }),
    checkForUpdatesNow: () => invoke<void>('check_for_updates_now'),
    downloadUpdate: () => invoke<boolean>('download_update'),
    applyUpdate: () => invoke<boolean>('apply_update'),
    // Tauri's high-level permission hook is synchronous. It can honour saved
    // allow/deny choices but cannot await a React confirmation dialog, so the
    // Electron-only asynchronous permission bridge is deliberately omitted.
  };
}

/** Install only in Tauri; an Electron preload bridge always takes precedence. */
export function installNativeBridge(): void {
  if (typeof window === 'undefined' || window.neogara || !isTauriRuntime()) return;
  window.neogara = createTauriBridge();
}
