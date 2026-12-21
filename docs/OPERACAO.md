# Guia de Operação, Custos e Troubleshooting — EntregaJá

Referência prática para manter o **EntregaJá** estável, seguro e com custos previsíveis em produção.

---

## 1. Monitoramento Diário / Semanal

| O que monitorar | Onde ver | Frequência |
| :--- | :--- | :--- |
| Erros de frontend (React / JS) | Firestore → coleção `clientErrors` | Diária |
| Logs e falhas de Cloud Functions | Firebase Console → **Functions → Logs** | Diária |
| Despacho FIFO e ofertas expiradas | Firestore → `dispatchLogs` + logs de `sweepExpiredOffersAndHeartbeats` | Semanal |
| Expiração de Pix pendentes | Logs de `expirePendingPixOrders` | Semanal |
| Faturamento mensal (assinaturas) | Firestore → `platformInvoices` + logs de `generateMonthlySubscriptionInvoices` | Mensal / Diária |
| Régua de inadimplência & bloqueios | Logs de `runDailyDelinquencyRuler` + `/master/financeiro` | Diária |
| Rotina LGPD (GPS + anonimização) | Logs de `cleanupLgpdGpsAndAnonymizeOldOrders` | Semanal |
| Faturamento / Custos GCP | Google Cloud Console → **Billing → Budgets** | Semanal |
| Tráfego e uso de leituras Firestore | Firebase Console → **Firestore → Uso** | Semanal |

---

## 2. Estimativa de Custos Firebase & Google Maps

O Firebase (plano Blaze) inclui uma **cota gratuita mensal generosa** (50k leituras/dia e 20k escritas/dia no Firestore, 2 milhões de invocações/mês de Functions, 10 GB/mês de Hosting).

| Cenário Mensal | Pedidos / mês | Lojas Ativas | Estimativa Firebase + Maps |
| :--- | :---: | :---: | :--- |
| **Piloto / Validação** | até 1.000 | 1 – 5 | **US$ 0 – US$ 5 / mês** (praticamente dentro do free tier) |
| **Cidade Pequena** | 5.000 | 10 – 25 | **US$ 15 – US$ 40 / mês** |
| **Operação Regional** | 25.000 | 50 – 100 | **US$ 80 – US$ 180 / mês** |

> **Dicas para manter o custo baixo:**
> - O **Google Maps** só é carregado sob demanda (`React.lazy` no checkout) e apenas quando o usuário abre o seletor de endereço.
> - Imagens de produtos e capas são comprimidas no navegador (máx. 1200px) antes do upload ao Storage.
> - Mantenha o **Budget Alert** ativo em 50%, 90% e 100% para evitar surpresas.

---

## 3. Rotina de Backup e Restauração

- **PITR (Point-in-Time Recovery):** permite restaurar qualquer ponto dos últimos 7 dias pelo Firebase Console → Firestore → Recuperação de desastres.
- **Backups diários agendados:** retenção recomendada de 14–30 dias.
- **Exportação manual de emergência (CLI):**
  ```bash
  gcloud firestore export gs://SEU-BUCKET-BACKUP/backup-$(date +%Y%m%d) \
    --database="ai-studio-ee47bbb6-b166-40bb-a98e-c78d983ceb2e"
  ```

---

## 4. Troubleshooting (Problemas Comuns e Soluções)

### 4.1 Push Notification não chega
1. Verifique se a variável `VITE_FIREBASE_VAPID_KEY` foi configurada antes do `npm run build`.
2. Verifique se o usuário concedeu permissão no navegador e clicou em **Testar notificação e som**.
3. **No iPhone (iOS):** push web só funciona no **iOS 16.4 ou superior** e **somente** se o app estiver adicionado à **Tela de Início** pelo Safari.
4. Confira no Firestore se existe um documento em `/users/{uid}/fcmTokens/{deviceId}` e se `/users/{uid}/notificationPrefs/default` está com `enabled: true`.
5. Confira nos logs da Function (`onOrderCreatedPush`, `onDispatchOfferCreatedPush`) se houve erro de credencial ou token inválido (tokens inválidos são removidos automaticamente).

### 4.2 Som de novo pedido não toca no painel / cozinha
- Navegadores bloqueiam áudio automático até o primeiro clique do usuário na página.
- Orientação ao atendente/cozinha: ao abrir o turno, clicar uma vez no botão **Ativar som** ou em **Testar notificação e som** para destravar o `AudioContext`.

### 4.3 Prévia do link `/r/:slug` no WhatsApp aparece sem foto da loja
1. Confirme que a Cloud Function `renderStoreMeta` foi implantada (`firebase deploy --only functions`).
2. Confirme que o `firebase.json` com o rewrite `/r/** → renderStoreMeta` foi implantado no Hosting (`firebase deploy --only hosting`).
3. O WhatsApp faz cache de previews por algumas horas; teste adicionando `?v=2` no final do link para forçar atualização.

### 4.4 Erro `PERMISSION_DENIED` no Firestore ou Storage
1. Confirme se `firestore.rules` e `storage.rules` mais recentes foram publicadas (`firebase deploy --only firestore:rules,storage`).
2. Verifique se o usuário tem e-mail verificado (ou login Google/SMS) e se o documento `/stores/{storeId}/staff/{uid}` está `active: true` com a permissão granular necessária (ex.: `confirmPayments`).
3. No upload de foto, confirme que o arquivo é `JPEG`, `PNG` ou `WebP` e menor que 2 MB (produtos/avatar) ou 5 MB (logo/capa).

### 4.5 Entregador reclama que parou de receber ofertas
1. Verifique em `/entregador` se o status está **ONLINE_LIVRE** e o cadastro está **APROVADO**.
2. Verifique se o celular não congelou o heartbeat em segundo plano (se ficar > 120s sem ping, a função `sweepExpiredOffersAndHeartbeats` marca como ausente para não travar a fila). Basta reabrir o app e tocar novamente em **Online**.
3. Verifique nas configurações da loja se o modo de entregadores aceita **Plataforma** ou apenas **Próprios**.

### 4.6 Loja ativa não aparece no marketplace
1. Verifique em `/painel` (aba **Entrega e Horários**) ou em `/master` (alerta no topo de **Lojas**) se a loja possui **Cidade IBGE (`cityId`)** e **`servedCityIds`** preenchidos.
2. Lojas sem cidade estruturada ficam automaticamente ocultas do marketplace para evitar mistura entre cidades. No `/master`, utilize o botão **Migrar cidades legadas** ou edite a loja manualmente.
3. Confirme também em `/master → Marketplace` se a cidade da loja está ativa em `activeCityIds` e se o índice composto `stores (status ASC, servedCityIds ARRAY_CONTAINS)` foi implantado (`firebase deploy --only firestore:indexes`).

### 4.7 Funcionário removido ou bloqueado ainda relata tela anterior
1. A revogação de acesso opera em tempo real via `onSnapshot` e revalidação de foco, além de bloqueio nas `firestore.rules`.
2. Peça para recarregar a página caso o aparelho estivesse totalmente offline; qualquer tentativa de leitura ou gravação será rejeitada imediatamente pelo Firestore com `PERMISSION_DENIED`.

### 4.8 Rollback Rápido de Deploy
- **Hosting:** Firebase Console → **Hosting → Histórico de versões** → clique nos 3 pontos da versão anterior estável → **Reverter**.
- **Rules:** execute `git checkout <commit_anterior> -- firestore.rules storage.rules` e faça `firebase deploy --only firestore:rules,storage`.
