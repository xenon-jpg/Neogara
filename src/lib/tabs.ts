import { makeId } from './browser';
import type { Tab, TabGroup } from '../types';

export const TAB_GROUP_COLORS = ['#9a8cff', '#67d7c1', '#f3c96b', '#ff8fa3', '#78b7ff'];

export function normalizeTabGroups(value: unknown): TabGroup[] {
  if (!Array.isArray(value)) return [];
  const result: TabGroup[] = [];
  const ids = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<TabGroup>;
    const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
    if (!name) continue;
    let id = typeof candidate.id === 'string' && candidate.id ? candidate.id : makeId();
    if (ids.has(id)) id = makeId();
    ids.add(id);
    const color = typeof candidate.color === 'string' && /^#[\da-f]{6}$/i.test(candidate.color)
      ? candidate.color
      : TAB_GROUP_COLORS[result.length % TAB_GROUP_COLORS.length];
    result.push({ id, name, color });
  }
  return result;
}

/** Pinned tabs stay at the front without changing the underlying tab order. */
export function orderTabs(tabs: Tab[]): Tab[] {
  const pinned: Tab[] = [];
  const unpinned: Tab[] = [];
  for (const tab of tabs) (tab.pinned ? pinned : unpinned).push(tab);
  return [...pinned, ...unpinned];
}

/** Apply a native/UI patch without invalidating state for duplicate events. */
export function mergeTabPatch(tab: Tab, patch: Partial<Tab>): Tab {
  const keys = Object.keys(patch) as Array<keyof Tab>;
  if (keys.every((key) => Object.is(tab[key], patch[key]))) return tab;
  return { ...tab, ...patch };
}
