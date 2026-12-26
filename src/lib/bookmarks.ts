import { isWebUrl, makeId } from './browser';
import type { Bookmark, BookmarkFolder } from '../types';

export interface BookmarkImportResult {
  bookmarks: Bookmark[];
  folders: BookmarkFolder[];
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function timestamp(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : Date.now();
}

export function normalizeBookmarkFolders(value: unknown): BookmarkFolder[] {
  if (!Array.isArray(value)) return [];
  const result: BookmarkFolder[] = [];
  const ids = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<BookmarkFolder>;
    const name = text(candidate.name).trim();
    if (!name) continue;
    let id = text(candidate.id).trim() || makeId();
    if (ids.has(id)) id = makeId();
    ids.add(id);
    result.push({ id, name, createdAt: timestamp(candidate.createdAt) });
  }
  return result;
}

export function normalizeBookmarks(value: unknown): Bookmark[] {
  const source = Array.isArray(value)
    ? value
    : value && typeof value === 'object' && Array.isArray((value as { bookmarks?: unknown }).bookmarks)
      ? (value as { bookmarks: unknown[] }).bookmarks
      : [];
  const result: Bookmark[] = [];
  const ids = new Set<string>();
  for (const item of source) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<Bookmark>;
    const url = text(candidate.url).trim();
    if (!isWebUrl(url)) continue;
    let id = text(candidate.id).trim() || makeId();
    if (ids.has(id)) id = makeId();
    ids.add(id);
    result.push({
      id,
      title: text(candidate.title).trim() || url,
      url,
      createdAt: timestamp(candidate.createdAt),
      ...(text(candidate.folderId) ? { folderId: text(candidate.folderId) } : {}),
    });
  }
  return result;
}

function decodeHtml(value: string): string {
  const named: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === '#') {
      const hexadecimal = entity[1]?.toLowerCase() === 'x';
      const code = Number.parseInt(entity.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return named[entity.toLowerCase()] ?? match;
  });
}

function stripTags(value: string): string {
  return decodeHtml(value.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/** Parses the Netscape bookmark format used by Chrome, Firefox and Safari. */
export function parseNetscapeBookmarks(source: string): BookmarkImportResult {
  const folders: BookmarkFolder[] = [];
  const bookmarks: Bookmark[] = [];
  const folderStack: string[] = [];
  let pendingFolder = '';
  const tokens = /<DL\b[^>]*>|<\/DL\s*>|<H3\b[^>]*>([\s\S]*?)<\/H3\s*>|<A\b([^>]*)>([\s\S]*?)<\/A\s*>/gi;
  let match: RegExpExecArray | null;
  while ((match = tokens.exec(source))) {
    const token = match[0];
    if (/^<DL\b/i.test(token)) {
      if (pendingFolder) {
        const folder: BookmarkFolder = { id: makeId(), name: pendingFolder, createdAt: Date.now() };
        folders.push(folder);
        folderStack.push(folder.id);
        pendingFolder = '';
      }
      continue;
    }
    if (/^<\/DL/i.test(token)) {
      folderStack.pop();
      continue;
    }
    if (/^<H3\b/i.test(token)) {
      pendingFolder = stripTags(match[1] || '');
      continue;
    }
    const attributes = match[2] || '';
    const href = attributes.match(/\bHREF\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const url = decodeHtml(href?.[1] || href?.[2] || href?.[3] || '').trim();
    if (!isWebUrl(url)) continue;
    bookmarks.push({
      id: makeId(),
      title: stripTags(match[3] || '') || url,
      url,
      createdAt: Date.now(),
      ...(folderStack.length ? { folderId: folderStack[folderStack.length - 1] } : {}),
    });
  }
  return { bookmarks, folders };
}

export function parseBookmarkImport(source: string): BookmarkImportResult {
  const value = source.trim();
  if (!value) throw new Error('Файл пуст');
  if (value.startsWith('{') || value.startsWith('[')) {
    let data: unknown;
    try {
      data = JSON.parse(value);
    } catch {
      throw new Error('Не удалось прочитать JSON');
    }
    return {
      bookmarks: normalizeBookmarks(data),
      folders: normalizeBookmarkFolders(data && typeof data === 'object' && !Array.isArray(data) ? (data as { folders?: unknown }).folders : []),
    };
  }
  return parseNetscapeBookmarks(source);
}

export function serializeBookmarks(bookmarks: Bookmark[], folders: BookmarkFolder[], exportedAt = new Date().toISOString()): string {
  return JSON.stringify({ version: 1, exportedAt, folders, bookmarks }, null, 2);
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Exports a portable Netscape file that can be imported by other browsers. */
export function serializeBookmarksHtml(bookmarks: Bookmark[], folders: BookmarkFolder[]): string {
  const rows: string[] = ['<!DOCTYPE NETSCAPE-Bookmarks-File>', '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">', '<TITLE>Neogara Bookmarks</TITLE>', '<H1>Neogara Bookmarks</H1>', '<DL><p>'];
  const folderIds = new Set(folders.map((folder) => folder.id));
  for (const folder of folders) {
    rows.push(`    <DT><H3>${escapeHtml(folder.name)}</H3>`, '    <DL><p>');
    for (const bookmark of bookmarks.filter((item) => item.folderId === folder.id)) {
      rows.push(`        <DT><A HREF="${escapeHtml(bookmark.url)}">${escapeHtml(bookmark.title || bookmark.url)}</A>`);
    }
    rows.push('    </DL><p>');
  }
  for (const bookmark of bookmarks.filter((item) => !item.folderId || !folderIds.has(item.folderId))) {
    rows.push(`    <DT><A HREF="${escapeHtml(bookmark.url)}">${escapeHtml(bookmark.title || bookmark.url)}</A>`);
  }
  rows.push('</DL><p>');
  return rows.join('\n');
}

export function mergeBookmarkImport(
  currentBookmarks: Bookmark[],
  currentFolders: BookmarkFolder[],
  imported: BookmarkImportResult,
): { bookmarks: Bookmark[]; folders: BookmarkFolder[]; added: number } {
  const folders = normalizeBookmarkFolders(currentFolders);
  const folderIds = new Map<string, string>();
  const names = new Map(folders.map((folder) => [folder.name.toLocaleLowerCase(), folder.id]));
  for (const folder of imported.folders) {
    const existingId = names.get(folder.name.toLocaleLowerCase());
    if (existingId) {
      folderIds.set(folder.id, existingId);
      continue;
    }
    const next: BookmarkFolder = { ...folder, id: makeId(), createdAt: Date.now() };
    folders.push(next);
    names.set(next.name.toLocaleLowerCase(), next.id);
    folderIds.set(folder.id, next.id);
  }

  const bookmarks = normalizeBookmarks(currentBookmarks);
  const urls = new Set(bookmarks.map((bookmark) => bookmark.url));
  let added = 0;
  for (const bookmark of imported.bookmarks) {
    if (urls.has(bookmark.url)) continue;
    const folderId = bookmark.folderId ? folderIds.get(bookmark.folderId) : undefined;
    bookmarks.push({ ...bookmark, id: makeId(), createdAt: Date.now(), ...(folderId ? { folderId } : {}) });
    urls.add(bookmark.url);
    added += 1;
  }
  return { bookmarks, folders, added };
}
