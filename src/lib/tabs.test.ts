import { describe, expect, it } from 'vitest';
import { mergeTabPatch, normalizeTabGroups, orderTabs } from './tabs';
import type { Tab } from '../types';

function tab(id: string, pinned = false): Tab {
  return { id, title: id, url: `https://${id}.example/`, pinned, loading: false, canGoBack: false, canGoForward: false, reloadToken: 0 };
}

describe('tab organization', () => {
  it('puts pinned tabs first without losing unpinned order', () => {
    const first = tab('first');
    const second = tab('second', true);
    const third = tab('third');
    expect(orderTabs([first, second, third]).map((item) => item.id)).toEqual([second.id, first.id, third.id]);
  });

  it('normalizes saved groups and colors', () => {
    expect(normalizeTabGroups([{ id: 'g', name: ' Work ', color: 'red' }, { name: 'Personal', color: '#67d7c1' }])).toMatchObject([
      { id: 'g', name: 'Work', color: '#9a8cff' },
      { name: 'Personal', color: '#67d7c1' },
    ]);
  });

  it('keeps the tab identity for duplicate native patches', () => {
    const current = tab('current');
    expect(mergeTabPatch(current, { loading: false, title: current.title })).toBe(current);
    expect(mergeTabPatch(current, {})).toBe(current);
  });

  it('creates a new tab only when a patch changes a value', () => {
    const current = tab('current');
    const updated = mergeTabPatch(current, { loading: true });
    expect(updated).not.toBe(current);
    expect(updated).toMatchObject({ id: current.id, loading: true, title: current.title });
  });
});
