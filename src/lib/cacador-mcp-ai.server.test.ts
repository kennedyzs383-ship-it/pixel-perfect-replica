import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const supabaseMock = vi.hoisted(() => ({ channel: null as any, secret: null as any, createClient: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: supabaseMock.createClient }));

vi.mock('./cacador-mcp.server', () => ({
  listCacadorMcpTools: vi.fn(async () => [{ id: 'docs', name: 'Documentos', connected: true, tools: [{ name: 'search_docs', description: 'Pesquisa documentos', inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } }] }, { id: 'whatsapp-meta', name: 'WhatsApp Cloud API · MCP integrado', connected: true, tools: [{ name: 'send_text_message', description: 'Envia mensagem WhatsApp individual com aprovação humana.', inputSchema: { type: 'object', properties: { to: { type: 'string' }, message: { type: 'string' } }, required: ['to', 'message'] } }] }]),
}));

import { listCacadorMcpTools } from './cacador-mcp.server';
import { askCacadorWithMcp, askCacadorWhatsAppWithMcp } from './cacador-mcp-ai.server';

const fetchMock = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('ZROUTER_API_KEY', 'test-key');
  vi.stubEnv('ZROUTER_MODEL', 'test-model');
  vi.stubEnv('SUPABASE_URL', 'https://supabase.test');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-test-key');
  vi.stubGlobal('fetch', fetchMock);
  vi.mocked(listCacadorMcpTools).mockResolvedValue([{ id: 'docs', name: 'Documentos', connected: true, tools: [{ name: 'search_docs', description: 'Pesquisa documentos', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } }] }, { id: 'whatsapp-meta', name: 'WhatsApp Cloud API · MCP integrado', connected: true, tools: [{ name: 'send_text_message', description: 'Envia mensagem WhatsApp individual com aprovação humana.', inputSchema: { type: 'object', properties: { to: { type: 'string' }, message: { type: 'string' } }, required: ['to', 'message'] } }] }]);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('Caçador MCP AI proposals', () => {
  it('returns a proposed tool call but never executes it', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: 'Posso pesquisar.', tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'cacador_tool_0', arguments: '{"query":"contrato"}' } }] } }] }));
    const result = await askCacadorWithMcp('Procura o contrato.');
    expect(result.proposals).toEqual([{ id: 'call-1', serverId: 'docs', serverName: 'Documentos', toolName: 'search_docs', description: 'Pesquisa documentos', arguments: { query: 'contrato' } }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).tools[0].function.name).toBe('cacador_tool_0');
  });

  it('ignores unknown tool identifiers and malformed arguments', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ choices: [{ message: { tool_calls: [
      { id: 'call-1', type: 'function', function: { name: 'unknown', arguments: '{}' } },
      { id: 'call-2', type: 'function', function: { name: 'cacador_tool_0', arguments: 'not-json' } },
    ] } }] }));
    const result = await askCacadorWithMcp('Faz algo.');
    expect(result.proposals).toEqual([]);
  });


  it('exposes the native WhatsApp MCP tool to Z Router with its server identity', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: 'Posso preparar a mensagem.', tool_calls: [{ id: 'call-wa-1', type: 'function', function: { name: 'cacador_tool_1', arguments: '{"to":"+244923000000","message":"Olá!"}' } }] } }] }));
    const result = await askCacadorWithMcp('Envia uma mensagem WhatsApp ao cliente.', '', '11111111-1111-4111-8111-111111111111');
    expect(result.proposals).toMatchObject([{ serverId: 'whatsapp-meta', serverName: 'WhatsApp Cloud API · MCP integrado', toolName: 'send_text_message', channelId: '11111111-1111-4111-8111-111111111111', arguments: { to: '+244923000000', message: 'Olá!' } }]);
    const request = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(request.tools).toHaveLength(2);
    expect(request.tools[1].function.description).toContain('WhatsApp Cloud API');
  });


  it('does not create a WhatsApp proposal without a server-validated channel context', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ choices: [{ message: { tool_calls: [{ id: 'call-wa-no-channel', type: 'function', function: { name: 'cacador_tool_1', arguments: '{"to":"+244923000000","message":"Olá"}' } }] } }] }));
    const result = await askCacadorWithMcp('Envia uma mensagem WhatsApp ao cliente.');
    expect(result.proposals).toEqual([]);
  });

  it('requires the Z Router secret', async () => {
    vi.stubEnv('ZROUTER_API_KEY', '');
    await expect(askCacadorWithMcp('Olá')).rejects.toThrow('Z Router não está configurado');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});


describe('WhatsApp-only brain selection', () => {
  it('uses Lovable AI Gateway without changing the global Z Router brain', async () => {
    vi.stubEnv('CACADOR_WHATSAPP_BRAIN_PROVIDER', 'lovable');
    vi.stubEnv('LOVABLE_API_KEY', 'lovable-test-key');
    vi.stubEnv('CACADOR_WHATSAPP_LOVABLE_MODEL', 'google/gemini-test');
    fetchMock.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: 'Resposta Lovable.' } }] }));
    const result = await askCacadorWhatsAppWithMcp('Responde ao cliente.');
    expect(result.answer).toBe('Resposta Lovable.');
    expect(fetchMock.mock.calls[0][0]).toBe('https://ai.gateway.lovable.dev/v1/chat/completions');
    const request = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(request.model).toBe('google/gemini-test');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer lovable-test-key');
  });

  it('supports a custom OpenAI-compatible provider over HTTPS', async () => {
    vi.stubEnv('CACADOR_WHATSAPP_BRAIN_PROVIDER', 'openai-compatible');
    vi.stubEnv('CACADOR_WHATSAPP_BRAIN_API_KEY', 'custom-test-key');
    vi.stubEnv('CACADOR_WHATSAPP_BRAIN_BASE_URL', 'https://ai.example.test/v1/');
    vi.stubEnv('CACADOR_WHATSAPP_BRAIN_MODEL', 'custom-model');
    fetchMock.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: 'Resposta custom.' } }] }));
    const result = await askCacadorWhatsAppWithMcp('Responde.');
    expect(result.answer).toBe('Resposta custom.');
    expect(fetchMock.mock.calls[0][0]).toBe('https://ai.example.test/v1/chat/completions');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe('custom-model');
  });

  it('rejects an unknown WhatsApp brain provider before making a request', async () => {
    vi.stubEnv('CACADOR_WHATSAPP_BRAIN_PROVIDER', 'unknown-provider');
    await expect(askCacadorWhatsAppWithMcp('Olá')).rejects.toThrow('CACADOR_WHATSAPP_BRAIN_PROVIDER inválido');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a channel-scoped follow-up when the owner identity is missing', async () => {
    await expect(askCacadorWhatsAppWithMcp(
      'Resume o resultado da aprovação.',
      'Histórico isolado do cliente.',
      '11111111-1111-4111-8111-111111111111',
    )).rejects.toThrow('A conversa WhatsApp exige um canal e proprietário autenticados.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects an owner-scoped follow-up when the channel identity is missing', async () => {
    await expect(askCacadorWhatsAppWithMcp(
      'Resume o resultado da aprovação.',
      'Histórico isolado do cliente.',
      undefined,
      '22222222-2222-4222-8222-222222222222',
    )).rejects.toThrow('A conversa WhatsApp exige um canal e proprietário autenticados.');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});


describe('WhatsApp channel-scoped brain credentials', () => {
  function configureChannel(channel: Record<string, unknown> | null, secret: string | null = 'channel-secret-key') {
    supabaseMock.channel = channel;
    supabaseMock.secret = secret;
    const query: { select: any; eq: any; maybeSingle: any } = {};
    query.select = vi.fn(() => query);
    query.eq = vi.fn(() => query);
    query.maybeSingle = vi.fn(async () => ({ data: supabaseMock.channel, error: null }));
    supabaseMock.createClient.mockReturnValue({
      from: vi.fn(() => query),
      rpc: vi.fn(async () => ({ data: supabaseMock.secret, error: null })),
    });
  }

  it('uses the provider, model and secret stored on the authenticated channel', async () => {
    configureChannel({ id: '11111111-1111-4111-8111-111111111111', owner_id: '22222222-2222-4222-8222-222222222222', brain_provider: 'lovable', brain_model: 'google/gemini-channel', brain_base_url: null, status: 'active' });
    fetchMock.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: 'Resposta do canal.' } }] }));
    const result = await askCacadorWhatsAppWithMcp('Responde ao cliente.', '', '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222');
    expect(result.answer).toBe('Resposta do canal.');
    expect(fetchMock.mock.calls[0][0]).toBe('https://ai.gateway.lovable.dev/v1/chat/completions');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer channel-secret-key');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe('google/gemini-channel');
  });

  it('rejects an inactive or foreign channel before reading its secret or calling a provider', async () => {
    configureChannel(null);
    await expect(askCacadorWhatsAppWithMcp('Responde.', '', '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222')).rejects.toThrow('não pertence ao proprietário autenticado');
    expect(supabaseMock.createClient.mock.results[0].value.rpc).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a channel when its Vault credential is unavailable', async () => {
    configureChannel({ id: '11111111-1111-4111-8111-111111111111', owner_id: '22222222-2222-4222-8222-222222222222', brain_provider: 'zrouter', brain_model: 'z-model', brain_base_url: null, status: 'active' }, null);
    await expect(askCacadorWhatsAppWithMcp('Responde.', '', '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222')).rejects.toThrow('credencial do cérebro deste canal');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
