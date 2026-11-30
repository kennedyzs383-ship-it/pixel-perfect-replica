import { describe, expect, it } from 'vitest';
import { DESKTOP_APPLICATIONS, validateDesktopTask } from './cacador-desktop-contract';

const enabled = DESKTOP_APPLICATIONS.map(app => app.id);
const validTask = {
  applicationId: 'libreoffice',
  objective: 'Criar um rascunho de documento',
  workspaceId: 'owner_workspace_01',
  actions: [{ type: 'observe' }, { type: 'click', x: 240, y: 120 }, { type: 'type', text: 'Rascunho' }, { type: 'press', key: 'CTRL+S' }],
};

describe('Caçador desktop task contract', () => {
  it('registers initial application capabilities without claiming a runner exists', () => {
    expect(enabled).toEqual(['libreoffice', 'shotcut', 'blender']);
    expect(DESKTOP_APPLICATIONS.every(app => app.platforms.length > 0)).toBe(true);
  });

  it('validates a bounded task using only registered actions', () => {
    expect(validateDesktopTask(validTask, enabled)).toEqual(validTask);
  });

  it('accepts owner-registered application IDs only when explicitly enabled', () => {
    const customTask = { ...validTask, applicationId: 'google-chrome' };
    expect(validateDesktopTask(customTask, [...enabled, 'google-chrome']).applicationId).toBe('google-chrome');
    expect(() => validateDesktopTask(customTask, enabled)).toThrow('não está registada');
  });

  it('rejects applications not enabled by the owner', () => {
    expect(() => validateDesktopTask(validTask, ['shotcut'])).toThrow('não está registada');
  });

  it('rejects arbitrary shell or unknown action types', () => {
    expect(() => validateDesktopTask({ ...validTask, actions: [{ type: 'shell', command: 'rm -rf /' }] }, enabled)).toThrow('não suportado');
    expect(() => validateDesktopTask({ ...validTask, actions: [{ type: 'exec', command: 'whoami' }] }, enabled)).toThrow('não suportado');
  });

  it('rejects unbounded task sizes and unsafe key presses', () => {
    expect(() => validateDesktopTask({ ...validTask, actions: Array(21).fill({ type: 'observe' }) }, enabled)).toThrow('entre 1 e 20');
    expect(() => validateDesktopTask({ ...validTask, actions: [{ type: 'press', key: 'ALT+F4' }] }, enabled)).toThrow('Tecla não permitida');
  });

  it('accepts bounded screen coordinates and rejects out-of-range clicks', () => {
    expect(validateDesktopTask({ ...validTask, actions: [{ type: 'click', x: 800, y: 600 }] }, enabled).actions)
      .toEqual([{ type: 'click', x: 800, y: 600 }]);
    expect(() => validateDesktopTask({ ...validTask, actions: [{ type: 'click', x: -1, y: 600 }] }, enabled)).toThrow('coordenadas');
    expect(() => validateDesktopTask({ ...validTask, actions: [{ type: 'click', x: 2.5, y: 4 }] }, enabled)).toThrow('coordenadas');
  });

  it('rejects malformed workspace identifiers and unsupported click targets', () => {
    expect(() => validateDesktopTask({ ...validTask, workspaceId: '../outside' }, enabled)).toThrow('Workspace inválido');
    expect(() => validateDesktopTask({ ...validTask, actions: [{ type: 'click', target: '../../etc/passwd' }] }, enabled)).toThrow('coordenadas');
  });
});
