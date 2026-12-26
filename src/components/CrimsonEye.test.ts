import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import CrimsonEye from './CrimsonEye';

describe('Crimson eye mascot', () => {
  it('renders an accessible animated canvas instead of visible text', () => {
    const html = renderToString(createElement(CrimsonEye));
    expect(html).toContain('crimson-eye');
    expect(html).toContain('<canvas');
    expect(html).toContain('3D ASCII');
    expect(html).not.toContain('<pre');
  });

  it('uses a high-density internal glyph grid', () => {
    const html = renderToString(createElement(CrimsonEye));
    expect(html).toContain('width="2400"');
    expect(html).toContain('height="1484"');
  });
});
