import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { AlertTriangle, CheckCircle2, PlugZap, RefreshCw, ShieldCheck, Wrench, XCircle, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { executeCacadorMcpTool, getCacadorMcpTools, rejectCacadorMcpProposal } from '@/lib/cacador-mcp.functions';
import { askCacadorWithMcpFn } from '@/lib/cacador-mcp-ai.functions';

type McpTool = { name: string; description: string; inputSchema: unknown };
type McpServer = { id: string; name: string; connected: boolean; tools: McpTool[] };
type Proposal = { id: string; serverId: string; serverName: string; toolName: string; description: string; arguments: Record<string, unknown>; channelId?: string };
type WhatsAppChannel = { id: string; display_name: string; phone_number_id: string };

export function CacadorMcpPanel() {
  const [servers, setServers] = useState<McpServer[]>([]);
  const [whatsappChannels, setWhatsappChannels] = useState<WhatsAppChannel[]>([]);
  const [selectedChannelId, setSelectedChannelId] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [prompt, setPrompt] = useState('');
  const [aiAnswer, setAiAnswer] = useState('');
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [argumentsByTool, setArgumentsByTool] = useState<Record<string, string>>({});
  const [results, setResults] = useState<Record<string, string>>({});
  const refresh = async () => {
    setBusy(true); setMessage('');
    try {
      const [tools, channelsResult] = await Promise.all([
        getCacadorMcpTools(),
        supabase.from('whatsapp_business_channels').select('id, display_name, phone_number_id').eq('status', 'active').order('created_at', { ascending: true }),
      ]);
      setServers(tools as McpServer[]);
      const channels = (channelsResult.error ? [] : channelsResult.data ?? []) as WhatsAppChannel[];
      setWhatsappChannels(channels);
      setSelectedChannelId(current => channels.some(channel => channel.id === current) ? current : (channels[0]?.id ?? ''));
    }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível consultar os servidores MCP.'); }
    finally { setBusy(false); }
  };
  useEffect(() => { void refresh(); }, []);
  const askWithTools = async () => {
    if (!prompt.trim() || busy) return;
    setBusy(true); setMessage(''); setAiAnswer(''); setProposals([]);
    try {
      const result = await askCacadorWithMcpFn({ data: { message: prompt.trim(), ...(selectedChannelId ? { channelId: selectedChannelId } : {}) } });
      setAiAnswer(result.answer || (result.proposals.length ? 'O Caçador preparou ações para tua aprovação.' : 'Não foi devolvida uma resposta.'));
      setProposals(result.proposals);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível analisar o pedido com MCP.'); }
    finally { setBusy(false); }
  };
  const runTool = async (serverId: string, serverName: string, toolName: string, args: Record<string, unknown>, key: string, channelId?: string) => {
    if (!window.confirm('Autorizar a execução de ' + toolName + ' no servidor ' + serverName + '? A ferramenta pode alterar dados ou executar operações externas.')) return;
    setBusy(true);
    try {
      const result = await executeCacadorMcpTool({ data: { serverId, toolName, ...(serverId === 'whatsapp-meta' && channelId ? { channelId } : {}), arguments: args } });
      setResults(value => ({ ...value, [key]: result.content || (result.isError ? 'A ferramenta devolveu um erro.' : 'Executada sem texto de resposta.') }));
      setProposals(value => value.filter(item => item.id !== key));
    } catch (error) { setResults(value => ({ ...value, [key]: error instanceof Error ? error.message : 'Falha ao executar ferramenta MCP.' })); }
    finally { setBusy(false); }
  };
  const runProposal = async (item: Proposal) => {
    if (!window.confirm('Aprovas executar ' + item.toolName + ' em ' + item.serverName + '? Confirma os argumentos apresentados.')) return;
    setBusy(true);
    try {
      const result = await executeCacadorMcpTool({ data: { proposalId: item.id } });
      setResults(value => ({ ...value, [item.id]: result.content || (result.isError ? 'A ferramenta devolveu um erro.' : 'Executada sem texto de resposta.') }));
      setProposals(value => value.filter(proposal => proposal.id !== item.id));
    } catch (error) { setResults(value => ({ ...value, [item.id]: error instanceof Error ? error.message : 'Falha ao executar proposta MCP.' })); }
    finally { setBusy(false); }
  };
  const rejectProposal = async (item: Proposal) => {
    setBusy(true);
    try {
      await rejectCacadorMcpProposal({ data: { proposalId: item.id } });
      setProposals(value => value.filter(proposal => proposal.id !== item.id));
      setResults(value => ({ ...value, [item.id]: 'Proposta rejeitada.' }));
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível rejeitar a proposta.'); }
    finally { setBusy(false); }
  };
  const runManualTool = async (server: McpServer, tool: McpTool) => {
    if (server.id === 'whatsapp-meta') { setMessage('Para ações WhatsApp, pede ao Caçador para preparar uma proposta; a execução direta está bloqueada.'); return; }
    const key = server.id + ':' + tool.name;
    let args: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(argumentsByTool[key] || '{}');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Os argumentos têm de ser um objeto JSON.');
      args = parsed as Record<string, unknown>;
    } catch (error) { setResults(value => ({ ...value, [key]: error instanceof Error ? error.message : 'JSON inválido.' })); return; }
    await runTool(server.id, server.name, tool.name, args, key, selectedChannelId || undefined);
  };
  return <section className='space-y-4 rounded-lg border border-border p-4' aria-label='Ferramentas MCP'>
    <div className='flex items-center justify-between gap-3'><div><div className='flex items-center gap-2'><PlugZap className='size-5'/><h3 className='text-sm font-semibold'>Ferramentas externas · MCP</h3></div><p className='mt-1 text-xs text-muted-foreground'>O Caçador pode preparar chamadas às ferramentas ligadas. Nenhuma ação é executada sem a tua confirmação.</p></div><Button size='sm' variant='outline' onClick={() => void refresh()} disabled={busy}><RefreshCw className={busy ? 'animate-spin' : ''}/>Atualizar</Button></div>
    <div className='flex items-start gap-2 rounded-md bg-muted/50 p-3 text-xs'><ShieldCheck className='size-4 shrink-0'/><span>Tokens e endereços ficam no servidor. Só ferramentas incluídas na lista permitida são apresentadas. Revê sempre os argumentos antes de aprovar ações externas.</span></div>
    {whatsappChannels.length > 0 && <label className='block space-y-1 text-xs font-medium'>Canal WhatsApp para propostas e ações MCP<select className='w-full rounded-md border border-input bg-background p-2 text-xs' value={selectedChannelId} onChange={event => setSelectedChannelId(event.target.value)} disabled={busy}>{whatsappChannels.map(channel => <option key={channel.id} value={channel.id}>{channel.display_name} · {channel.phone_number_id}</option>)}</select></label>}
    <div className='space-y-2 rounded-md border border-border p-3'>
      <label className='block space-y-1 text-xs font-medium'>Pedir ao Caçador para usar ferramentas<textarea className='min-h-20 w-full rounded-md border border-input bg-background p-2 text-xs font-normal' value={prompt} onChange={event => setPrompt(event.target.value)} placeholder='Ex.: procura nos documentos a última proposta enviada ao cliente X.'/></label>
      <Button size='sm' onClick={() => void askWithTools()} disabled={busy || !prompt.trim()}><Sparkles/>Analisar e preparar ações</Button>
      {aiAnswer && <p className='whitespace-pre-wrap text-xs leading-relaxed' role='status'>{aiAnswer}</p>}
      {proposals.map(item => <div key={item.id} className='space-y-2 rounded-md bg-muted/40 p-3'>
        <div className='flex items-center gap-2 text-xs font-semibold'><Wrench className='size-3.5'/>{item.toolName}<span className='ml-auto text-muted-foreground'>{item.serverName}</span></div>
        {item.description && <p className='text-xs text-muted-foreground'>{item.description}</p>}
        <pre className='max-h-40 overflow-auto whitespace-pre-wrap rounded bg-background p-2 text-xs'>{JSON.stringify(item.arguments, null, 2)}</pre>
        <Button size='sm' variant='outline' disabled={busy} onClick={() => void runProposal(item)}>Confirmar e executar</Button><Button size='sm' variant='ghost' disabled={busy} onClick={() => void rejectProposal(item)}>Rejeitar</Button>
      </div>)}
      {Object.entries(results).map(([key, value]) => <pre key={key} className='max-h-40 overflow-auto whitespace-pre-wrap rounded bg-background p-2 text-xs' role='status'>{key}: {value}</pre>)}
    </div>
    {message && <p className='text-xs text-destructive' role='alert'>{message}</p>}
    {servers.length === 0 && !message && <p className='text-xs text-muted-foreground'>Ainda não há servidores MCP configurados. Define CACADOR_MCP_SERVERS_JSON no ambiente do servidor para registar os teus servidores.</p>}
    {servers.map(server => <div key={server.id} className='space-y-3 rounded-md border border-border p-3'>
      <div className='flex items-center gap-2 text-sm font-medium'>{server.connected ? <CheckCircle2 className='size-4 text-emerald-600'/> : <XCircle className='size-4 text-destructive'/>}{server.name}<span className='ml-auto text-xs text-muted-foreground'>{server.connected ? server.tools.length + ' ferramenta(s)' : 'Desligado'}</span></div>
      {!server.connected && <p className='text-xs text-muted-foreground'>Não foi possível estabelecer sessão com este servidor MCP. Verifica URL, token e compatibilidade HTTP.</p>}
      {server.tools.map(tool => { const key = server.id + ':' + tool.name; return <div key={key} className='space-y-2 rounded-md bg-muted/30 p-3'>
        <div className='flex items-center gap-2'><Wrench className='size-3.5'/><strong className='text-xs'>{tool.name}</strong></div>
        {tool.description && <p className='text-xs text-muted-foreground'>{tool.description}</p>}
        <label className='block space-y-1 text-xs'>Argumentos JSON<textarea className='min-h-20 w-full rounded-md border border-input bg-background p-2 font-mono text-xs' value={argumentsByTool[key] ?? '{}'} onChange={event => setArgumentsByTool(value => ({ ...value, [key]: event.target.value }))}/></label>
        <Button size='sm' variant='outline' disabled={busy} onClick={() => void runManualTool(server, tool)}><Wrench/>Executar com confirmação</Button>
      </div>; })}
      {server.connected && server.tools.length === 0 && <p className='text-xs text-muted-foreground'>Ligado, mas sem ferramentas autorizadas na lista permitida.</p>}
    </div>)}
    {whatsappChannels.length === 0 && <p className='text-xs text-muted-foreground'>Sem canais Business multi-tenant ativos visíveis; as ferramentas WhatsApp mantêm apenas a configuração legada do servidor.</p>}
    <p className='flex items-start gap-2 text-xs text-muted-foreground'><AlertTriangle className='size-4 shrink-0'/>Não configures servidores MCP desconhecidos. Uma ferramenta pode modificar ou apagar dados nos serviços ligados.</p>
  </section>;
}