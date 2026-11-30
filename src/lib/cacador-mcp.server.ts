import { z } from 'zod';
import { createClient } from '@supabase/supabase-js';
import type { WhatsAppChannelCredentials } from './cacador-whatsapp-mcp.server';
import { callWhatsAppMcpTool, listWhatsAppMcpTools } from './cacador-whatsapp-mcp.server';
import { CACADOR_DESKTOP_MCP_TOOLS, prepareCacadorDesktopTaskFromMcp } from './cacador-desktop-mcp.server';

type McpServerConfig = { id: string; name: string; url: string; tokenEnv?: string; allowedTools: string[] };
type JsonRpcResponse = { result?: { tools?: Array<{ name: string; description?: string; inputSchema?: unknown }>; content?: Array<{ type?: string; text?: string }>; isError?: boolean }; error?: { message?: string } };

function configuredServers(): McpServerConfig[] {
  const raw = process.env.CACADOR_MCP_SERVERS_JSON;
  if (!raw) return [];
  try {
    const entries = JSON.parse(raw) as unknown;
    if (!Array.isArray(entries)) return [];
    return entries.flatMap((entry): McpServerConfig[] => {
      if (!entry || typeof entry !== 'object') return [];
      const item = entry as Record<string, unknown>;
      if (typeof item.id !== 'string' || !/^[a-z0-9_-]{1,40}$/i.test(item.id)) return [];
      if (typeof item.name !== 'string' || typeof item.url !== 'string' || !Array.isArray(item.allowedTools)) return [];
      let url: URL;
      try { url = new URL(item.url); } catch { return []; }
      if (url.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && url.hostname === 'localhost' && url.protocol === 'http:')) return [];
      const allowedTools = item.allowedTools.filter((name): name is string => typeof name === 'string' && /^[a-zA-Z0-9_.-]{1,100}$/.test(name));
      return [{ id: item.id, name: item.name.slice(0, 80), url: url.toString(), tokenEnv: typeof item.tokenEnv === 'string' ? item.tokenEnv : undefined, allowedTools }];
    });
  } catch { return []; }
}

async function rpc(config: McpServerConfig, method: string, params?: unknown, sessionId?: string, id?: number): Promise<{ payload: JsonRpcResponse; sessionId?: string }> {
  const token = config.tokenEnv ? process.env[config.tokenEnv] : undefined;
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (sessionId) headers['Mcp-Session-Id'] = sessionId;
  const response = await fetch(config.url, { method: 'POST', headers, redirect: 'error', body: JSON.stringify({ jsonrpc: '2.0', ...(id === undefined ? {} : { id }), method, ...(params === undefined ? {} : { params }) }), signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Servidor MCP ${config.name}: HTTP ${response.status}.`);
  const nextSession = response.headers.get('Mcp-Session-Id') ?? sessionId;
  const body = await response.text();
  let payload: JsonRpcResponse = {};
  if (body.trim()) {
    if (response.headers.get('content-type')?.includes('text/event-stream')) {
      const data = body.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).filter(Boolean).at(-1);
      if (data) payload = JSON.parse(data) as JsonRpcResponse;
    } else payload = JSON.parse(body) as JsonRpcResponse;
  }
  if (payload.error) throw new Error(payload.error.message || 'Erro de protocolo MCP.');
  return { payload, sessionId: nextSession };
}

async function withMcp<T>(config: McpServerConfig, work: (sessionId?: string) => Promise<T>): Promise<T> {
  const init = await rpc(config, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'nuvem-cacador', version: '1.0.0' } }, undefined, 1);
  await rpc(config, 'notifications/initialized', undefined, init.sessionId);
  return work(init.sessionId);
}

export async function listCacadorMcpTools() {
  const servers = configuredServers();
  const results = await Promise.all(servers.map(async server => {
    try {
      const tools = await withMcp(server, async sessionId => {
        const result = await rpc(server, 'tools/list', {}, sessionId, 2);
        return (result.payload.result?.tools ?? []).filter(tool => server.allowedTools.includes(tool.name)).map(tool => ({ name: tool.name, description: tool.description ?? '', inputSchema: tool.inputSchema ?? {} }));
      });
      return { id: server.id, name: server.name, connected: true, tools };
    } catch { return { id: server.id, name: server.name, connected: false, tools: [] }; }
  }));
  return [
    { id: 'whatsapp-meta', name: 'WhatsApp Cloud API · MCP integrado', connected: true, tools: listWhatsAppMcpTools() },
    { id: 'cacador-desktop', name: 'Controlo de aplicações desktop · agente local', connected: true, tools: CACADOR_DESKTOP_MCP_TOOLS },
    ...results,
  ];
}

const ToolCallSchema = z.object({ serverId: z.string().min(1).max(40), toolName: z.string().min(1).max(100), channelId: z.string().uuid().optional(), arguments: z.record(z.string(), z.unknown()).default({}) });

async function getOwnedWhatsAppChannelCredentials(channelId: string, ownerId: string): Promise<WhatsAppChannelCredentials> {
  const url = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const graphVersion = process.env.WHATSAPP_GRAPH_API_VERSION;
  if (!url || !serviceRoleKey || !graphVersion || !/^v\d+\.\d+$/.test(graphVersion)) {
    throw new Error('O executor MCP por canal não está configurado no servidor.');
  }
  const admin = createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: channel, error } = await admin.from('whatsapp_business_channels')
    .select('id, owner_id, phone_number_id, status')
    .eq('id', channelId).eq('owner_id', ownerId).eq('status', 'active').maybeSingle();
  if (error) throw new Error('Não foi possível validar o canal WhatsApp selecionado.');
  if (!channel) throw new Error('O canal WhatsApp não pertence ao utilizador autenticado ou não está ativo.');
  const { data: secret, error: secretError } = await admin.rpc('get_whatsapp_business_channel_secret', {
    p_channel_id: channelId,
    p_secret_kind: 'meta_access_token',
  });
  if (secretError || typeof secret !== 'string' || !secret) throw new Error('O canal selecionado não tem uma credencial Meta válida no Vault.');
  return { accessToken: secret, phoneNumberId: channel.phone_number_id, graphVersion };
}

export async function executeCacadorMcpProposal(proposalId: string, ownerId: string) {
  const url = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) throw new Error('A execução segura de propostas MCP não está configurada.');
  const admin = createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const now = new Date().toISOString();
  const { data: proposal, error } = await admin.from('cacador_mcp_proposals')
    .update({ status: 'executing', approved_at: now })
    .eq('id', proposalId).eq('owner_id', ownerId).eq('status', 'pending')
    .gt('expires_at', now)
    .select('server_id, tool_name, arguments, channel_id')
    .maybeSingle();
  if (error) throw new Error('Não foi possível reservar a proposta para execução.');
  if (!proposal) throw new Error('Proposta inexistente, expirada, já utilizada ou pertencente a outro proprietário.');
  try {
    const result = await callCacadorMcpTool({
      serverId: proposal.server_id,
      toolName: proposal.tool_name,
      ...(proposal.channel_id ? { channelId: proposal.channel_id } : {}),
      arguments: proposal.arguments,
    }, { ownerId });
    await admin.from('cacador_mcp_proposals').update({ status: result.isError ? 'failed' : 'executed', executed_at: new Date().toISOString() })
      .eq('id', proposalId).eq('owner_id', ownerId).eq('status', 'executing');
    return result;
  } catch (error) {
    await admin.from('cacador_mcp_proposals').update({ status: 'failed', executed_at: new Date().toISOString() })
      .eq('id', proposalId).eq('owner_id', ownerId).eq('status', 'executing');
    throw error;
  }
}

export async function callCacadorMcpTool(input: unknown, context?: { ownerId?: string }) {
  const data = ToolCallSchema.parse(input);
  if (data.serverId === 'cacador-desktop') {
    if (!context?.ownerId) throw new Error('É necessário identificar o proprietário autenticado antes de preparar uma tarefa desktop.');
    return prepareCacadorDesktopTaskFromMcp(data.arguments, context.ownerId);
  }
  if (data.serverId === 'whatsapp-meta') {
    if (!context?.ownerId) throw new Error('É necessário identificar o proprietário autenticado antes de usar o WhatsApp MCP.');
    let credentials: WhatsAppChannelCredentials | undefined;
    if (data.channelId) {
      credentials = await getOwnedWhatsAppChannelCredentials(data.channelId, context.ownerId);
    } else {
      const legacyOwnerId = process.env.WHATSAPP_OWNER_ID;
      if (!legacyOwnerId || context.ownerId !== legacyOwnerId) {
        throw new Error('Seleciona um canal WhatsApp Business teu; o número legado não está autorizado para este proprietário.');
      }
    }
    return callWhatsAppMcpTool(data.toolName, data.arguments, credentials);
  }
  const server = configuredServers().find(item => item.id === data.serverId);
  if (!server || !server.allowedTools.includes(data.toolName)) throw new Error('Esta ferramenta não está autorizada na configuração do Caçador.');
  return withMcp(server, async sessionId => {
    const result = await rpc(server, 'tools/call', { name: data.toolName, arguments: data.arguments }, sessionId, 3);
    return { isError: Boolean(result.payload.result?.isError), content: (result.payload.result?.content ?? []).filter(part => part.type === 'text').map(part => part.text ?? '').join('\n').slice(0, 12000) };
  });
}
