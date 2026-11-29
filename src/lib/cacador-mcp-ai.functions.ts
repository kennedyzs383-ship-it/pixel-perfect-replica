import { createServerFn } from '@tanstack/react-start';
import { getRequest, setResponseHeader } from '@tanstack/react-start/server';
import { z } from 'zod';
import { createClient } from '@supabase/supabase-js';
import { getCacadorUserId, verifyCacadorSession } from './cacador-auth.server';
import { askCacadorWithMcp, askCacadorWhatsAppWithMcp } from './cacador-mcp-ai.server';

const AskSchema = z.object({ message: z.string().trim().min(1).max(4000), context: z.string().max(12000).optional(), channelId: z.string().uuid().optional() });

export const askCacadorWithMcpFn = createServerFn({ method: 'POST' })
  .inputValidator((input: unknown) => AskSchema.parse(input))
  .handler(async ({ data }) => {
    setResponseHeader('Cache-Control', 'no-store');
    const ownerId = await getCacadorUserId(getRequest().headers);
    if (!ownerId) throw new Error('Inicia sessão no Caçador.');
    if (data.channelId) {
      const url = process.env.SUPABASE_URL;
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!url || !key) throw new Error('Validação segura do canal MCP não está configurada.');
      const { createClient } = await import('@supabase/supabase-js');
      const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data: channel, error } = await admin.from('whatsapp_business_channels').select('id').eq('id', data.channelId).eq('owner_id', ownerId).eq('status', 'active').maybeSingle();
      if (error || !channel) throw new Error('O canal WhatsApp selecionado não pertence a este proprietário ou não está ativo.');
    }
    let enrichedContext = data.context || '';
    const desktopUrl = process.env.SUPABASE_URL, desktopKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (desktopUrl && desktopKey) {
      const desktopAdmin = createClient(desktopUrl, desktopKey, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data: agents } = await desktopAdmin.from('cacador_desktop_agents')
        .select('id,label,platform').eq('owner_id', ownerId).eq('status', 'active').limit(5);
      if (agents?.length) {
        enrichedContext += (enrichedContext ? '\\n\\n' : '') + 'Agentes desktop ativos do proprietário (usar apenas estes IDs): ' + JSON.stringify(agents) + '. O workspace_id pode ser o próprio ID do agente.';
      } else {
        enrichedContext += (enrichedContext ? '\\n\\n' : '') + 'Não existe agente desktop ativo ligado a esta conta; não prepares tarefas desktop até o proprietário ligar um computador.';
      }
      const { data: apps } = await desktopAdmin.from('cacador_desktop_applications')
        .select('application_id,display_name,window_title_contains').eq('owner_id', ownerId).eq('status', 'active').limit(20);
      if (apps?.length) enrichedContext += (enrichedContext ? '\\n\\n' : '') + 'Aplicações Windows adicionais registadas pelo proprietário (IDs autorizados e título da janela a verificar): ' + JSON.stringify(apps) + '.';
    }
    const result = data.channelId
      ? await askCacadorWhatsAppWithMcp(data.message, enrichedContext, data.channelId, ownerId)
      : await askCacadorWithMcp(data.message, enrichedContext);
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const url = process.env.SUPABASE_URL;
    if (result.proposals.length) {
      if (!serviceKey || !url) throw new Error('Persistência segura das propostas MCP não está configurada.');
      const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
      const rows = result.proposals.map(item => ({ owner_id: ownerId, server_id: item.serverId, server_name: item.serverName, tool_name: item.toolName, description: item.description, arguments: item.arguments, channel_id: item.channelId ?? null }));
      const { data: saved, error } = await admin.from('cacador_mcp_proposals').insert(rows).select('id, server_id, server_name, tool_name, description, arguments, channel_id');
      if (error || !saved) throw new Error('Não foi possível guardar as propostas MCP para aprovação.');
      return { answer: result.answer, proposals: saved.map(item => ({ id: item.id, serverId: item.server_id, serverName: item.server_name, toolName: item.tool_name, description: item.description, arguments: item.arguments as Record<string, unknown>, ...(item.channel_id ? { channelId: item.channel_id } : {}) })) };
    }
    return result;
  });


/** Endpoint exclusivo da inbox WhatsApp; não altera o cérebro global da aplicação. */
export const askCacadorWhatsAppWithMcpFn = createServerFn({ method: 'POST' })
  .inputValidator((input: unknown) => AskSchema.parse(input))
  .handler(async ({ data }) => {
    setResponseHeader('Cache-Control', 'no-store');
    const ownerId = await getCacadorUserId(getRequest().headers);
    if (!ownerId) throw new Error('Inicia sessão no Caçador.');
    if (!data.channelId) throw new Error('A proposta WhatsApp não contém o canal de origem.');
    let enrichedContext = data.context || '';
    const desktopUrl = process.env.SUPABASE_URL, desktopKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (desktopUrl && desktopKey) {
      const desktopAdmin = createClient(desktopUrl, desktopKey, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data: agents } = await desktopAdmin.from('cacador_desktop_agents')
        .select('id,label,platform').eq('owner_id', ownerId).eq('status', 'active').limit(5);
      if (agents?.length) {
        enrichedContext += (enrichedContext ? '\\n\\n' : '') + 'Agentes desktop ativos do proprietário (usar apenas estes IDs): ' + JSON.stringify(agents) + '. O workspace_id pode ser o próprio ID do agente.';
      } else {
        enrichedContext += (enrichedContext ? '\\n\\n' : '') + 'Não existe agente desktop ativo ligado a esta conta; não prepares tarefas desktop até o proprietário ligar um computador.';
      }
      const { data: apps } = await desktopAdmin.from('cacador_desktop_applications')
        .select('application_id,display_name,window_title_contains').eq('owner_id', ownerId).eq('status', 'active').limit(20);
      if (apps?.length) enrichedContext += (enrichedContext ? '\\n\\n' : '') + 'Aplicações Windows adicionais registadas pelo proprietário (IDs autorizados e título da janela a verificar): ' + JSON.stringify(apps) + '.';
    }
    const result = await askCacadorWhatsAppWithMcp(data.message, enrichedContext, data.channelId, ownerId);
    if (result.proposals.length) {
      const url = process.env.SUPABASE_URL;
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!url || !key) throw new Error('Persistência segura das propostas MCP não está configurada.');
      const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
      const rows = result.proposals.map(item => ({ owner_id: ownerId, server_id: item.serverId, server_name: item.serverName, tool_name: item.toolName, description: item.description, arguments: item.arguments, channel_id: item.channelId ?? data.channelId, expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() }));
      const { data: saved, error } = await admin.from('cacador_mcp_proposals').insert(rows).select('id, server_id, server_name, tool_name, description, arguments, channel_id');
      if (error || !saved) throw new Error('Não foi possível guardar a nova proposta WhatsApp para aprovação.');
      return { answer: result.answer, proposals: saved.map(item => ({ id: item.id, serverId: item.server_id, serverName: item.server_name, toolName: item.tool_name, description: item.description, arguments: item.arguments as Record<string, unknown>, channelId: item.channel_id })) };
    }
    return result;
  });
