# Manual do Administrador Master — EntregaJá

Guia de gestão global para a equipe administrativa da plataforma **EntregaJá** (`/master` e `/master/financeiro`).

---

## 1. Papéis da Equipe Master (RBAC)
Dentro da coleção `/admins/{uid}`, cada membro Master possui um subpapel com permissões distintas:
- **Administrador (`administrador`):** acesso completo (aprovar lojas/entregadores, assinaturas, faturas, financeiro, suporte, configurações globais e gestão da equipe Master).
- **Financeiro (`financeiro`):** gestão da mensalidade única, condições por loja, emissão e baixa de faturas mensais (`platformInvoices`), régua de inadimplência e cupons subsidiados pela plataforma.
- **Suporte (`suporte`):** moderação de chamados (`supportTickets`), denúncias e acesso assistido a lojas com consentimento registrado em `supportAccessLogs`.

---

## 2. Gestão de Cidades (`/master/cidades`), Lojas e Entregadores
- **Cadastro e governança de cidades (`/master/cidades`):** gerencie todas as praças da plataforma na coleção `/cities/{cityId}` com base no catálogo oficial completo do IBGE (todos os 5.571 municípios do Brasil, carregados sob demanda com atualização em segundo plano via `servicodados.ibge.gov.br`).
  - **Validação bidirecional obrigatória:** busque por nome + UF (ex.: *"Barretos SP"*) ou digite o código IBGE de 7 dígitos (códigos de 6 dígitos são convertidos automaticamente para 7 dígitos com aviso). O sistema consulta o catálogo oficial/API do IBGE, exibe o card de resumo validado (nome oficial, UF, código IBGE e região) e bloqueia divergências (ex.: código de outro município) ou cidades duplicadas.
  - **Conferência geográfica do centro:** as coordenadas do centro são obtidas por geocodificação e validadas por geocodificação reversa para confirmar que o pino cai dentro do mesmo município (mesmo código IBGE); pontos fora do município bloqueiam o salvamento até correção no mapa.
- **Rotina "Auditar cidades":** clique em **Auditar cidades** em `/master/cidades` para comparar `cityId`, `name`, `state`, `servedCityIds` e (opcionalmente) coordenadas de todas as cidades e lojas contra o catálogo oficial do IBGE. Divergências aparecem listadas com botão assistido **Corrigir** (registrando trilha em `auditLogs`).
- **Efeitos do status da cidade:**
  - `ATIVA`: aparece no marketplace, libera o cadastro de novas lojas na cidade e exibe todas as lojas ativas da praça.
  - `EM_BREVE` ou `INATIVA`: oculta automaticamente as lojas da vitrine do marketplace e exibe a tela personalizada *"Ainda não chegamos em [Cidade]"* (com mensagem, data de lançamento, botão opcional *"Ver lojas em [cidade ativa mais próxima]"* sem troca automática e formulário da **Lista de espera** com consentimento LGPD). As lojas existentes são preservadas e o Master continua vendo tudo no painel.
  - **Integridade histórica:** cidades com histórico não são excluídas permanentemente — utilize **Inativar** (com confirmação exibindo quantas lojas serão ocultadas).
- **Configuração global de raio e migração segura:** ajuste o raio padrão inicial (`defaultStoreRadiusKm`), o teto absoluto da plataforma (`absoluteMaxRadiusKm`) e se lojas podem atender cidades vizinhas ativas dentro do raio (`allowRadiusBeyondCityLimits`). Lojas legadas sem `radiusKm` podem ser migradas em 1 clique preservando sua área atual (mínimo de 5 km).
- **Lista de espera e lançamento (LGPD):** clique em **Lista de espera** em qualquer cidade para visualizar os interessados, marcar opt-out (*Não contatar*), exportar CSV ou abrir links individuais de aviso via WhatsApp (somente para quem deu consentimento LGPD e não optou por sair).
- **Novas lojas e entregadores:** toda loja nova precisa escolher uma cidade `ATIVA` cadastrada pelo Master (com conferência do pino da loja contra a cidade sede escolhida) e inicia com **30 dias grátis**. Entregadores da plataforma só entram na fila FIFO após aprovação (`APROVADO`) em `/master → Entregadores`.

---

## 3. Assinaturas, Mensalidade Única e Régua de Inadimplência
O EntregaJá opera com **uma única mensalidade fixa, sem comissão por pedido** e pagamento via **Pix manual** (sem gateway de cartão). Todas as lojas ativas têm acesso completo a todos os módulos:
1. Configure a **Chave Pix da Plataforma**, o **WhatsApp Oficial**, o valor global **`mensalidadeCentavos`** (padrão `5990` = R$ 59,90) e o período padrão de teste (30 dias) em `/master → Configurações & Produção` ou `/master/financeiro`.
2. **Condições por loja (auditadas em `auditLogs`):** em `/master/financeiro`, edite por loja o período de teste, preço personalizado (ex.: R$ 39,90 "preço de fundador" por *N* meses), isenção/cortesia (com motivo obrigatório), dia de vencimento (1 a 28) e data de início da cobrança.
3. **Faturas mensais (`platformInvoices`):** a função agendada `generateMonthlySubscriptionInvoices` gera automaticamente a fatura mensal de cada loja (status `aberta`, `paga`, `vencida` ou `isenta`). Você também pode disparar a geração do mês manualmente em `/master/financeiro`.
4. O lojista visualiza a fatura em `/painel/assinatura`, paga no Pix oficial da plataforma (QR Code + Copia e Cola com valor exato), envia o comprovante no WhatsApp do Master e clica em **Já enviei o comprovante**.
5. Confira o valor no extrato bancário e clique em **Confirmar pagamento** no Painel de Assinaturas Master (permissão `managePlansAndBilling`, log imutável em `auditLogs`). Se a loja estava bloqueada por inadimplência, o desbloqueio é **imediato**.
6. **Régua de inadimplência automática (`runDailyDelinquencyRuler`):** dispara lembretes antes e no dia do vencimento, concede *X* dias de carência (`grace_period`) com aviso pré-bloqueio e, após *Y* dias de atraso, bloqueia a vitrine pública (exibindo mensagem amigável ao cliente) e restringe o painel da loja exclusivamente à tela `/painel/assinatura`.
7. **Indicadores em `/master/financeiro`:** acompanhe MRR (receita mensal recorrente), lojas ativas, em teste, inadimplentes, isentas, faturas aguardando confirmação, churn mensal e GMV informativo.

---

## 4. Suporte, Moderação e Acesso Consentido
- Todos os chamados de clientes, lojas e entregadores aparecem em `/master → Suporte` com prioridade (`baixa`, `media`, `alta`) e fila de resolução.
- **Acesso assistido à loja:** quando uma loja pede ajuda técnica, informe o motivo e registre o acesso consentido. Cada sessão fica gravada em `supportAccessLogs` e fica visível para o dono da loja (transparência total).
- **Monitoramento de erros (`/clientErrors`):** erros inesperados capturados pelo `ErrorBoundary` no navegador dos usuários são registrados automaticamente para diagnóstico rápido da equipe.

---

## 5. Configurações Globais, Termos e Notificações
- Ative suas **notificações push** em `/master → Configurações & Produção` para receber alertas imediatos de novas lojas pendentes, comprovantes de mensalidade e chamados urgentes.
- Atualize a versão dos Termos de Uso / Política de Privacidade sempre que houver alteração jurídica.
- **Ferramentas de demonstração:** em ambientes de desenvolvimento/staging (com `VITE_ENABLE_DEMO_TOOLS=true`), o botão **Limpar dados de demonstração** remove lojas, pedidos e usuários fictícios. Em produção esse botão fica automaticamente oculto.
