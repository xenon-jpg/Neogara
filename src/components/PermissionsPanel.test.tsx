// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PermissionsPanel from './PermissionsPanel';
import { DEFAULT_PERMISSION_DEFAULTS, SITE_PERMISSION_KEYS } from '../lib/permissions';

afterEach(() => cleanup());

describe('PermissionsPanel', () => {
  it('changes global defaults and inherits or overrides a site rule', () => {
    const onDefaultChange = vi.fn();
    const onChange = vi.fn();
    render(
      <PermissionsPanel
        currentUrl="https://example.com/"
        permissions={{ 'example.com': { camera: 'allow' } }}
        defaultPermissions={{ ...DEFAULT_PERMISSION_DEFAULTS }}
        supportedPermissions={SITE_PERMISSION_KEYS}
        desktop
        onChange={onChange}
        onDefaultChange={onDefaultChange}
        onRemove={() => {}}
      />,
    );

    fireEvent.change(screen.getByLabelText('По умолчанию: Камера'), { target: { value: 'deny' } });
    expect(onDefaultChange).toHaveBeenCalledWith('camera', 'deny');
    fireEvent.change(screen.getByLabelText('Камера — example.com'), { target: { value: 'inherit' } });
    expect(onChange).toHaveBeenCalledWith('example.com', 'camera', 'inherit');
  });

  it('disables permissions unsupported by the native backend', () => {
    render(
      <PermissionsPanel
        currentUrl={null}
        permissions={{}}
        defaultPermissions={{ ...DEFAULT_PERMISSION_DEFAULTS }}
        supportedPermissions={['camera']}
        desktop
        nativeKind="tauri"
        onChange={() => {}}
        onDefaultChange={() => {}}
        onRemove={() => {}}
      />,
    );
    expect((screen.getByLabelText('По умолчанию: Камера') as HTMLSelectElement).disabled).toBe(false);
    expect((screen.getByLabelText('По умолчанию: Микрофон') as HTMLSelectElement).disabled).toBe(true);
  });
});
