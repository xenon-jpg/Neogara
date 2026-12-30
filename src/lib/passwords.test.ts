import { describe, expect, it } from 'vitest';
import {
  mergePasswordImport,
  normalizePasswords,
  parsePasswordCsv,
  serializePasswordsCsv,
} from './passwords';
import type { PasswordEntry } from '../types';

const existing: PasswordEntry[] = [
  {
    id: 'p1',
    url: 'https://example.com/login',
    username: 'alice',
    password: 'old-secret',
    note: '',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
];

describe('parsePasswordCsv', () => {
  it('parses a Chrome/Edge export', () => {
    const csv = [
      'name,url,username,password,note',
      'Example,https://example.com/login,alice,new-secret,',
      'Bank,https://bank.example/auth,bob,hunter2,main account',
    ].join('\r\n');
    expect(parsePasswordCsv(csv)).toEqual([
      { url: 'https://example.com/login', username: 'alice', password: 'new-secret', note: '' },
      { url: 'https://bank.example/auth', username: 'bob', password: 'hunter2', note: 'main account' },
    ]);
  });

  it('parses a Firefox export with quoted fields and extra columns', () => {
    const csv = [
      '"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"',
      '"https://example.com/login","alice","s3cr3t,with,commas","","https://example.com","{abc}","1700000000000000","0","0"',
    ].join('\n');
    expect(parsePasswordCsv(csv)).toEqual([
      { url: 'https://example.com/login', username: 'alice', password: 's3cr3t,with,commas', note: '' },
    ]);
  });

  it('unescapes doubled quotes and keeps newlines inside quoted fields', () => {
    const csv = 'name,url,username,password,note\r\n"Ex","https://e.example","u","pa""ss\nword","n1"';
    const [draft] = parsePasswordCsv(csv);
    expect(draft.password).toBe('pa"ss\nword');
    expect(draft.note).toBe('n1');
  });

  it('skips rows without a URL or login, and tolerates a BOM', () => {
    const csv = '\uFEFFurl,username,password\n,alice,x\nhttps://ok.example,,onlypass\nhttps://ok2.example,u2,';
    expect(parsePasswordCsv(csv)).toEqual([
      { url: 'https://ok.example', username: '', password: 'onlypass', note: '' },
      { url: 'https://ok2.example', username: 'u2', password: '', note: '' },
    ]);
  });

  it('throws a helpful error when required columns are missing', () => {
    expect(() => parsePasswordCsv('a,b,c\n1,2,3')).toThrow(/url, username и password/);
    expect(() => parsePasswordCsv('')).toThrow(/пустой/);
  });
});

describe('serializePasswordsCsv', () => {
  it('round-trips through the parser (Chrome layout)', () => {
    const entries: PasswordEntry[] = [
      { ...existing[0], password: 'pa"ss,word' },
      {
        id: 'p2', url: 'https://bank.example/auth', username: 'bob', password: 'hunter2',
        note: 'main account', createdAt: 1700000000000, updatedAt: 1700000000000,
      },
    ];
    const csv = serializePasswordsCsv(entries);
    expect(csv.split('\r\n')[0]).toBe('name,url,username,password,note');
    expect(parsePasswordCsv(csv)).toEqual([
      { url: 'https://example.com/login', username: 'alice', password: 'pa"ss,word', note: '' },
      { url: 'https://bank.example/auth', username: 'bob', password: 'hunter2', note: 'main account' },
    ]);
  });
});

describe('mergePasswordImport', () => {
  it('adds new logins and updates changed passwords for the same site+user', () => {
    const result = mergePasswordImport(existing, [
      { url: 'https://example.com/login', username: 'alice', password: 'new-secret' },
      { url: 'https://bank.example/auth', username: 'bob', password: 'hunter2' },
      { url: 'https://example.com/login', username: 'alice', password: 'new-secret' },
    ]);
    expect(result.added).toBe(1);
    expect(result.updated).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.passwords).toHaveLength(2);
    const alice = result.passwords.find((entry) => entry.username === 'alice');
    expect(alice?.password).toBe('new-secret');
    expect(alice?.id).toBe('p1');
  });

  it('keeps logins with different usernames on the same site separate', () => {
    const result = mergePasswordImport(existing, [
      { url: 'https://example.com/login/', username: 'carol', password: 'pw' },
    ]);
    expect(result.added).toBe(1);
    expect(result.passwords).toHaveLength(2);
  });
});

describe('normalizePasswords', () => {
  it('drops malformed records and coerces optional fields', () => {
    const result = normalizePasswords([
      { id: 'a', url: ' https://x.example ', password: 'pw' },
      { id: 'b', url: 'https://y.example' },
      'junk',
      { url: 'https://z.example', password: 'pw' },
      null,
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ id: 'a', url: 'https://x.example', username: '', note: '' });
  });

  it('returns an empty list for non-array storage', () => {
    expect(normalizePasswords({ nope: true })).toEqual([]);
    expect(normalizePasswords(null)).toEqual([]);
  });
});
