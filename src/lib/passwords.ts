import { hostname, makeId } from './browser';
import type { PasswordEntry } from '../types';

/** Fields a user (or another browser's CSV export) provides for one login. */
export interface PasswordDraft {
  url: string;
  username: string;
  password: string;
  note?: string;
}

export interface PasswordImportResult {
  passwords: PasswordEntry[];
  added: number;
  updated: number;
  skipped: number;
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function timestamp(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : Date.now();
}

/** Validates restored password records the same way bookmarks/history do. */
export function normalizePasswords(value: unknown): PasswordEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: PasswordEntry[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.id !== 'string' || !entry.id) continue;
    if (typeof entry.url !== 'string' || !entry.url.trim()) continue;
    if (typeof entry.password !== 'string') continue;
    entries.push({
      id: entry.id,
      url: entry.url.trim(),
      username: text(entry.username),
      password: entry.password,
      note: text(entry.note),
      createdAt: timestamp(entry.createdAt),
      updatedAt: timestamp(entry.updatedAt),
    });
  }
  return entries;
}

const URL_KEYS = ['url', 'origin', 'login_uri', 'site', 'website', 'адрес'];
const USERNAME_KEYS = ['username', 'user', 'login', 'login_name', 'логин', 'имя пользователя'];
const PASSWORD_KEYS = ['password', 'пароль'];
const NOTE_KEYS = ['note', 'notes', 'комментарий', 'заметка'];

function findColumn(header: string[], candidates: string[]): number {
  return header.findIndex((name) => candidates.includes(name));
}

/** Minimal RFC 4180-style CSV reader: quotes, doubled quotes, CRLF, BOM. */
function parseCsvRows(source: string): string[][] {
  const src = source.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else {
      field += ch;
    }
  }
  if (inQuotes || field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ''));
}

/**
 * Parses a passwords CSV exported by Chrome, Edge, Firefox or a generic
 * password manager. Columns are located by header name, so column order
 * and extra browser-specific fields (Firefox guid/timeCreated, …) are
 * ignored. Rows without a URL, or without both username and password,
 * are skipped — a slightly malformed export shouldn't lose good rows.
 */
export function parsePasswordCsv(source: string): PasswordDraft[] {
  const rows = parseCsvRows(source);
  if (rows.length === 0) throw new Error('Файл пустой — нечего импортировать');
  const header = rows[0].map((name) => name.trim().toLowerCase().replace(/^"|"$/g, ''));
  const urlCol = findColumn(header, URL_KEYS);
  const usernameCol = findColumn(header, USERNAME_KEYS);
  const passwordCol = findColumn(header, PASSWORD_KEYS);
  if (urlCol < 0 || usernameCol < 0 || passwordCol < 0) {
    throw new Error('Не найдены колонки url, username и password. Поддерживаются CSV из Chrome, Edge и Firefox.');
  }
  const noteCol = findColumn(header, NOTE_KEYS);
  const drafts: PasswordDraft[] = [];
  for (const row of rows.slice(1)) {
    const url = (row[urlCol] ?? '').trim();
    const username = (row[usernameCol] ?? '').trim();
    const password = row[passwordCol] ?? '';
    if (!url || (!username && !password)) continue;
    // The name column (Chrome) is just the hostname — derivable from the
    // URL, so it is not stored as a note.
    const note = noteCol >= 0 ? (row[noteCol] ?? '').trim() : '';
    drafts.push({ url, username, password, note });
  }
  return drafts;
}

function csvField(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Serializes to the Chrome/Edge CSV layout: name,url,username,password,note. */
export function serializePasswordsCsv(entries: PasswordEntry[]): string {
  const lines = ['name,url,username,password,note'];
  for (const entry of entries) {
    const name = hostname(entry.url) || entry.url;
    lines.push([name, entry.url, entry.username, entry.password, entry.note].map(csvField).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

function entryKey(url: string, username: string): string {
  return `${url.trim().replace(/\/+$/, '')}|${username.trim()}`;
}

/**
 * Merges imported drafts into the vault: the same site + username updates
 * the stored password instead of duplicating the login.
 */
export function mergePasswordImport(current: PasswordEntry[], imported: PasswordDraft[]): PasswordImportResult {
  const passwords = normalizePasswords(current);
  const byKey = new Map(passwords.map((entry) => [entryKey(entry.url, entry.username), entry]));
  const now = Date.now();
  let added = 0;
  let updated = 0;
  let skipped = 0;
  for (const draft of imported) {
    const url = draft.url.trim();
    const username = draft.username.trim();
    if (!url || (!username && !draft.password)) { skipped++; continue; }
    const existing = byKey.get(entryKey(url, username));
    if (existing) {
      if (existing.password === draft.password && !draft.note) { skipped++; continue; }
      existing.password = draft.password;
      if (draft.note) existing.note = draft.note;
      existing.updatedAt = now;
      updated++;
      continue;
    }
    const entry: PasswordEntry = {
      id: makeId(),
      url,
      username,
      password: draft.password,
      note: draft.note ?? '',
      createdAt: now,
      updatedAt: now,
    };
    passwords.push(entry);
    byKey.set(entryKey(url, username), entry);
    added++;
  }
  passwords.sort((a, b) => a.url.localeCompare(b.url) || a.username.localeCompare(b.username));
  return { passwords, added, updated, skipped };
}
