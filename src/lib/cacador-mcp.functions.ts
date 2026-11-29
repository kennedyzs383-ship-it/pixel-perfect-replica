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
  .inputValidator((input: unknown) => z.object({ proposalId: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    setResponseHeader('Cache-Control', 'no-store');
    const ownerId = await getCacadorUserId(getRequest().headers);
    if (!ownerId) throw new Error('Inicia sessão no Caçador.');
    return executeCacadorMcpProposal(data.proposalId, ownerId);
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


/** Execute only a server-persisted proposal after authenticating its owner. */
export const executeCacadorMcpProposalFn = createServerFn({ method: 'POST' })
  .inputValidator((input: unknown) => z.object({ proposalId: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    setResponseHeader('Cache-Control', 'no-store');
    const ownerId = await getCacadorUserId(getRequest().headers);
    if (!ownerId) throw new Error('Inicia sessão no Caçador.');
    const { executeCacadorMcpProposal } = await import('./cacador-mcp.server');
    return executeCacadorMcpProposal(data.proposalId, ownerId);
  });

export const rejectCacadorMcpProposalFn = createServerFn({ method: 'POST' })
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
      .gt('expires_at', new Date().toISOString()).select('id').maybeSingle();
    if (error || !rejected) throw new Error('A proposta já foi usada, expirou ou não pertence a este proprietário.');
    return { success: true };
  });
