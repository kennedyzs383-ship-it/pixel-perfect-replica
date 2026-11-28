import { createServerFn } from '@tanstack/react-start';
import { getRequest, setResponseHeader } from '@tanstack/react-start/server';
import { z } from 'zod';
import { getCacadorUserId, verifyCacadorSession } from './cacador-auth.server';
import { callCacadorMcpTool, executeCacadorMcpProposal, listCacadorMcpTools } from './cacador-mcp.server';

export const getCacadorMcpTools = createServerFn({ method: 'GET' }).handler(async () => {
  setResponseHeader('Cache-Control', 'no-store');
  if (!await verifyCacadorSession(getRequest().headers)) throw new Error('Inicia sessão no Caçador.');
  return listCacadorMcpTools();
});

export const executeCacadorMcpTool = createServerFn({ method: 'POST' })
  .inputValidator((input: unknown) => z.object({ proposalId: z.string().uuid().optional(), serverId: z.string().min(1).max(40).optional(), toolName: z.string().min(1).max(100).optional(), channelId: z.string().uuid().optional(), arguments: z.record(z.string(), z.unknown()).default({}) }).refine(value => Boolean(value.proposalId) !== Boolean(value.serverId && value.toolName), 'Indica uma proposta pendente ou uma ferramenta manual.').parse(input))
  .handler(async ({ data }) => {
    setResponseHeader('Cache-Control', 'no-store');
    const ownerId = await getCacadorUserId(getRequest().headers);
    if (!ownerId) throw new Error('Inicia sessão no Caçador.');
    if (data.proposalId) return executeCacadorMcpProposal(data.proposalId, ownerId);
    if (data.serverId === 'whatsapp-meta') throw new Error('A execução WhatsApp exige uma proposta persistida e aprovação explícita.');
    return callCacadorMcpTool(data, { ownerId });
  });

export const rejectCacadorMcpProposal = createServerFn({ method: 'POST' })
  .inputValidator((input: unknown) => z.object({ proposalId: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    setResponseHeader('Cache-Control', 'no-store');
    const ownerId = await getCacadorUserId(getRequest().headers);
    if (!ownerId) throw new Error('Inicia sessão no Caçador.');
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error('A gestão segura das propostas MCP não está configurada.');
    const { createClient } = await import('@supabase/supabase-js');
    const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: rejected, error } = await admin.from('cacador_mcp_proposals')
      .update({ status: 'rejected' }).eq('id', data.proposalId).eq('owner_id', ownerId).eq('status', 'pending')
      .select('id').maybeSingle();
    if (error || !rejected) throw new Error('A proposta já foi usada, expirou ou não pertence a este proprietário.');
    return { success: true };
  });
