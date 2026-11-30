# Caçador — controlo seguro de aplicações

## Objetivo

Adicionar ao Caçador uma camada de execução de tarefas em aplicações reais (desktop, CLI e serviços), sem criar um segundo cérebro. O cérebro selecionado pelo proprietário continua a decidir o que fazer; esta camada apenas descobre capacidades, prepara operações, pede aprovação e executa ferramentas autorizadas.

## Integração com a arquitetura existente

- Reutilizar o registo MCP já existente e a política `allowedTools` por servidor.
- Registar adaptadores de aplicações como servidores/capacidades MCP identificáveis (por exemplo, `shotcut`, `libreoffice`, `blender`), sem acoplar a lógica ao Z Router, Lovable ou a um fornecedor específico.
- Manter a seleção do cérebro independente por canal WhatsApp. O worker WhatsApp continua a processar a inbox; não ganha acesso direto à execução de ferramentas.
- Toda a execução com efeitos passa pelo fluxo de propostas MCP persistidas já usado pelo Caçador: preparar → rever → aprovar/rejeitar → executar no servidor.

## Contrato de um adaptador

Cada adaptador deve declarar:
- identificador e versão;
- aplicações/versões suportadas e capacidades;
- ferramentas com schemas de entrada estritos;
- classificação de risco e indicação de efeitos externos;
- requisitos de ambiente e permissões;
- limites de tempo, tamanho de ficheiros e recursos.

O modelo só pode invocar ferramentas que o proprietário tenha permitido. Argumentos são validados no servidor; o cliente não envia comandos shell livres nem pode escolher executáveis arbitrários.

## Segurança obrigatória

1. Execução isolada num runner/contêiner dedicado, sem acesso implícito ao host, segredos ou rede.
2. Allowlist de executáveis, argumentos, diretórios de trabalho e tipos/tamanhos de ficheiros.
3. Caminhos normalizados e confinados ao workspace do proprietário; bloquear traversal, symlinks perigosos e escrita fora do workspace.
4. Segredos fornecidos apenas no servidor e nunca incluídos em prompts, logs ou resultados.
5. Operações de leitura podem ser permitidas por política; alterações, eliminação, exportação, publicação, envio ou comunicação externa exigem proposta persistida e aprovação humana explícita.
6. Aprovação vinculada ao proprietário, canal, ferramenta, argumentos exatos e prazo. Qualquer alteração invalida a aprovação.
7. Registar auditoria de quem aprovou, ferramenta, alvo, resultado e erro, sem guardar credenciais nem conteúdo sensível desnecessário.
8. Timeout, cancelamento, limites de CPU/memória/armazenamento e proteção contra repetição/idempotência.

## Capacidades iniciais

- LibreOffice: criar/editar documentos, folhas de cálculo e apresentações em workspace isolado.
- Shotcut: operações de edição/exportação de projeto através de interface suportada pelo adaptador.
- Blender: operações de cena, modelação e renderização em workspace isolado.
- Outros programas: adicionar apenas através de adaptadores explícitos e testados; não prometer compatibilidade universal automática.

A existência de um adaptador não significa que a aplicação esteja instalada ou pronta. O Caçador deve verificar disponibilidade/versão e apresentar claramente capacidades indisponíveis.

## WhatsApp e chamadas

O WhatsApp continua a ser um canal de entrada/saída, não um bypass de permissões. Pedidos recebidos pelo WhatsApp podem preparar propostas para tarefas em aplicações, mas a aprovação continua a ocorrer no fluxo autenticado do proprietário. Chamadas e mensagens Meta mantêm as verificações e aprovações próprias já definidas; uma aprovação de tarefa de software não autoriza uma chamada ou mensagem.

## Plano de implementação e critérios de aceitação

1. Inventariar e reutilizar o registo MCP, propostas persistidas, aprovação server-side e auditoria atuais.
2. Implementar um contrato comum de adaptador e um catálogo de capacidades, sem execução de shell arbitrária.
3. Implementar runner isolado com allowlist e workspace por proprietário.
4. Ligar o catálogo ao fluxo de propostas MCP, com aprovação vinculada aos argumentos imutáveis.
5. Criar testes para isolamento entre proprietários, rejeição de ferramentas não permitidas, path traversal, argumentos inválidos, timeout, repetição, falha após aprovação e ausência de credenciais nos logs.
6. Adicionar adaptadores um a um, começando por operações de leitura/preview e depois operações de escrita com aprovação.
7. Validar em ambiente descartável. Não ativar produção, instalar software no dispositivo do proprietário, publicar, nem executar operações reais sem autorização separada.

## Fora do âmbito desta etapa

- Não substituir nem reconfigurar o cérebro global ou o cérebro WhatsApp.
- Não alterar o worker WhatsApp nem permitir que ele execute MCP diretamente.
- Não executar comandos arbitrários no servidor do proprietário.
- Não instalar aplicações, ativar serviços remotos, alterar secrets ou fazer deploy automaticamente.


## Controlo de aplicações sem MCP (requisito do proprietário)

O objetivo não se limita a aplicações com MCP ou CLI existente. O Caçador deve poder trabalhar também com aplicações sem MCP, sem API pública e sem CLI nativa, desde que exista uma via técnica suportada para as controlar.

### Estratégia por níveis

1. **CLI/API nativa ou harness CLI-Anything:** preferir comandos estruturados que chamam a aplicação real. CLI-Anything pode gerar um harness para software analisável; não é um controlador universal já pronto para qualquer programa.
2. **Automação de interface gráfica:** quando não existir CLI/API/harness viável, usar um runner de controlo de desktop com captura de ecrã, árvore de acessibilidade quando disponível, rato, teclado, foco de janela e espera/verificação de estado. Isto permite operar aplicações como um humano, mas depende do sistema operativo, permissões de acessibilidade, sessão gráfica e estabilidade da interface.
3. **Automação de navegador:** para aplicações web, preferir automação DOM/browser com seletores e verificação de estado em vez de coordenadas de ecrã.
4. **Bloqueio seguro:** se a aplicação exigir CAPTCHA, MFA, consentimento, uma ação não verificável ou uma permissão que não foi concedida, parar e pedir intervenção humana.

### Contrato de execução visual

- Executar num computador/VM/desktop runner explicitamente ligado pelo proprietário, não no browser do utilizador por suposição.
- Separar sessões e workspaces por proprietário; não partilhar ecrãs, cookies, perfis ou ficheiros entre clientes.
- Cada tarefa recebe objetivo, janela/aplicação autorizada, limites de ações e prazo.
- Antes de uma ação irreversível ou externa, apresentar uma proposta com aplicação, janela, ação e impacto; exigir aprovação explícita.
- Após cada ação importante, observar novamente o ecrã/estado e confirmar o resultado; não assumir sucesso apenas porque um clique foi enviado.
- Bloquear ações fora da aplicação autorizada, elevação de privilégios, gestão de contas, pagamentos, publicação, envio de mensagens/chamadas e eliminação em massa sem aprovação específica.
- Manter registo auditável de ações e resultados, ocultando credenciais e dados privados desnecessários.

### Critério de aceitação adicional

Demonstrar uma tarefa real numa aplicação sem MCP nem CLI, usando apenas a interface gráfica, em ambiente de teste isolado: abrir a aplicação, executar uma sequência simples, verificar o resultado, guardar no workspace e interromper corretamente quando a aprovação for necessária. A compatibilidade deve ser declarada por aplicação e sistema operativo; não prometer que qualquer software pode ser controlado automaticamente em todas as circunstâncias.


## Seleção dinâmica do cérebro / fornecedor de IA pelo proprietário

O controlo de aplicações e a escolha do cérebro são duas capacidades distintas. O Caçador pode usar a camada de controlo para operar software, enquanto o raciocínio é fornecido pelo cérebro que o proprietário selecionar.

- O proprietário pode pedir, por exemplo: "Caçador, hoje usa Claude/Claude Code" ou selecionar outro fornecedor/plataforma disponível.
- O Caçador deve consultar um catálogo de fornecedores realmente configurados e compatíveis, apresentar as opções disponíveis e ativar apenas a opção escolhida pelo proprietário.
- O catálogo deve distinguir modelos via API, ferramentas de programação/agentes (por exemplo, Claude Code) e aplicações controláveis. Não tratar um produto de programação como se fosse automaticamente um endpoint de modelo/API.
- Cada fornecedor declara tipo de integração, modelos/capacidades suportados, autenticação necessária, limites, custos quando conhecidos e estado de disponibilidade.
- Credenciais são configuradas pelo proprietário em armazenamento seguro do servidor; nunca procurar, extrair ou reutilizar sessões, cookies, tokens ou credenciais locais de outras aplicações.
- A seleção é explícita e auditável, com âmbito (cérebro global ou cérebro de um canal), versão/configuração e data. Não substituir silenciosamente o cérebro atual nem fazer fallback para outro fornecedor sem política aprovada.
- Se o fornecedor pedido não estiver configurado ou não oferecer uma interface de integração suportada, explicar o requisito em falta e pedir ao proprietário que o ligue. Não afirmar que o Caçador consegue instalar, autenticar ou usar qualquer cérebro automaticamente.
- O fornecedor escolhido fornece raciocínio; as ferramentas MCP, automação de browser e controlo visual fornecem execução. Nenhuma destas camadas ganha autoridade para ignorar permissões ou aprovações humanas.

### Critério de aceitação para troca de cérebro

Num ambiente de teste, o proprietário escolhe entre pelo menos dois fornecedores configurados; o Caçador confirma qual está ativo, encaminha a próxima tarefa para esse fornecedor, mantém as mesmas ferramentas e políticas de segurança, e não altera os outros canais. Uma opção não configurada deve ser apresentada como indisponível, sem troca automática.


## Implementação do runner desktop — 29/11/2026

### Implementado nesta branch

- Migration `20261129000200_cacador_desktop_agent_queue.sql`: registo de agentes por proprietário, fila persistente de tarefas, RLS de leitura por proprietário e transições de aprovação/rejeição. O token do agente é guardado apenas como hash SHA-256.
- Edge Function `cacador-desktop-agent`: autentica o token do agente, reclama atomicamente uma tarefa aprovada, confirma o heartbeat antes de cada ação e regista o resultado/falha. A revogação impede a próxima ação; o agente revogado só pode fechar como falha uma tarefa que já tinha reclamado. Apenas `service_role` pode chamar as RPCs do agente.
- Ações server-side autenticadas para criar agente, preparar tarefa, aprovar/rejeitar e revogar agente. Uma tarefa começa sempre em `pending_approval`; só a aprovação do proprietário a coloca em `queued`.
- Painel no dashboard do Caçador para registar computadores, criar tarefas, rever e aprovar, acompanhar estados e revogar agentes.
- Runner local `desktop-agent/cacador_agent.py` para Windows, com dependências e instruções em `desktop-agent/README.md`. Usa PyAutoGUI para rato/teclado, verifica a janela ativa antes de cada ação, limita coordenadas ao ecrã e não executa shell nem inicia aplicações.
- Testes pgTAP para isolamento entre dois proprietários e aprovação exclusiva das próprias tarefas; testes Vitest para validar ações e estados de recuperação de propostas WhatsApp.

### Limites explícitos desta primeira versão

- O runner suporta apenas Windows e LibreOffice, Shotcut e Blender. macOS, Linux e outras aplicações não estão habilitados.
- As ações são limitadas a observar (captura local), clique por coordenadas, texto, teclas permitidas e espera curta. Não há ainda árvore de acessibilidade, OCR, reconhecimento visual automático nem planeamento de coordenadas pelo cérebro.
- O campo `workspace_id` identifica a tarefa e o agente, mas ainda não cria um sandbox de ficheiros nem restringe os caminhos de gravação dentro das aplicações. O proprietário deve rever cuidadosamente ações como `CTRL+S` antes de aprovar.
- As capturas de ecrã ficam no computador local e não são enviadas para o servidor.
- O utilizador tem de abrir a aplicação e mantê-la em primeiro plano. O runner verifica o título da janela antes de cada ação; não abre programas, não ultrapassa autenticação/MFA/CAPTCHA e não contorna confirmações do software.
- A instalação do runner é manual no computador Windows. O código e o painel estão na branch; não foi instalado no dispositivo do proprietário nem foi testado numa máquina Windows real.
- A compatibilidade e a segurança têm de ser confirmadas com testes locais antes de qualquer uso operacional. Não declarar controlo universal de qualquer software.

### Ativação e publicação

A migration e a Edge Function estão apenas na branch/PR e dependem de aplicação no ambiente de validação, configuração Supabase e ligação manual do agente. Não foram aplicadas a produção, não houve deploy ou merge.


### Registo de aplicações Windows pelo proprietário

- Migration `20261129000500_cacador_desktop_application_registry.sql` cria uma allowlist de aplicações por proprietário. O proprietário regista o nome da aplicação e um fragmento específico do título da janela; o runner confirma esse fragmento antes de cada ação.
- O cérebro recebe apenas IDs e nomes das aplicações registadas pelo proprietário. A criação de tarefas MCP ou pelo painel valida a allowlist do próprio proprietário e copia para a tarefa o fragmento de janela resolvido no servidor; o modelo não pode definir diretamente esse fragmento.
- A revogação de uma aplicação cancela tarefas ainda pendentes/na fila e impede a reclamação de tarefas futuras. O heartbeat verifica também a aplicação durante uma tarefa em curso; migrations `20261129000600_cacador_desktop_app_revocation.sql`.
- A primeira versão continua limitada a Windows e a ações por coordenadas/rato/teclado. A allowlist permite acrescentar aplicações Windows, mas não acrescenta OCR, árvore de acessibilidade, raciocínio visual automático nem sandbox de ficheiros.
