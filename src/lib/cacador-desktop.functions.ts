import { createServerFn } from '@tanstack/react-start';
import { getRequest, setResponseHeader } from '@tanstack/react-start/server';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { createClient } from '@supabase/supabase-js';
import { getCacadorUserId } from './cacador-auth.server';
import { DESKTOP_APPLICATIONS, validateDesktopTask } from './cacador-desktop-contract';

const AgentSchema = z.object({ label: z.string().trim().min(1).max(80), platform: z.literal('windows') });
const TaskSchema = z.object({ agentId: z.string().uuid(), applicationId: z.string().min(2).max(40), objective: z.string().min(1).max(500), workspaceId: z.string().min(8).max(80), actions: z.array(z.unknown()).min(1).max(20) });
function adminClient() {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('O serviço seguro de controlo desktop não está configurado.');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
async function owner() {
  setResponseHeader('Cache-Control', 'no-store');
  const id = await getCacadorUserId(getRequest().headers);
  if (!id) throw new Error('Inicia sessão no Caçador.');
  return id;
}

/** Creates a one-time agent token. Only its SHA-256 digest is persisted. */
export const createCacadorDesktopAgentFn = createServerFn({ method: 'POST' })
  .inputValidator((input: unknown) => AgentSchema.parse(input))
  .handler(async ({ data }) => {
    const ownerId = await owner();
    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const { data: agent, error } = await adminClient().from('cacador_desktop_agents')
      .insert({ owner_id: ownerId, label: data.label, platform: data.platform, token_hash: tokenHash })
      .select('id,label,platform,status,created_at').single();
    if (error || !agent) throw new Error('Não foi possível registar o agente desktop.');
    return { agent, token };
  });

export const createCacadorDesktopTaskFn = createServerFn({ method: 'POST' })
  .inputValidator((input: unknown) => TaskSchema.parse(input))
  .handler(async ({ data }) => {
    const ownerId = await owner();
    const admin = adminClient();
    const { data: agent, error: agentError } = await admin.from('cacador_desktop_agents')
      .select('id').eq('id', data.agentId).eq('owner_id', ownerId).eq('status', 'active').maybeSingle();
    if (agentError || !agent) throw new Error('O agente não pertence a esta conta ou foi revogado.');
    const task = validateDesktopTask({
      applicationId: data.applicationId, objective: data.objective,
      workspaceId: data.workspaceId, actions: data.actions,
    }, DESKTOP_APPLICATIONS.map(app => app.id));
    const { data: saved, error } = await admin.from('cacador_desktop_tasks').insert({
      owner_id: ownerId, agent_id: agent.id, application_id: task.applicationId,
      workspace_id: task.workspaceId, objective: task.objective, actions: task.actions,
      idempotency_key: randomUUID(),
    }).select('id,application_id,objective,status,created_at,expires_at').single();
    if (error || !saved) throw new Error('Não foi possível guardar a tarefa para aprovação.');
    return saved;
  });

export const approveCacadorDesktopTaskFn = createServerFn({ method: 'POST' })
  .inputValidator((input: unknown) => z.object({ taskId: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    const ownerId = await owner();
    const admin = adminClient();
    const { data: task, error: taskError } = await admin.from('cacador_desktop_tasks')
      .select('agent_id').eq('id', data.taskId).eq('owner_id', ownerId)
      .eq('status', 'pending_approval').gt('expires_at', new Date().toISOString()).maybeSingle();
    if (taskError || !task) throw new Error('A tarefa expirou, já foi decidida ou não pertence a esta conta.');
    const { data: activeAgent, error: agentError } = await admin.from('cacador_desktop_agents')
      .select('id').eq('id', task.agent_id).eq('owner_id', ownerId).eq('status', 'active').maybeSingle();
    if (agentError || !activeAgent) throw new Error('O computador foi desligado ou revogado; não é possível aprovar esta tarefa.');
    const { data: queued, error } = await admin.from('cacador_desktop_tasks')
      .update({ status: 'queued', approved_at: new Date().toISOString() })
      .eq('id', data.taskId).eq('owner_id', ownerId).eq('agent_id', task.agent_id).eq('status', 'pending_approval')
      .gt('expires_at', new Date().toISOString())
      .select('id').maybeSingle();
    if (error || !queued) throw new Error('A tarefa expirou, já foi decidida ou não pertence a esta conta.');
    return { success: true };
  });

export const rejectCacadorDesktopTaskFn = createServerFn({ method: 'POST' })
  .inputValidator((input: unknown) => z.object({ taskId: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    const ownerId = await owner();
    const { data: rejected, error } = await adminClient().from('cacador_desktop_tasks')
      .update({ status: 'rejected' }).eq('id', data.taskId).eq('owner_id', ownerId)
      .eq('status', 'pending_approval').gt('expires_at', new Date().toISOString())
      .select('id').maybeSingle();
    if (error || !rejected) throw new Error('A tarefa já foi decidida, expirou ou não pertence a esta conta.');
    return { success: true };
  });

export const revokeCacadorDesktopAgentFn = createServerFn({ method: 'POST' })
  .inputValidator((input: unknown) => z.object({ agentId: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    const ownerId = await owner();
    const { data: revoked, error } = await adminClient().from('cacador_desktop_agents')
      .update({ status: 'revoked', revoked_at: new Date().toISOString() })
      .eq('id', data.agentId).eq('owner_id', ownerId).eq('status', 'active')
      .select('id').maybeSingle();
    if (error || !revoked) throw new Error('O agente já foi revogado ou não pertence a esta conta.');
    return { success: true };
  });
