import type { NeogaraTabEvent, NeogaraViewId } from '../types';

/**
 * Synchronous facade used by App's existing navigation controls. Rust remains
 * the source of truth; events update this small cache between native commands.
 */
export class TauriWebviewHandle {
  readonly label: string;
  private url: string;
  private title: string;
  private backAvailable = false;
  private forwardAvailable = false;
  private readonly getBridge: () => NonNullable<Window['neogara']> | undefined;

  constructor(
    label: string,
    url: string,
    title: string,
    getBridge: () => NonNullable<Window['neogara']> | undefined,
  ) {
    this.label = label;
    this.url = url;
    this.title = title;
    this.getBridge = getBridge;
  }

  getURL(): string {
    return this.url;
  }

  getTitle(): string {
    return this.title;
  }

  getWebContentsId(): NeogaraViewId {
    return this.label;
  }

  canGoBack(): boolean {
    return this.backAvailable;
  }

  canGoForward(): boolean {
    return this.forwardAvailable;
  }

  setURL(url: string): void {
    this.url = url;
  }

  applyEvent(event: NeogaraTabEvent): void {
    if (event.webContentsId !== this.label) return;
    if (event.url) this.url = event.url;
    if (event.title) this.title = event.title;
    if (typeof event.canGoBack === 'boolean') this.backAvailable = event.canGoBack;
    if (typeof event.canGoForward === 'boolean') this.forwardAvailable = event.canGoForward;
  }

  goBack(): void {
    void this.getBridge()?.goBackWebview?.(this.label).catch(() => {});
  }

  goForward(): void {
    void this.getBridge()?.goForwardWebview?.(this.label).catch(() => {});
  }

  reload(): void {
    void this.getBridge()?.reloadWebview?.(this.label).catch(() => {});
  }
}
