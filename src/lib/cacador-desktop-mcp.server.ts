import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { DESKTOP_APPLICATIONS, validateDesktopTask } from './cacador-desktop-contract';

const UUID = z.string().uuid();
const DesktopProposalSchema = z.object({
  agent_id: UUID,
  application_id: z.string().min(2).max(40),
  objective: z.string().min(1).max(500),
  workspace_id: z.string().min(8).max(80),
  actions: z.array(z.unknown()).min(1).max(20),
}).strict();

export const CACADOR_DESKTOP_MCP_TOOLS = [{
  name: 'prepare_desktop_task',
  description: 'Prepara uma tarefa limitada para uma aplicação desktop ligada. Esta ferramenta NÃO executa ações. Depois da aprovação desta proposta MCP, a tarefa continua pendente e exige uma segunda aprovação explícita do proprietário no painel desktop.',
  inputSchema: {
    type: 'object', additionalProperties: false,
    properties: {
      agent_id: { type: 'string', format: 'uuid', description: 'ID do computador/agente ativo do proprietário.' },
      application_id: { type: 'string', minLength: 2, maxLength: 40, description: 'ID de uma aplicação integrada ou registada pelo proprietário.' },
      objective: { type: 'string', minLength: 1, maxLength: 500 },
      workspace_id: { type: 'string', minLength: 8, maxLength: 80 },
      actions: { type: 'array', minItems: 1, maxItems: 20, items: { oneOf: [
        { type: 'object', additionalProperties: false, properties: { type: { const: 'observe' } }, required: ['type'] },
        { type: 'object', additionalProperties: false, properties: { type: { const: 'click' }, x: { type: 'integer', minimum: 0, maximum: 10000 }, y: { type: 'integer', minimum: 0, maximum: 10000 } }, required: ['type','x','y'] },
        { type: 'object', additionalProperties: false, properties: { type: { const: 'type' }, text: { type: 'string', minLength: 1, maxLength: 4000 } }, required: ['type','text'] },
        { type: 'object', additionalProperties: false, properties: { type: { const: 'press' }, key: { type: 'string', enum: ['ENTER','TAB','ESCAPE','CTRL+S','CTRL+Z'] } }, required: ['type','key'] },
        { type: 'object', additionalProperties: false, properties: { type: { const: 'wait' }, milliseconds: { type: 'integer', minimum: 0, maximum: 5000 } }, required: ['type','milliseconds'] },
      ] } },
    },
    required: ['agent_id','application_id','objective','workspace_id','actions'],
  },
}];

export async function prepareCacadorDesktopTaskFromMcp(input: unknown, ownerId: string) {
  const parsed = DesktopProposalSchema.parse(input);
  // Reject malformed or dangerous actions before any database access.
  validateDesktopTask({
    applicationId: parsed.application_id, objective: parsed.objective,
    workspaceId: parsed.workspace_id, actions: parsed.actions,
  }, [parsed.application_id]);
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('A fila desktop segura não está configurada.');
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const builtIn = DESKTOP_APPLICATIONS.find(app => app.id === parsed.application_id);
  let titleFragment = builtIn?.windowTitleContains;
  let enabledIds = DESKTOP_APPLICATIONS.map(app => app.id);
  if (!builtIn) {
    const { data: customApp, error: appError } = await admin.from('cacador_desktop_applications')
      .select('application_id,window_title_contains').eq('owner_id', ownerId)
      .eq('application_id', parsed.application_id).eq('status', 'active').maybeSingle();
    if (appError || !customApp) throw new Error('A aplicação não está registada e ativa na allowlist desta conta.');
    titleFragment = customApp.window_title_contains;
    enabledIds = [...enabledIds, customApp.application_id];
  }
  if (typeof titleFragment !== 'string' || !titleFragment.trim()) throw new Error('Não foi possível resolver o título da janela autorizado para esta aplicação.');
  const task = validateDesktopTask({
    applicationId: parsed.application_id, objective: parsed.objective,
    workspaceId: parsed.workspace_id, actions: parsed.actions,
  }, enabledIds);
  const { data: agent, error: agentError } = await admin.from('cacador_desktop_agents')
    .select('id').eq('id', parsed.agent_id).eq('owner_id', ownerId).eq('status', 'active').maybeSingle();
  if (agentError || !agent) throw new Error('O agente desktop não pertence ao proprietário autenticado ou foi revogado.');
  const { data: saved, error } = await admin.from('cacador_desktop_tasks').insert({
    owner_id: ownerId, agent_id: agent.id, application_id: task.applicationId, application_title_contains: titleFragment,
    workspace_id: task.workspaceId, objective: task.objective, actions: task.actions,
    idempotency_key: randomUUID(),
  }).select('id').single();
  if (error || !saved) throw new Error('Não foi possível guardar a tarefa desktop pendente de aprovação.');
  return { isError: false, content: 'Tarefa desktop ' + saved.id + ' preparada para ' + task.applicationId + '. Ainda está pendente de aprovação do proprietário no painel desktop; nenhuma ação foi executada.' };
}
