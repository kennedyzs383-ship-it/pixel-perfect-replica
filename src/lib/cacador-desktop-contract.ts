/**
 * Contrato seguro para tarefas de controlo gráfico do Caçador.
 *
 * Este módulo valida pedidos; não controla o desktop nem executa comandos.
 * A execução real exige um runner isolado, autenticado e ligado pelo proprietário.
 */
export type DesktopAction =
  | { type: 'observe' }
  | { type: 'click'; target: string }
  | { type: 'click'; x: number; y: number }
  | { type: 'type'; text: string }
  | { type: 'press'; key: 'ENTER' | 'TAB' | 'ESCAPE' | 'CTRL+S' | 'CTRL+Z' }
  | { type: 'wait'; milliseconds: number };

export type DesktopTask = {
  applicationId: string;
  objective: string;
  workspaceId: string;
  actions: DesktopAction[];
};

export type DesktopApplicationCapability = {
  id: string;
  label: string;
  platforms: Array<'windows' | 'macos' | 'linux'>;
  control: 'accessibility' | 'visual' | 'browser';
  capabilities: string[];
  requiresApprovalFor: string[];
};

export const DESKTOP_APPLICATIONS: readonly DesktopApplicationCapability[] = [
  {
    id: 'libreoffice',
    label: 'LibreOffice',
    platforms: ['windows', 'macos', 'linux'],
    control: 'accessibility',
    capabilities: ['inspect-window', 'create-document', 'edit-document', 'save-workspace'],
    requiresApprovalFor: ['overwrite', 'export', 'send', 'publish', 'delete'],
  },
  {
    id: 'shotcut',
    label: 'Shotcut',
    platforms: ['windows', 'macos', 'linux'],
    control: 'visual',
    capabilities: ['inspect-window', 'open-project', 'edit-timeline', 'preview'],
    requiresApprovalFor: ['overwrite', 'export', 'publish', 'delete'],
  },
  {
    id: 'blender',
    label: 'Blender',
    platforms: ['windows', 'macos', 'linux'],
    control: 'accessibility',
    capabilities: ['inspect-window', 'open-project', 'edit-scene', 'preview'],
    requiresApprovalFor: ['overwrite', 'render', 'export', 'publish', 'delete'],
  },
] as const;

const APP_ID = /^[a-z][a-z0-9-]{1,39}$/;
const WORKSPACE_ID = /^[a-zA-Z0-9_-]{8,80}$/;
const SAFE_KEYS = new Set(['ENTER', 'TAB', 'ESCAPE', 'CTRL+S', 'CTRL+Z']);
const MAX_ACTIONS = 20;
const MAX_TEXT = 4000;

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Valida envelope e ações sem aceitar comandos shell, URLs ou executáveis livres. */
export function validateDesktopTask(input: unknown, enabledApplicationIds: readonly string[]): DesktopTask {
  if (!record(input)) throw new Error('A tarefa desktop tem de ser um objeto.');
  if (Object.keys(input).some(key => !['applicationId', 'objective', 'workspaceId', 'actions'].includes(key))) throw new Error('A tarefa contém campos não permitidos.');
  const { applicationId, objective, workspaceId, actions } = input;
  if (typeof applicationId !== 'string' || !APP_ID.test(applicationId) || !enabledApplicationIds.includes(applicationId)) {
    throw new Error('A aplicação não está registada e autorizada para este proprietário.');
  }
  if (typeof objective !== 'string' || !objective.trim() || objective.length > 500) {
    throw new Error('Indica um objetivo válido com até 500 caracteres.');
  }
  if (typeof workspaceId !== 'string' || !WORKSPACE_ID.test(workspaceId)) {
    throw new Error('Workspace inválido.');
  }
  if (!Array.isArray(actions) || actions.length < 1 || actions.length > MAX_ACTIONS) {
    throw new Error('A tarefa deve conter entre 1 e 20 ações.');
  }

  const validated = actions.map((action): DesktopAction => {
    if (!record(action) || typeof action.type !== 'string') throw new Error('Ação desktop inválida.');
    switch (action.type) {
      case 'observe':
        if (Object.keys(action).length !== 1) throw new Error('A ação observe contém campos não permitidos.');
        return { type: 'observe' };
      case 'click': {
        if (typeof action.target === 'string' && Object.keys(action).every(key => ['type', 'target'].includes(key)) && /^[a-zA-Z0-9_.:-]{1,120}$/.test(action.target)) {
          return { type: 'click', target: action.target };
        }
        if (Object.keys(action).every(key => ['type', 'x', 'y'].includes(key)) &&
            typeof action.x === 'number' && Number.isInteger(action.x) && action.x >= 0 && action.x <= 10000 &&
            typeof action.y === 'number' && Number.isInteger(action.y) && action.y >= 0 && action.y <= 10000) {
          return { type: 'click', x: action.x, y: action.y };
        }
        throw new Error('O clique exige um identificador permitido ou coordenadas inteiras dentro do limite.');
      }
      case 'type':
        if (Object.keys(action).some(key => !['type', 'text'].includes(key)) || typeof action.text !== 'string' || !action.text.length || action.text.length > MAX_TEXT) {
          throw new Error('Texto de entrada inválido ou demasiado longo.');
        }
        return { type: 'type', text: action.text };
      case 'press':
        if (Object.keys(action).some(key => !['type', 'key'].includes(key)) || typeof action.key !== 'string' || !SAFE_KEYS.has(action.key)) {
          throw new Error('Tecla não permitida.');
        }
        return { type: 'press', key: action.key as 'ENTER' | 'TAB' | 'ESCAPE' | 'CTRL+S' | 'CTRL+Z' };
      case 'wait':
        if (Object.keys(action).some(key => !['type', 'milliseconds'].includes(key)) || typeof action.milliseconds !== 'number' || !Number.isInteger(action.milliseconds) || action.milliseconds < 0 || action.milliseconds > 5000) {
          throw new Error('A espera deve estar entre 0 e 5000 milissegundos.');
        }
        return { type: 'wait', milliseconds: action.milliseconds };
      default:
        throw new Error('Tipo de ação desktop não suportado.');
    }
  });

  return { applicationId, objective: objective.trim(), workspaceId, actions: validated };
}
