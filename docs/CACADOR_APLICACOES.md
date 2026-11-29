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
