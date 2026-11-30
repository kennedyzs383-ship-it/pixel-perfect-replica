import { createServerFn } from '@tanstack/react-start';
import { getRequest, setResponseHeader } from '@tanstack/react-start/server';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { createClient } from '@supabase/supabase-js';
import { getCacadorUserId } from './cacador-auth.server';
import { DESKTOP_APPLICATIONS, validateDesktopTask } from './cacador-desktop-contract';

const AgentSchema = z.object({ label: z.string().trim().min(1).max(80), platform: z.literal('windows') });
const TaskSchema = z.object({ agentId: z.string().uuid(), applicationId: z.string().min(2).max(40), objective: z.string().min(1).max(500), workspaceId: z.string().min(8).max(80), actions: z.array(z.unknown()).min(1).max(20) });
const ApplicationSchema = z.object({ displayName: z.string().trim().min(1).max(80), windowTitleContains: z.string().trim().min(1).max(120) });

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

/** Owner registers an additional application by its visible window title. */
export const createCacadorDesktopApplicationFn = createServerFn({ method: 'POST' })
  .inputValidator((input: unknown) => ApplicationSchema.parse(input))
  .handler(async ({ data }) => {
    const ownerId = await owner();
    const applicationId = data.displayName.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    if (!/^[a-z][a-z0-9-]{1,39}$/.test(applicationId) || DESKTOP_APPLICATIONS.some(app => app.id === applicationId)) {
      throw new Error('O nome desta aplicação não gera um identificador válido ou já está reservado.');
    }
    const { data: saved, error } = await adminClient().from('cacador_desktop_applications')
      .insert({ owner_id: ownerId, application_id: applicationId, display_name: data.displayName, window_title_contains: data.windowTitleContains })
      .select('id,application_id,display_name,window_title_contains,platform,status,created_at').single();
    if (error || !saved) throw new Error('Não foi possível registar esta aplicação desktop.');
    return saved;
  });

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
    // Validate the action envelope before any database access; ownership is checked below.
    validateDesktopTask({ applicationId: data.applicationId, objective: data.objective, workspaceId: data.workspaceId, actions: data.actions }, [data.applicationId]);
    const admin = adminClient();
    const { data: agent, error: agentError } = await admin.from('cacador_desktop_agents')
      .select('id').eq('id', data.agentId).eq('owner_id', ownerId).eq('status', 'active').maybeSingle();
    if (agentError || !agent) throw new Error('O agente não pertence a esta conta ou foi revogado.');
    const builtIn = DESKTOP_APPLICATIONS.find(app => app.id === data.applicationId);
    let titleFragment = builtIn?.windowTitleContains;
    let enabledIds = DESKTOP_APPLICATIONS.map(app => app.id);
    if (!builtIn) {
      const { data: customApp, error: appError } = await admin.from('cacador_desktop_applications')
        .select('application_id,window_title_contains').eq('owner_id', ownerId)
        .eq('application_id', data.applicationId).eq('status', 'active').maybeSingle();
      if (appError || !customApp) throw new Error('A aplicação não está registada e ativa na allowlist desta conta.');
      titleFragment = customApp.window_title_contains;
      enabledIds = [...enabledIds, customApp.application_id];
    }
    if (typeof titleFragment !== 'string' || !titleFragment.trim()) throw new Error('Não foi possível resolver o título da janela autorizado para esta aplicação.');
    const task = validateDesktopTask({
      applicationId: data.applicationId, objective: data.objective,
      workspaceId: data.workspaceId, actions: data.actions,
    }, enabledIds);
    const { data: saved, error } = await admin.from('cacador_desktop_tasks').insert({
      owner_id: ownerId, agent_id: agent.id, application_id: task.applicationId,
      application_title_contains: titleFragment, workspace_id: task.workspaceId,
      objective: task.objective, actions: task.actions, idempotency_key: randomUUID(),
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
      .select('agent_id,application_id').eq('id', data.taskId).eq('owner_id', ownerId)
      .eq('status', 'pending_approval').gt('expires_at', new Date().toISOString()).maybeSingle();
    if (taskError || !task) throw new Error('A tarefa expirou, já foi decidida ou não pertence a esta conta.');
    if (!DESKTOP_APPLICATIONS.some(app => app.id === task.application_id)) {
      const { data: activeApp, error: appError } = await admin.from('cacador_desktop_applications')
        .select('id').eq('owner_id', ownerId).eq('application_id', task.application_id).eq('status', 'active').maybeSingle();
      if (appError || !activeApp) throw new Error('A aplicação foi revogada ou já não está autorizada.');
    }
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

export const revokeCacadorDesktopApplicationFn = createServerFn({ method: 'POST' })
  .inputValidator((input: unknown) => z.object({ applicationId: z.string().min(2).max(40) }).parse(input))
  .handler(async ({ data }) => {
    const ownerId = await owner();
    const { data: revoked, error } = await adminClient().from('cacador_desktop_applications')
      .update({ status: 'revoked', revoked_at: new Date().toISOString() })
      .eq('owner_id', ownerId).eq('application_id', data.applicationId).eq('status', 'active')
      .select('id').maybeSingle();
    if (error || !revoked) throw new Error('A aplicação já foi revogada ou não pertence a esta conta.');
    await adminClient().from('cacador_desktop_tasks')
      .update({ status: 'cancelled', failure_reason: 'Aplicação revogada pelo proprietário.' })
      .eq('owner_id', ownerId).eq('application_id', data.applicationId).in('status', ['pending_approval', 'queued']);
    return { success: true };
  });
