import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ createClient: vi.fn(), from: vi.fn(), select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn(), insert: vi.fn(), single: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: db.createClient }));
import { prepareCacadorDesktopTaskFromMcp } from './cacador-desktop-mcp.server';

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('SUPABASE_URL', 'https://supabase.example.test');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-secret');
  const agentQuery = { select: db.select, eq: db.eq, maybeSingle: db.maybeSingle };
  const taskQuery = { insert: db.insert, select: db.select, single: db.single };
  db.from.mockImplementation((table: string) => table === 'cacador_desktop_agents' ? agentQuery : taskQuery);
  db.select.mockImplementation(() => ({ eq: db.eq, maybeSingle: db.maybeSingle, single: db.single }));
  db.eq.mockImplementation(() => ({ eq: db.eq, maybeSingle: db.maybeSingle }));
  db.maybeSingle.mockResolvedValue({ data: { id: '11111111-1111-4111-8111-111111111111' }, error: null });
  db.insert.mockImplementation(() => ({ select: db.select }));
  db.single.mockResolvedValue({ data: { id: '22222222-2222-4222-8222-222222222222' }, error: null });
  db.createClient.mockReturnValue({ from: db.from });
});

describe('Caçador desktop MCP proposal', () => {
  const valid = {
    agent_id: '11111111-1111-4111-8111-111111111111',
    application_id: 'libreoffice', workspace_id: 'owner_workspace_01',
    objective: 'Preparar um rascunho', actions: [{ type: 'observe' }, { type: 'click', x: 200, y: 100 }],
  };

  it('creates a pending task only after the MCP proposal itself is executed', async () => {
    const result = await prepareCacadorDesktopTaskFromMcp(valid, 'owner-1');
    expect(result.isError).toBe(false);
    expect(result.content).toContain('pendente de aprovação');
    expect(db.from).toHaveBeenCalledWith('cacador_desktop_agents');
    expect(db.from).toHaveBeenCalledWith('cacador_desktop_tasks');
    expect(db.insert).toHaveBeenCalledWith(expect.objectContaining({
      owner_id: 'owner-1', agent_id: valid.agent_id, application_id: 'libreoffice',
      actions: valid.actions,
    }));
  });

  it('accepts a custom app only when its owner allowlist supplies the window title', async () => {
    db.maybeSingle.mockResolvedValueOnce({ data: { application_id: 'chrome', window_title_contains: 'Google Chrome' }, error: null });
    await prepareCacadorDesktopTaskFromMcp({ ...valid, application_id: 'chrome' }, 'owner-1');
    expect(db.from).toHaveBeenCalledWith('cacador_desktop_applications');
    expect(db.insert).toHaveBeenCalledWith(expect.objectContaining({ application_id: 'chrome', application_title_contains: 'Google Chrome' }));
  });

  it('rejects a foreign or revoked agent before creating a task', async () => {
    db.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    await expect(prepareCacadorDesktopTaskFromMcp(valid, 'other-owner')).rejects.toThrow('não pertence ao proprietário autenticado');
    expect(db.from).toHaveBeenCalledTimes(1);
  });

  it('rejects arbitrary shell actions before touching Supabase', async () => {
    await expect(prepareCacadorDesktopTaskFromMcp({ ...valid, actions: [{ type: 'shell', command: 'whoami' }] }, 'owner-1')).rejects.toThrow('não suportado');
    expect(db.createClient).not.toHaveBeenCalled();
  });
});
