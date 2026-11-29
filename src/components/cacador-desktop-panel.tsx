import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { approveCacadorDesktopTaskFn, createCacadorDesktopAgentFn, createCacadorDesktopApplicationFn, createCacadorDesktopTaskFn, rejectCacadorDesktopTaskFn, revokeCacadorDesktopAgentFn, revokeCacadorDesktopApplicationFn } from '@/lib/cacador-desktop.functions';
import { Monitor, ShieldCheck, Copy, RefreshCw, XCircle, CheckCircle2 } from 'lucide-react';

type Agent = { id: string; label: string; platform: string; status: string; last_seen_at?: string | null };
type Task = { id: string; application_id: string; objective: string; status: string; created_at: string; expires_at: string; actions: unknown[]; result?: unknown; failure_reason?: string | null };
type CustomApp = { id: string; application_id: string; display_name: string; window_title_contains: string; platform: string; status: string };

export function CacadorDesktopPanel() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [customApps, setCustomApps] = useState<CustomApp[]>([]);
  const [customAppName, setCustomAppName] = useState('');
  const [customWindowTitle, setCustomWindowTitle] = useState('');
  const [label, setLabel] = useState('O meu computador');
  const [platform, setPlatform] = useState<'windows'>('windows');
  const [selectedAgent, setSelectedAgent] = useState('');
  const [applicationId, setApplicationId] = useState('libreoffice');
  const [objective, setObjective] = useState('Criar um rascunho no documento aberto');
  const [actionsJson, setActionsJson] = useState('[\\n  { "type": "observe" }\\n]');
  const [oneTimeToken, setOneTimeToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const refresh = async () => {
    setBusy(true); setMessage('');
    try {
      const [agentResult, taskResult, appResult] = await Promise.all([
        supabase.from('cacador_desktop_agents').select('id,label,platform,status,last_seen_at').order('created_at', { ascending: false }),
        supabase.from('cacador_desktop_tasks').select('id,application_id,objective,status,created_at,expires_at,actions,result,failure_reason').order('created_at', { ascending: false }).limit(30),
        supabase.from('cacador_desktop_applications').select('id,application_id,display_name,window_title_contains,platform,status').order('display_name'),
      ]);
      if (agentResult.error) throw agentResult.error;
      if (taskResult.error) throw taskResult.error;
      if (appResult.error) throw appResult.error;
      const nextAgents = (agentResult.data ?? []) as Agent[];
      setAgents(nextAgents); setTasks((taskResult.data ?? []) as Task[]); setCustomApps((appResult.data ?? []) as CustomApp[]);
      setSelectedAgent(current => nextAgents.some(agent => agent.id === current && agent.status === 'active') ? current : (nextAgents.find(agent => agent.status === 'active')?.id ?? ''));
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível atualizar os agentes desktop.'); }
    finally { setBusy(false); }
  };
  useEffect(() => { void refresh(); }, []);

  const createAgent = async () => {
    if (!label.trim() || busy) return;
    setBusy(true); setMessage(''); setOneTimeToken('');
    try {
      const result = await createCacadorDesktopAgentFn({ data: { label: label.trim(), platform } });
      setOneTimeToken(result.token);
      setSelectedAgent(result.agent.id);
      setMessage('Agente registado. Copia o token agora: não voltará a ser mostrado.');
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível criar o agente.'); }
    finally { setBusy(false); }
  };
  const createApplication = async () => {
    if (!customAppName.trim() || !customWindowTitle.trim() || busy) return;
    setBusy(true); setMessage('');
    try {
      const saved = await createCacadorDesktopApplicationFn({ data: { displayName: customAppName.trim(), windowTitleContains: customWindowTitle.trim() } });
      setApplicationId(saved.application_id);
      setCustomAppName(''); setCustomWindowTitle('');
      setMessage('Aplicação registada na allowlist desta conta.');
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível registar a aplicação.'); }
    finally { setBusy(false); }
  };
  const createTask = async () => {
    if (!selectedAgent || !objective.trim() || busy) return;
    let actions: unknown;
    try { actions = JSON.parse(actionsJson); } catch { setMessage('As ações têm de estar em JSON válido.'); return; }
    if (!Array.isArray(actions)) { setMessage('As ações têm de ser uma lista JSON.'); return; }
    setBusy(true); setMessage('');
    try {
      await createCacadorDesktopTaskFn({ data: { agentId: selectedAgent, applicationId, objective: objective.trim(), workspaceId: selectedAgent, actions } });
      setMessage('Tarefa guardada como pendente. Ainda não foi enviada ao computador.');
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível preparar a tarefa.'); }
    finally { setBusy(false); }
  };
  const decide = async (taskId: string, approve: boolean) => {
    setBusy(true); setMessage('');
    try {
      if (approve) await approveCacadorDesktopTaskFn({ data: { taskId } });
      else await rejectCacadorDesktopTaskFn({ data: { taskId } });
      setMessage(approve ? 'Tarefa aprovada e colocada na fila do agente.' : 'Tarefa rejeitada.');
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível atualizar a tarefa.'); }
    finally { setBusy(false); }
  };
  const revokeApplication = async (applicationId: string) => {
    if (!window.confirm('Revogar esta aplicação? Novas tarefas deixarão de ser aprovadas ou executadas.')) return;
    setBusy(true);
    try { await revokeCacadorDesktopApplicationFn({ data: { applicationId } }); await refresh(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível revogar a aplicação.'); }
    finally { setBusy(false); }
  };
  const revoke = async (agentId: string) => {
    if (!window.confirm('Revogar este agente? Deixará de poder receber tarefas novas.')) return;
    setBusy(true);
    try { await revokeCacadorDesktopAgentFn({ data: { agentId } }); setOneTimeToken(''); await refresh(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível revogar o agente.'); }
    finally { setBusy(false); }
  };

  return <section className='space-y-4 rounded-lg border border-border p-4' aria-label='Controlo de aplicações desktop'>
    <div className='flex items-center justify-between gap-3'><div><div className='flex items-center gap-2'><Monitor className='size-5'/><h3 className='text-sm font-semibold'>Controlo de aplicações sem MCP</h3></div><p className='mt-1 text-xs text-muted-foreground'>Liga um computador teu. As tarefas só chegam ao agente depois da tua aprovação explícita.</p></div><Button size='sm' variant='outline' onClick={() => void refresh()} disabled={busy}><RefreshCw className={busy ? 'animate-spin' : ''}/>Atualizar</Button></div>
    <div className='flex items-start gap-2 rounded-md bg-muted/50 p-3 text-xs'><ShieldCheck className='size-4 shrink-0'/><span>O agente usa um token individual revogável. O servidor guarda apenas o hash. Não executa shell nem inicia aplicações; confirma a janela ativa e limita as ações ao contrato aprovado.</span></div>
    <div className='grid gap-2 sm:grid-cols-3'>
      <label className='space-y-1 text-xs'>Nome do computador<input className='w-full rounded-md border border-input bg-background p-2' value={label} onChange={event => setLabel(event.target.value)} maxLength={80}/></label>
      <label className='space-y-1 text-xs'>Sistema operativo<select className='w-full rounded-md border border-input bg-background p-2' value={platform} onChange={event => setPlatform(event.target.value as 'windows')}><option value='windows'>Windows (runner inicial)</option><option value='macos' disabled>macOS (em preparação)</option><option value='linux' disabled>Linux (em preparação)</option></select></label>
      <div className='flex items-end'><Button size='sm' onClick={() => void createAgent()} disabled={busy || !label.trim()}>Registar computador</Button></div>
    </div>
    {oneTimeToken && <div className='space-y-2 rounded-md border border-amber-500/40 p-3'><b className='text-xs'>Credenciais do agente (token apresentado uma única vez)</b><label className='block space-y-1 text-xs'>Agent ID<code className='block break-all rounded bg-muted p-2'>{selectedAgent}</code><Button size='sm' variant='outline' onClick={() => void navigator.clipboard.writeText(selectedAgent)}><Copy/>Copiar ID</Button></label><label className='block space-y-1 text-xs'>Token secreto<code className='block break-all rounded bg-muted p-2'>{oneTimeToken}</code><Button size='sm' variant='outline' onClick={() => void navigator.clipboard.writeText(oneTimeToken)}><Copy/>Copiar token</Button></label><p className='text-xs text-muted-foreground'>Guarda-o num gestor de segredos. Não o publiques nem o envies a terceiros.</p></div>}
    {agents.length > 0 && <div className='space-y-2'><b className='text-xs'>Computadores ligados</b>{agents.map(agent => <div key={agent.id} className='flex items-center gap-2 rounded-md border border-border p-2 text-xs'><Monitor className='size-4'/><span className='min-w-0 flex-1'><b>{agent.label}</b><span className='block text-muted-foreground'>{agent.platform} · {agent.status}{agent.last_seen_at ? ' · visto ' + new Date(agent.last_seen_at).toLocaleString('pt-PT') : ' · ainda sem ligação'}</span><code className='block break-all text-[10px] text-muted-foreground'>{agent.id}</code></span>{agent.status === 'active' && <Button size='sm' variant='ghost' disabled={busy} onClick={() => void revoke(agent.id)}><XCircle/>Revogar</Button>}</div>)}</div>}
    <div className='space-y-2 rounded-md border border-border p-3'><b className='text-xs'>Registar outra aplicação Windows</b><div className='grid gap-2 sm:grid-cols-2'><label className='space-y-1 text-xs'>Nome da aplicação<input className='w-full rounded-md border border-input bg-background p-2' value={customAppName} onChange={event => setCustomAppName(event.target.value)} maxLength={80} placeholder='Ex.: Google Chrome'/></label><label className='space-y-1 text-xs'>Texto presente no título da janela<input className='w-full rounded-md border border-input bg-background p-2' value={customWindowTitle} onChange={event => setCustomWindowTitle(event.target.value)} maxLength={120} placeholder='Ex.: Google Chrome'/></label></div><Button size='sm' variant='outline' onClick={() => void createApplication()} disabled={busy || !customAppName.trim() || !customWindowTitle.trim()}>Adicionar à allowlist</Button><p className='text-xs text-muted-foreground'>O agente só atua quando o título da janela ativa contém exatamente este texto. Regista apenas aplicações que reconheces e controlas.</p>{customApps.filter(app => app.status === 'active').map(app => <div key={app.id} className='flex items-center gap-2 rounded border border-border p-2 text-xs'><span className='min-w-0 flex-1'><b>{app.display_name}</b><span className='block text-muted-foreground'>ID: {app.application_id} · Janela: {app.window_title_contains}</span></span><Button size='sm' variant='ghost' disabled={busy} onClick={() => void revokeApplication(app.application_id)}><XCircle/>Revogar</Button></div>)}</div>
    <div className='space-y-2 rounded-md border border-border p-3'><b className='text-xs'>Preparar uma tarefa</b><div className='grid gap-2 sm:grid-cols-2'><label className='space-y-1 text-xs'>Computador<select className='w-full rounded-md border border-input bg-background p-2' value={selectedAgent} onChange={event => setSelectedAgent(event.target.value)}><option value=''>Selecionar agente</option>{agents.filter(agent => agent.status === 'active').map(agent => <option key={agent.id} value={agent.id}>{agent.label}</option>)}</select></label><label className='space-y-1 text-xs'>Aplicação<select className='w-full rounded-md border border-input bg-background p-2' value={applicationId} onChange={event => setApplicationId(event.target.value)}><option value='libreoffice'>LibreOffice</option><option value='shotcut'>Shotcut</option><option value='blender'>Blender</option>{customApps.filter(app => app.status === 'active').map(app => <option key={app.id} value={app.application_id}>{app.display_name}</option>)}</select></label></div><label className='block space-y-1 text-xs'>Objetivo<input className='w-full rounded-md border border-input bg-background p-2' value={objective} onChange={event => setObjective(event.target.value)} maxLength={500}/></label><label className='block space-y-1 text-xs'>Ações permitidas (JSON)<textarea className='min-h-24 w-full rounded-md border border-input bg-background p-2 font-mono text-xs' value={actionsJson} onChange={event => setActionsJson(event.target.value)}/></label><Button size='sm' onClick={() => void createTask()} disabled={busy || !selectedAgent || !objective.trim()}>Guardar para aprovação</Button></div>
    {tasks.length > 0 && <div className='space-y-2'><b className='text-xs'>Fila e histórico recente</b>{tasks.map(task => <div key={task.id} className='space-y-2 rounded-md border border-border p-3'><div className='flex items-center gap-2 text-xs'><b>{task.application_id}</b><span className='ml-auto rounded bg-muted px-2 py-1'>{task.status}</span></div><p className='text-xs'>{task.objective}</p><pre className='max-h-32 overflow-auto whitespace-pre-wrap rounded bg-muted p-2 text-[11px]'>{JSON.stringify(task.actions, null, 2)}</pre>{task.status === 'pending_approval' && <div className='flex gap-2'><Button size='sm' disabled={busy} onClick={() => void decide(task.id,true)}><CheckCircle2/>Aprovar tarefa</Button><Button size='sm' variant='outline' disabled={busy} onClick={() => void decide(task.id,false)}>Rejeitar</Button></div>}{task.status === 'queued' && <p className='text-xs text-muted-foreground'>Aprovada; aguarda o agente local.</p>}{task.status === 'running' && <p className='text-xs text-muted-foreground'>O agente está a executar esta tarefa aprovada.</p>}{task.status === 'completed' && <p className='text-xs text-muted-foreground'>Concluída pelo agente.</p>}{task.failure_reason && <p className='text-xs text-destructive'>Falha: {task.failure_reason}</p>}{task.result && <pre className='max-h-32 overflow-auto whitespace-pre-wrap rounded bg-muted p-2 text-[11px]'>{JSON.stringify(task.result, null, 2)}</pre>}</div>)}</div>}
    {message && <p className='text-xs' role='status'>{message}</p>}
    <p className='text-xs text-muted-foreground'>Runner inicial: Windows, com LibreOffice, Shotcut, Blender e outras aplicações que registares pela identificação do título da janela. O agente local está no repositório em <code>desktop-agent/</code>. macOS/Linux ainda não estão disponíveis. O workspace é, por agora, apenas um identificador; não é ainda um sandbox de ficheiros. Revê cuidadosamente ações de gravação.</p>
  </section>;
}
