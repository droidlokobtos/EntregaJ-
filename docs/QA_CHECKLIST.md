# Checklist de QA Manual — EntregaJá

Execute este roteiro em **ambiente de staging/produção** usando pelo menos **2 celulares reais** (um Android/Chrome e, se possível, um iPhone/Safari) antes de liberar clientes reais.

---

## 1. Perfil: CLIENTE

### Fluxo Feliz
- [ ] Abrir loja pública `/r/:slug` sem login: capa, logo, horário, status `ABERTA`/`FECHADA`, categorias e produtos carregam rápido.
- [ ] Clicar em **Compartilhar** na loja pública e colar o link no WhatsApp: prévia exibe foto da loja, nome e descrição corretos.
- [ ] Selecionar produto com variação obrigatória e adicionais com regra de mínimo/máximo: total atualiza em tempo real.
- [ ] Aplicar cupom válido no checkout e conferir desconto aplicado.
- [ ] Fazer pedido **Retirada** em Dinheiro (com troco) e acompanhar em `/pedido/:id` até `RETIRADO`.
- [ ] Fazer pedido **Entrega** com **Pix (pagar e enviar comprovante)**:
  - [ ] Tela exibe QR Code + Copia e Cola + valor exato + titular.
  - [ ] Botão **Copiar código Pix** funciona e cola válido no app do banco.
  - [ ] Botão **Enviar comprovante no WhatsApp** abre o WhatsApp da loja com mensagem preenchida.
  - [ ] Botão **Já enviei o comprovante** registra aviso sem liberar status `pago`.
- [ ] Instalar o PWA pela barra/banner (`Instalar app` no Android ou `Compartilhar > Adicionar à Tela de Início` no iPhone).
- [ ] Ativar notificações push no Perfil e clicar em **Testar notificação e som**.

### Casos de Falha / Borda
- [ ] Tentar aplicar cupom expirado, abaixo do pedido mínimo ou com limite esgotado → mensagem clara em PT-BR.
- [ ] Loja `FECHADA` → cardápio continua visível, mas checkout bloqueia envio (ou oferece agendamento, se ativado).
- [ ] Desligar internet no celular e tentar finalizar pedido → barra vermelha de modo offline + aviso claro (não falha em silêncio).
- [ ] Selecionar cidade no topo da Home (ex.: São Paulo - SP) → marketplace, busca, categorias, banners e carteira exibem **somente** lojas daquela cidade; trocar para outra cidade atualiza imediatamente.
- [ ] Selecionar cidade sem lojas ou ainda não liberada (ex.: Curitiba - PR) → tela amigável `"Ainda não chegamos em Curitiba - PR"` com troca de cidade e formulário de lista de espera (checkbox LGPD obrigatório).
- [ ] Abrir link direto `/r/:slug` de uma loja de outra cidade → exibe aviso de fora da cidade/área de entrega oferecendo retirada ou troca de cidade; checkout bloqueia entrega para cidade não atendida.
- [ ] Logado como **cliente puro**: zero links, botões ou menus para `/painel`, `/cozinha`, `/master`, `/entregador` ou abas de lojista em `/ajuda`; digitar essas URLs diretamente redireciona imediatamente para `/`.
- [ ] Logado como **lojista/staff** no **Modo cliente**: nenhuma função administrativa aparece até alternar novamente para o modo de gestão.
- [ ] Recarregar página no meio do carrinho → itens permanecem salvos no dispositivo.

---

## 2. Perfil: ATENDENTE

### Fluxo Feliz
- [ ] Login via convite aceito; abrir `/painel/pedidos` e destravar áudio.
- [ ] Receber novo pedido → alerta sonoro toca e badge pulsa imediatamente.
- [ ] Receber aviso de comprovante Pix → conferir no extrato bancário e clicar em **Confirmar pagamento** (exige permissão `confirmPayments`).
- [ ] Imprimir comanda térmica (`80mm` ou `58mm`) e conferir layout limpo.
- [ ] Avançar pedido `RECEBIDO → CONFIRMADO` com previsão de preparo e enviar mensagem rápida no WhatsApp.
- [ ] Abrir e fechar turno de caixa no financeiro (se tiver permissão `closeCashRegister`).

### Casos de Falha / Borda
- [ ] Testar atendente **sem** permissão `confirmPayments`: botão de confirmar Pix não pode alterar `paymentStatus` (bloqueado na UI e nas Firestore Rules).
- [ ] Tentar cancelar pedido sem informar motivo → bloqueado com validação clara.
- [ ] Tentar abrir dois turnos de caixa simultâneos pelo mesmo operador → bloqueado pela trava `cashRegisterLocks`.

---

## 3. Perfil: COZINHA (KDS)

### Fluxo Feliz
- [ ] Abrir `/cozinha` em tablet ou monitor; ativar modo tela cheia e alerta sonoro.
- [ ] Pedido confirmado entra na coluna da cozinha; pedido Pix aguardando pagamento só entra quando liberado/confirmado (conforme configuração da loja).
- [ ] Marcar itens individuais prontos (checklist) e avançar `CONFIRMADO → EM_PREPARO → PRONTO`.
- [ ] Timer muda de cor (amarelo/vermelho) quando ultrapassa o tempo de preparo.

### Casos de Falha / Borda
- [ ] Ativar `Ocultar dados do cliente na cozinha` (`hideCustomerInfo`) → telefone e endereço não aparecem na tela nem são legíveis pelas Rules.
- [ ] Usuário `COZINHA` tenta acessar `/painel/financeiro` ou cancelar pedido sem permissão → acesso negado.

---

## 4. Perfil: ENTREGADOR

### Fluxo Feliz
- [ ] Auto-cadastro em `/entregador/cadastro` com dados, veículo, chave Pix (isolada) e aceite LGPD → status inicial `PENDENTE`.
- [ ] Após aprovação pela loja ou Master, abrir `/entregador`, clicar em **Testar notificação e som** e ativar **Ficar Online**.
- [ ] Receber oferta de entrega com contagem regressiva, distância, bairro e valor de repasse (sem endereço exato ainda).
- [ ] Aceitar oferta → endereço completo e botão de navegação Google Maps/Waze são liberados.
- [ ] Avançar etapas: `Cheguei na loja → Coletei → Cheguei no cliente → Entregue` validando o **código de 4 dígitos** do cliente.
- [ ] Conferir extrato de ganhos e repasses pagos/pendentes.

### Casos de Falha / Borda
- [ ] Recusar oferta ou deixar expirar o tempo → oferta passa automaticamente ao próximo entregador da fila FIFO.
- [ ] Entregador com 1 entrega ativa não recebe segunda oferta simultânea.
- [ ] Ao concluir `ENTREGUE`, verificar que `courierLat`/`courierLng` foram removidos do pedido (LGPD).
- [ ] Testar com tela bloqueada no celular: conferir aviso sobre limitação de GPS em segundo plano no PWA.

---

## 5. Perfil: DONO DA LOJA

### Fluxo Feliz
- [ ] Completar checklist de onboarding em `/painel`: logo/capa/cores, categorias/produtos, horários/taxas, chave Pix, equipe.
- [ ] Criar produto com foto comprimida, variações e grupo de complementos; duplicar e pausar com um toque.
- [ ] Personalizar cores/banner da loja em `/painel` (aba Aparência) e verificar contraste acessível + prévia ao vivo.
- [ ] Conferir DRE, Fluxo de Caixa, Contas a Pagar/Receber, Conciliação Pix e Exportação CSV em `/painel/financeiro`.
- [ ] Visualizar fatura mensal da plataforma em `/painel/assinatura`, copiar Pix do Master (QR Code / Copia e Cola) e notificar envio do comprovante.

### Casos de Falha / Borda
- [ ] Tentar editar cardápio/pedidos de outra loja → bloqueado pelas Firestore Rules.
- [ ] Enviar imagem acima de 5 MB ou arquivo `.html`/`.pdf` no upload de foto → bloqueado no cliente e nas `storage.rules`.
- [ ] Tentar marcar própria fatura da plataforma como `paga` → bloqueado (somente Master).

---

## 6. Perfil: MASTER

### Fluxo Feliz
- [ ] Abrir `/master`: conferir KPIs globais, aprovação de novas lojas e entregadores da plataforma.
- [ ] Ajustar mensalidade global (`mensalidadeCentavos`), editar condições por loja (teste, preço fundador, isenção com motivo), gerar faturas mensais, confirmar pagamento manual via Pix com desbloqueio imediato e verificar `auditLogs`.
- [ ] Atender chamado em **Suporte / Moderação** e testar acesso de suporte consentido (gravado em `supportAccessLogs`).
- [ ] Abrir **Configurações & Produção**: conferir chaves Pix da plataforma, WhatsApp de suporte (`/ajuda`), e status opcional do App Check.
- [ ] Em ambiente de desenvolvimento/staging, testar o botão **Limpar dados de demonstração** e verificar que não aparece em produção (sem `VITE_ENABLE_DEMO_TOOLS=true`).

### Casos de Falha / Borda
- [ ] Usuário comum tentando acessar `/master` → redirecionado/bloqueado na UI e nas Rules.
- [ ] Master com subpapel `suporte` não pode alterar faturas (`managePlansAndBilling`) nem editar time Master (`manageMasterTeam`).
