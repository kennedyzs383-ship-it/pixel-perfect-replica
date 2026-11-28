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