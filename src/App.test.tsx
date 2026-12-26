import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import App from './App';

describe('Neogara renderer', () => {
  it('renders the start page and browser chrome', () => {
    const html = renderToString(<App />);
    expect(html).toContain('Интернет, который');
    expect(html).toContain('Адресная строка');
    expect(html).toContain('Быстрый доступ');
  });
});
