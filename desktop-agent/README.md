# Caçador Desktop Agent (Windows — primeira versão)

O agente liga-se ao endpoint Supabase por HTTPS e consulta tarefas da conta. Só recebe tarefas depois de o proprietário as criar e aprovar no painel. O token é emitido uma única vez, guardado apenas como SHA-256 no servidor e pode ser revogado pelo proprietário.

## Instalação

1. Instala Python 3.10+ no computador Windows.
2. Cria um ambiente virtual: `python -m venv .venv`.
3. Ativa-o e instala: `python -m pip install -r requirements.txt`.
4. Define as variáveis de ambiente abaixo com os valores apresentados ao criar o agente no Caçador.
5. Define as variáveis numa janela PowerShell (substitui os valores pelos dados mostrados no painel e pelo URL HTTPS do teu projeto):

   ```powershell
   $env:CACADOR_SUPABASE_URL="https://<project-ref>.supabase.co"
   $env:CACADOR_DESKTOP_AGENT_ID="<agent-id>"
   $env:CACADOR_DESKTOP_AGENT_TOKEN="<token-mostrado-uma-vez>"
   ```

6. Abre LibreOffice, Shotcut ou Blender e deixa a respetiva janela em primeiro plano.
7. Executa `python cacador_agent.py`.

## Variáveis

- `CACADOR_SUPABASE_URL`: URL público HTTPS do projeto Supabase.
- `CACADOR_DESKTOP_AGENT_ID`: ID do agente criado no painel.
- `CACADOR_DESKTOP_AGENT_TOKEN`: token secreto mostrado uma única vez.
- `CACADOR_DESKTOP_POLL_SECONDS`: intervalo opcional entre 2 e 15 segundos (predefinição 4).
- `CACADOR_DESKTOP_SCREENSHOT_DIR`: pasta local opcional para capturas de ecrã.

## Limites de segurança

- Esta versão só suporta Windows e as aplicações LibreOffice, Shotcut e Blender.
- Confirma o fragmento de título registado pelo proprietário antes de cada ação; não inicia programas nem executa shell, scripts, URLs ou comandos arbitrários.
- Só aceita `observe`, cliques com coordenadas dentro do ecrã, introdução de texto limitada, teclas permitidas e esperas curtas.
- A tarefa completa tem de ser aprovada no painel antes de entrar na fila.
- `observe` guarda a captura localmente; não a envia para a nuvem.
- O identificador `workspace_id` ainda não é um sandbox de ficheiros. Não há OCR, árvore de acessibilidade nem planeamento visual automático; as coordenadas têm de ser revistas pelo proprietário.
- O agente valida o token e a autorização da aplicação antes de cada ação; revogar o agente ou a aplicação impede a ação seguinte e permite apenas fechar como falha a tarefa já reclamada.
- O agente não contorna diálogos de segurança, autenticação, CAPTCHA, permissões ou confirmações do próprio software.
- Mantém o computador desbloqueado apenas enquanto pretendes que o agente trabalhe. Ctrl+C termina o runner; revogar o agente no painel corta o acesso futuro.

Esta é uma primeira implementação limitada, não um controlo universal de qualquer aplicação. A compatibilidade macOS/Linux, identificação visual inteligente e testes em máquinas reais ficam para fases posteriores.
