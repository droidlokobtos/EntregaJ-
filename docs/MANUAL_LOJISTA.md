# Manual do Lojista — EntregaJá

Guia prático para donos, gerentes, atendentes e equipe de cozinha operarem sua loja no **EntregaJá** no dia a dia.

---

## 1. Primeiros Passos (Checklist de Abertura)
Ao entrar em `/painel`, siga o checklist de 5 etapas no topo da tela:
1. **Personalizar aparência:** envie sua logo, banner de capa, escolha a cor principal (o sistema valida contraste automático) e defina seu nome de exibição.
2. **Montar o cardápio:** crie categorias (ex.: *Burgers*, *Bebidas*, *Sobremesas*) e cadastre seus produtos com foto, preço, preço promocional, variações (ex.: P/M/G) e complementos (mínimo/máximo).
3. **Configurar Área de atendimento (`/painel/configuracoes`):** disponível para o dono e para membros da equipe com permissão **Editar área de entrega** (`editDeliveryArea`).
   - **Cidade base:** selecione obrigatoriamente uma das cidades **ativas** liberadas na plataforma (não é permitido texto livre).
   - **Endereço e raio no mapa:** informe o endereço da loja, ajuste o pino no mapa e defina o **raio de entrega (km)** pelo campo numérico ou controle deslizante (mínimo 0,5 km até o teto configurado para sua cidade). O círculo no mapa atualiza em tempo real.
   - **Cálculo de distância e cidades vizinhas:** escolha entre **linha reta** ou **rota estimada**. Se o raio alcançar cidades vizinhas ativas, o sistema sugere marcá-las manualmente em **Cidades atendidas**.
   - **Faixas de km e simulador:** se reduzir o raio, o sistema alerta automaticamente caso alguma faixa de taxa de entrega ultrapasse o novo limite (oferecendo ajuste em 1 clique). Use **Teste um endereço** para verificar imediatamente se um endereço real está dentro ou fora da área e qual taxa será cobrada.
   - **Carrinhos abertos:** ao alterar o raio, o checkout dos clientes revalida automaticamente o endereço e bloqueia entregas fora do novo raio (*"Esta loja entrega até X km"*), mantendo a **Retirada no balcão** disponível quando habilitada.
   - **Horários e taxas:** na aba **Taxas, horários & WhatsApp**, defina horários de funcionamento, pedido mínimo, tempo estimado e regras de cobrança (fixa, por bairro ou por faixas de km).
4. **Cadastrar chave Pix manual:** informe sua chave Pix, nome do titular e cidade. Escolha também o prazo para recebimento do comprovante e se pedidos Pix só vão para a cozinha após confirmação.
5. **Convidar sua equipe e alternar modos:** cadastre gerentes, atendentes e cozinha em **Equipe**, cada um com as permissões exatas do cargo. Quando quiser fazer um pedido pessoal como cliente, utilize o botão **Modo cliente** no topo do painel — toda interface administrativa ficará oculta até você retornar ao modo de gestão.

---

## 2. Operando Pedidos (`/painel/pedidos`)
- **Alertas sonoros:** clique uma vez em **Ativar som** ao abrir o turno. Cada novo pedido e cada aviso de comprovante Pix dispara som dedicado.
- **Fluxo do pedido:** `RECEBIDO` → `CONFIRMADO` → `EM_PREPARO` → `PRONTO` → `SAIU_PARA_ENTREGA` → `ENTREGUE` (ou `PRONTO` → `RETIRADO` para balcão).
- **Conferência de Pix Manual:**
  1. Quando o cliente paga e avisa no WhatsApp, o pedido destaca **Comprovante enviado**.
  2. Confira o valor exato **no extrato do seu banco**.
  3. Clique em **Confirmar pagamento** (somente quem tem permissão `confirmPayments`). O sistema registra quem confirmou e quando, além de avisar o cliente automaticamente.
  4. **Atenção:** nunca clique em confirmar sem conferir o dinheiro na conta bancária.
- **Impressão térmica:** clique no ícone de impressora para gerar comanda pronta para impressoras térmicas **80mm** ou **58mm**.
- **Cancelamento:** exige motivo obrigatório (exibido ao cliente e registrado em auditoria).

---

## 3. Tela da Cozinha — KDS (`/cozinha`)
- Abra `/cozinha` em um tablet ou monitor na cozinha e ative o modo tela cheia.
- Marque cada item preparado direto no cartão e avance de **Preparando** para **Pronto** com um toque.
- Pedidos atrasados mudam de cor automaticamente para chamar atenção da equipe.
- Você pode ativar a opção **Ocultar telefone e endereço do cliente na cozinha** nas configurações da loja para maior privacidade.

---

## 4. Entregadores e Despacho
- Em **Configurações → Entregadores**, escolha se sua loja usa **apenas entregadores próprios**, **apenas entregadores da plataforma** ou **ambos (próprios primeiro)**.
- No modo automático, assim que o pedido fica `PRONTO` (ou `CONFIRMADO`), o sistema envia a oferta por ordem de chegada (fila FIFO).
- Se nenhum entregador aceitar, você recebe alerta sonoro/push e pode atribuir manualmente com 1 clique.

---

## 5. Cupons, Financeiro e Assinatura
- **Cupons (`/painel/cupons`):** crie cupons percentuais, valor fixo ou frete grátis com regras de pedido mínimo, validade, limite de uso e horário.
- **Financeiro (`/painel/financeiro`):** acompanhe faturamento bruto, descontos, lucro líquido (sem comissão por pedido), abertura/fechamento de caixa, contas a pagar/receber, conciliação Pix, repasse de entregadores e exportação CSV.
- **Assinatura (`/painel/assinatura`):** uma única mensalidade fixa com todos os módulos liberados (sem limites artificiais e sem comissão por pedido). Consulte status, próxima cobrança, histórico de faturas, copie o Pix oficial da plataforma (QR Code + Copia e Cola com valor exato), envie o comprovante no WhatsApp do Master e clique em **Já enviei o comprovante**.

---

## 6. Instalar o Painel como App + Notificações Push
- **Android / Computador (Chrome/Edge):** clique em **Instalar app** no topo do painel para abrir o Painel da Loja em janela própria.
- **iPhone (Safari, iOS 16.4+):** toque em **Compartilhar → Adicionar à Tela de Início** e abra pelo ícone criado para ativar notificações push.
- Em **Configurações → Notificações**, clique em **Testar notificação e som** no início do expediente para garantir que o aparelho está tocando corretamente.
