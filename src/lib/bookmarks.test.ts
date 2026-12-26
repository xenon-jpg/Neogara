import { describe, expect, it } from 'vitest';
import { mergeBookmarkImport, parseBookmarkImport, parseNetscapeBookmarks, serializeBookmarks, serializeBookmarksHtml } from './bookmarks';
import type { Bookmark, BookmarkFolder } from '../types';

const folder: BookmarkFolder = { id: 'folder-1', name: 'Работа', createdAt: 1 };
const bookmark: Bookmark = { id: 'bookmark-1', title: 'Example', url: 'https://example.com/', createdAt: 2, folderId: folder.id };

describe('bookmark import and export', () => {
  it('round-trips Neogara JSON with folders', () => {
    const parsed = parseBookmarkImport(serializeBookmarks([bookmark], [folder], '2026-01-01T00:00:00.000Z'));
    expect(parsed.folders).toEqual([folder]);
    expect(parsed.bookmarks).toEqual([bookmark]);
  });

  it('imports Netscape HTML and keeps folder membership', () => {
    const parsed = parseNetscapeBookmarks('<DL><p><DT><H3>Work</H3><DL><p><DT><A HREF="https://example.com/">Example &amp; Co</A></DL><p></DL><p>');
    expect(parsed.folders[0].name).toBe('Work');
    expect(parsed.bookmarks[0]).toMatchObject({ title: 'Example & Co', url: 'https://example.com/' });
    expect(parsed.bookmarks[0].folderId).toBe(parsed.folders[0].id);
  });

  it('exports portable HTML', () => {
    const html = serializeBookmarksHtml([bookmark], [folder]);
    expect(html).toContain('NETSCAPE-Bookmarks-File');
    expect(html).toContain('HREF="https://example.com/"');
    expect(html).toContain(folder.name);
  });

  it('merges folders and skips duplicate URLs', () => {
    const imported = parseBookmarkImport(serializeBookmarks([
      bookmark,
      { ...bookmark, id: 'other', url: 'https://other.example/' },
    ], [folder]));
    const result = mergeBookmarkImport([bookmark], [folder], imported);
    expect(result.added).toBe(1);
    expect(result.bookmarks).toHaveLength(2);
    expect(result.folders).toHaveLength(1);
    expect(result.bookmarks[1].folderId).toBe(folder.id);
  });

  it('rejects malformed JSON and unsafe URLs', () => {
    expect(() => parseBookmarkImport('{broken')).toThrow();
    const parsed = parseBookmarkImport(JSON.stringify([{ title: 'bad', url: 'javascript:alert(1)' }]));
    expect(parsed.bookmarks).toHaveLength(0);
  });
});
