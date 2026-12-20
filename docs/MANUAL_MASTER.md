# Manual do Administrador Master — EntregaJá

Guia de gestão global para a equipe administrativa da plataforma **EntregaJá** (`/master` e `/master/financeiro`).

---

## 1. Papéis da Equipe Master (RBAC)
Dentro da coleção `/admins/{uid}`, cada membro Master possui um subpapel com permissões distintas:
- **Administrador (`administrador`):** acesso completo (aprovar lojas/entregadores, assinaturas, faturas, financeiro, suporte, configurações globais e gestão da equipe Master).
- **Financeiro (`financeiro`):** gestão da mensalidade única, condições por loja, emissão e baixa de faturas mensais (`platformInvoices`), régua de inadimplência e cupons subsidiados pela plataforma.
- **Suporte (`suporte`):** moderação de chamados (`supportTickets`), denúncias e acesso assistido a lojas com consentimento registrado em `supportAccessLogs`.

---

## 2. Aprovação de Lojas e Entregadores
- **Novas lojas:** revise nome, slug `/r/:slug`, WhatsApp e endereço. Toda loja nova inicia com **30 dias grátis** (configurável) e todos os módulos liberados (sem travas por plano). Você pode **Aprovar**, **Pausar** ou **Bloquear** uma loja a qualquer momento (lojas bloqueadas não aceitam novos pedidos).
- **Entregadores da plataforma:** aprove ou bloqueie entregadores freelancers em `/master → Entregadores`. Somente entregadores com status `APROVADO` entram na fila FIFO.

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
