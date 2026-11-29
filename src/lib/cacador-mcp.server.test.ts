import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { callCacadorMcpTool, listCacadorMcpTools } from './cacador-mcp.server';

const supabaseMocks = vi.hoisted(() => ({ from: vi.fn(), select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn(), rpc: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn(() => ({ from: supabaseMocks.from, rpc: supabaseMocks.rpc })) }));

const fetchMock = vi.fn();
const serverConfig = JSON.stringify([{ id: 'docs', name: 'Documentos', url: 'https://mcp.example.test/mcp', allowedTools: ['search_docs'] }]);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('CACADOR_MCP_SERVERS_JSON', serverConfig);
  vi.stubEnv('SUPABASE_URL', 'https://supabase.example.test');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-test-secret');
  vi.stubEnv('WHATSAPP_GRAPH_API_VERSION', 'v23.0');
  supabaseMocks.from.mockReturnValue({ select: supabaseMocks.select });
  supabaseMocks.select.mockReturnValue({ eq: supabaseMocks.eq });
  supabaseMocks.eq.mockReturnValue({ eq: supabaseMocks.eq, maybeSingle: supabaseMocks.maybeSingle });
  supabaseMocks.maybeSingle.mockResolvedValue({ data: { id: '11111111-1111-4111-8111-111111111111', owner_id: 'owner-1', phone_number_id: '987654321098765', status: 'active' }, error: null });
  supabaseMocks.rpc.mockResolvedValue({ data: 'channel-secret-token', error: null });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('Caçador MCP client', () => {
  it('discovers only explicitly allowed tools', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'test', version: '1' } } }), { status: 200, headers: { 'content-type': 'application/json', 'Mcp-Session-Id': 'session-1' } }));
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 202 }));
    fetchMock.mockResolvedValueOnce(Response.json({ jsonrpc: '2.0', id: 2, result: { tools: [{ name: 'search_docs', description: 'Pesquisa documentos' }, { name: 'delete_all', description: 'Not allowed' }] } }));
    const result = await listCacadorMcpTools();
    expect(result).toHaveLength(3);
    expect(result[0]).toMatchObject({ id: 'whatsapp-meta', connected: true, tools: [{ name: 'get_connection_status' }, { name: 'get_call_settings' }, { name: 'get_call_permission_status' }, { name: 'request_call_permission' }, { name: 'manage_voice_call' }, { name: 'send_text_message' }, { name: 'send_template_message' }, { name: 'send_audio_message' }] });
    expect(result[1]).toMatchObject({ id: 'cacador-desktop', connected: true, tools: [{ name: 'prepare_desktop_task' }] });
    expect(result[2]).toMatchObject({ id: 'docs', connected: true, tools: [{ name: 'search_docs' }] });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({ method: 'notifications/initialized' });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).not.toHaveProperty('id');
  });
  it('requires authenticated owner context before preparing a desktop task', async () => {
    await expect(callCacadorMcpTool({ serverId: 'cacador-desktop', toolName: 'prepare_desktop_task', arguments: {} }))
      .rejects.toThrow('proprietário autenticado');
    expect(supabaseMocks.from).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('does not call a tool outside the server allowlist', async () => {
    await expect(callCacadorMcpTool({ serverId: 'docs', toolName: 'delete_all', arguments: {} })).rejects.toThrow('não está autorizada');
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('runs an allowed tool through an initialized MCP session', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }), { status: 200, headers: { 'content-type': 'application/json', 'Mcp-Session-Id': 'session-2' } }));
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 202 }));
    fetchMock.mockResolvedValueOnce(Response.json({ jsonrpc: '2.0', id: 3, result: { content: [{ type: 'text', text: 'Encontrado.' }] } }));
    const result = await callCacadorMcpTool({ serverId: 'docs', toolName: 'search_docs', arguments: { query: 'fatura' } });
    expect(result).toEqual({ isError: false, content: 'Encontrado.' });
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toMatchObject({ method: 'tools/call', params: { name: 'search_docs', arguments: { query: 'fatura' } } });
    expect(fetchMock.mock.calls[2][1].headers['Mcp-Session-Id']).toBe('session-2');
  });
  it('ignores HTTP MCP endpoints in production', async () => {
    vi.stubEnv('CACADOR_MCP_SERVERS_JSON', JSON.stringify([{ id: 'unsafe', name: 'Unsafe', url: 'http://127.0.0.1:1234', allowedTools: ['x'] }]));
    expect(await listCacadorMcpTools()).toMatchObject([
      { id: 'whatsapp-meta', connected: true },
      { id: 'cacador-desktop', connected: true, tools: [{ name: 'prepare_desktop_task' }] },
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('WhatsApp MCP channel ownership', () => {
  const channelId = '11111111-1111-4111-8111-111111111111';

  it('resolves a channel token only after matching the authenticated owner', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ messages: [{ id: 'wamid-owned-channel' }] }));
    await callCacadorMcpTool({
      serverId: 'whatsapp-meta',
      toolName: 'send_text_message',
      channelId,
      arguments: { to: '+244923000000', message: 'Mensagem pelo canal do proprietário.' },
    }, { ownerId: 'owner-1' });

    expect(supabaseMocks.eq).toHaveBeenCalledWith('id', channelId);
    expect(supabaseMocks.eq).toHaveBeenCalledWith('owner_id', 'owner-1');
    expect(supabaseMocks.eq).toHaveBeenCalledWith('status', 'active');
    expect(supabaseMocks.rpc).toHaveBeenCalledWith('get_whatsapp_business_channel_secret', {
      p_channel_id: channelId,
      p_secret_kind: 'meta_access_token',
    });
    expect(String(fetchMock.mock.calls[0][0])).toContain('/987654321098765/messages');
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get('Authorization')).toBe('Bearer channel-secret-token');
  });

  it('rejects a channel belonging to another owner before reading Vault or calling Meta', async () => {
    supabaseMocks.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    await expect(callCacadorMcpTool({
      serverId: 'whatsapp-meta',
      toolName: 'send_text_message',
      channelId,
      arguments: { to: '+244923000000', message: 'Não deve ser enviada.' },
    }, { ownerId: 'different-owner' })).rejects.toThrow('não pertence ao utilizador autenticado');
    expect(supabaseMocks.rpc).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects channel execution when authenticated owner context is absent', async () => {
    await expect(callCacadorMcpTool({
      serverId: 'whatsapp-meta',
      toolName: 'send_text_message',
      channelId,
      arguments: { to: '+244923000000', message: 'Não deve ser enviada.' },
    })).rejects.toThrow('proprietário autenticado');
    expect(supabaseMocks.from).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Legacy WhatsApp MCP owner boundary', () => {
  it('blocks a different authenticated owner from using the global legacy number', async () => {
    vi.stubEnv('WHATSAPP_OWNER_ID', 'legacy-owner');
    await expect(callCacadorMcpTool({
      serverId: 'whatsapp-meta',
      toolName: 'get_connection_status',
      arguments: {},
    }, { ownerId: 'different-owner' })).rejects.toThrow('número legado não está autorizado');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('WhatsApp MCP tenant boundary', () => {
  it('requires a verified owner before any WhatsApp MCP operation', async () => {
    await expect(callCacadorMcpTool({
      serverId: 'whatsapp-meta',
      toolName: 'send_text_message',
      arguments: { to: '+244923000000', message: 'Teste' },
    })).rejects.toThrow('proprietário autenticado');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not let another owner fall back to the legacy global WhatsApp number', async () => {
    vi.stubEnv('WHATSAPP_OWNER_ID', 'owner-a');
    await expect(callCacadorMcpTool({
      serverId: 'whatsapp-meta',
      toolName: 'send_text_message',
      arguments: { to: '+244923000000', message: 'Teste' },
    }, { ownerId: 'owner-b' })).rejects.toThrow('não está autorizado');
    expect(fetchMock).not.toHaveBeenCalled();
  });


});
