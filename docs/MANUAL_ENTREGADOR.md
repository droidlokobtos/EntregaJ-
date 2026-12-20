# Manual do Entregador — EntregaJá

Guia rápido para entregadores próprios de loja e entregadores parceiros da plataforma trabalharem com o **EntregaJá**.

---

## 1. Cadastro e Aprovação
1. Acesse `/entregador/cadastro` e entre com seu telefone (SMS) ou conta Google.
2. Preencha nome, telefone WhatsApp, foto de perfil, tipo de veículo (moto, bicicleta ou carro), placa (quando aplicável), chave Pix para repasses e aceite os Termos/LGPD.
3. Seu cadastro entra como **Pendente**:
   - Se você for **entregador próprio**, o dono da loja aprova seu acesso.
   - Se você for **entregador da plataforma**, o administrador Master aprova seu acesso.
4. Sua chave Pix e seus documentos ficam protegidos em área privada (visíveis apenas para você e para quem faz o seu repasse).

---

## 2. Instalar o App no Celular (Importante!)
- **Android (Chrome):** abra `/entregador`, toque em **Instalar app** e use sempre pelo ícone da tela inicial.
- **iPhone (Safari, iOS 16.4+):** toque em **Compartilhar → Adicionar à Tela de Início** e abra o app pelo ícone instalado. Só assim o iPhone permite receber notificações push.
- **Ativar alertas:** dentro de `/entregador`, clique em **Ativar notificações push** e depois em **Testar notificação e som** para conferir o volume do celular.

---

## 3. Como Funciona a Fila Online (Ordem de Chegada — FIFO)
- Toque no botão grande **Ficar Online** quando estiver pronto para rodar.
- A fila segue rigorosamente a **ordem de chegada** (quem entrou online primeiro recebe a próxima oferta primeiro). Em lojas que possuem entregadores próprios e usam a plataforma, os entregadores próprios da loja têm prioridade.
- Você recebe **no máximo uma oferta ou uma entrega por vez**.
- **Ao receber uma oferta:** você verá o nome da loja, o bairro aproximado, a distância estimada, o valor do seu repasse e o relógio regressivo (ex.: 30 segundos).
  - Se clicar em **Aceitar**, o endereço completo e o botão de rota (Google Maps / Waze) são liberados imediatamente.
  - Se recusar ou o tempo acabar, a oferta passa para o próximo entregador da fila.

---

## 4. Etapas da Entrega e Código de Confirmação
Siga cada botão na tela durante a corrida:
1. **A caminho da loja** → **Cheguei na loja**
2. **Coletei o pedido** (confira se há valor a cobrar na entrega em Dinheiro ou Cartão na maquininha)
3. **Cheguei no cliente** (o cliente recebe alerta imediato)
4. **Concluir entrega:** peça ao cliente o **código de 4 dígitos** exibido no celular dele e digite no app para finalizar com segurança.

---

## 5. GPS e Bateria (Informação Importante sobre PWA)
- Sua localização só é compartilhada enquanto você está **em entrega ativa** e é apagada automaticamente após concluir a entrega (LGPD).
- **Atenção:** por ser um aplicativo Web (PWA), se a tela do celular ficar bloqueada ou o app em segundo plano por muitos minutos, o Android/iOS pode pausar a atualização do GPS. Mantenha o app aberto (ou em tela dividida com o Maps/Waze) durante o trajeto até o cliente.

---

## 6. Ganhos e Repasses
- Acompanhe em tempo real suas corridas concluídas, ganhos do dia, valores pendentes e histórico de repasses pagos na aba **Ganhos** em `/entregador`.
- Caso tenha cobrado algum pedido em dinheiro vivo do cliente, o valor aparece discriminado no seu acerto com a loja.
