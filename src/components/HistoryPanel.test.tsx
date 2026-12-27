// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HistoryPanel } from './Panels';
import type { HistoryEntry } from '../types';

const now = Date.now();
const today: HistoryEntry = { id: 'today', title: 'Сегодня страница', url: 'https://example.com/today', visitedAt: now };
const yesterday: HistoryEntry = { id: 'yesterday', title: 'Вчера страница', url: 'https://example.org/yesterday', visitedAt: now - 82_800_000 };

function renderPanel(overrides: Partial<Parameters<typeof HistoryPanel>[0]> = {}) {
  const props = {
    entries: [today, yesterday],
    bookmarkedUrls: new Set<string>(),
    onNavigate: vi.fn(),
    onOpenInNewTab: vi.fn(),
    onRemove: vi.fn(),
    onRemoveMany: vi.fn(),
    onToggleBookmark: vi.fn(),
    onClear: vi.fn(),
    ...overrides,
  };
  render(<HistoryPanel {...props} />);
  return props;
}

afterEach(() => cleanup());

describe('HistoryPanel', () => {
  it('groups entries by day with time and domain', () => {
    renderPanel();
    expect(screen.getByText(/Сегодня —/)).toBeTruthy();
    expect(screen.getByText(/Вчера —/)).toBeTruthy();
    expect(screen.getByText('Сегодня страница')).toBeTruthy();
    expect(screen.getByText('example.com')).toBeTruthy();
    const clock = new Date(today.visitedAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    expect(screen.getByText(clock)).toBeTruthy();
  });

  it('deletes selected entries', () => {
    const props = renderPanel();
    fireEvent.click(screen.getByLabelText('Выбрать: Сегодня страница'));
    expect(screen.getByText('Выбрано: 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Удалить' }));
    expect(props.onRemoveMany).toHaveBeenCalledWith(['today']);
  });

  it('opens the entry menu and sends actions', () => {
    const props = renderPanel({ entries: [today] });
    fireEvent.click(screen.getByRole('button', { name: 'Меню записи' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Открыть в новой вкладке' }));
    expect(props.onOpenInNewTab).toHaveBeenCalledWith(today.url);

    fireEvent.click(screen.getByRole('button', { name: 'Меню записи' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Удалить запись' }));
    expect(props.onRemove).toHaveBeenCalledWith('today');
  });

  it('toggles bookmark from the star button', () => {
    const props = renderPanel({ entries: [today] });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить в закладки' }));
    expect(props.onToggleBookmark).toHaveBeenCalledWith(today);
  });
});
