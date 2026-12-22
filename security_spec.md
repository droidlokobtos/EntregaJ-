# Especificação de Segurança — EntregaJá (Fase 0–7 Completa)

## 1. Matriz de Permissões: Perfil × Coleção × Operação

Legenda: **R** = Read (`get`/`list`), **C** = Create, **U** = Update, **D** = Delete, **—** = Negado (`PERMISSION_DENIED`), **Próprio** = apenas registros do próprio `uid` ou `storeId`.

| Coleção / Caminho | Visitante | Cliente | Cozinha | Atendente | Gerente | Dono | Entregador | Master |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `/stores/{storeId}` | R | R | R | R | R, U (config) | R, C, U | R | R, C, U, D |
| `/storeSlugs/{slug}` | R (`get`) | R (`get`) | R (`get`) | R (`get`) | R (`get`) | R, C (própria) | R (`get`) | R, C, U, D |
| `/stores/{id}/categories` | R | R | R | R | R, C, U, D (`editMenu`) | R, C, U, D | R | R, C, U, D |
| `/stores/{id}/products` | R | R | R | R | R, C, U, D (`editMenu`) | R, C, U, D | R | R, C, U, D |
| `/stores/{id}/staff` | — | — | R (próprio) | R (próprio) | R, C, U (`manageTeam`) | R, C, U, D | — | R, C, U, D |
| `/staffInvites/{id}` | — | R/U (próprio convite) | R/U (próprio) | R/U (próprio) | R, C, U (`manageTeam`) | R, C, U, D | — | R, C, U, D |
| `/users/{uid}` | — | R, C, U, D (próprio, sem escalar `role`) | Próprio | Próprio | Próprio | Próprio | Próprio | R, C, U, D |
| `/users/{uid}/private/info` | — | R, C, U, D (próprio) | Próprio | Próprio | Próprio | Próprio | Próprio | R, C, U, D |
| `/users/{uid}/addresses` | — | R, C, U, D (próprio) | Próprio | Próprio | Próprio | Próprio | Próprio | R, C, U, D |
| `/users/{uid}/fcmTokens` | — | R, C, U, D (próprio) | Próprio | Próprio | Próprio | Próprio | Próprio | R, C, U, D |
| `/users/{uid}/notificationPrefs` | — | R, C, U, D (próprio) | Próprio | Próprio | Próprio | Próprio | Próprio | R, C, U, D |
| `/orders/{orderId}` | — | C (`RECEBIDO`), R (próprio), U (cancelar `RECEBIDO` / `pixProofNotifiedAt`) | R, U (fluxo KDS) | R, U (`manageOrders` / `confirmPayments`) | R, U (loja) | R, U (loja) | R (atribuído), U (etapas + GPS em rota) | R, C, U, D |
| `/orders/{id}/private/customer` | — | C, R (próprio) | R só se `!hideCustomerInfo` | R (loja) | R (loja) | R (loja) | R **somente após aceitar** (`order.courierId == uid`) | R, C, U, D |
| `/orderIdempotency/{key}` | — | C, R (próprio) | — | — | — | — | — | R, D |
| `/couriers/{uid}` | — | — | — | R (`manageCouriers`) | R, U (`manageCouriers`) | R, U (`manageCouriers`) | C (`PENDENTE`), R/U (online/GPS próprio, sem autoaprovar) | R, C, U, D |
| `/couriers/{uid}/private/info` | — | — | — | — | R (`manageCouriers`, só próprios) | R (`manageCouriers`, só próprios) | R, C, U (próprio) | R, C, U, D |
| `/courierQueue/{uid}` | — | — | — | R | R, U (loja) | R, U (loja) | R, C, U (próprio) | R, C, U, D |
| `/dispatchOffers/{offerId}` | — | — | — | R, C (`dispatchCouriers`) | R, C, U (loja) | R, C, U (loja) | R, U (própria oferta) | R, C, U, D |
| `/dispatchLogs/{logId}` | — | — | — | R, C (loja) | R, C (loja) | R, C (loja) | C (própria ação) | R, C (imutável) |
| `/courierRatings/{orderId}` | — | C (após `ENTREGUE`), R (próprio) | — | R | R | R | R (próprio) | R, D |
| `/coupons/{couponId}` | R (ativos) | R (ativos) | R | R | R, C, U, D (`manageCoupons`) | R, C, U, D | R | R, C, U, D |
| `/promotions/{promoId}` | R (ativos) | R (ativos) | R | R | R, C, U, D (`manageCoupons`) | R, C, U, D | R | R, C, U, D |
| `/couponUsages/{usageId}` | — | C, R (próprio) | — | R (loja) | R (loja) | R (loja) | — | R, C, U, D |
| `/financialEntries/{id}` | — | — | — | — | R, C, U (`manageExpenses`/`viewCosts`) | R, C, U, D | — | R, C, U, D |
| `/cashRegisters/{id}` | — | — | — | R, C, U (`closeCashRegister`) | R, C, U | R, C, U | — | R, C, U, D |
| `/courierPayoutBatches/{id}` | — | — | — | — | R, C (`managePayouts`) | R, C | R (próprio) | R, C, U, D |
| `/platformInvoices/{id}` | — | — | — | — | R (própria loja), U (só `proofNotifiedAt`) | R (própria loja), U (só `proofNotifiedAt`) | — | R, C, U, D (`managePlansAndBilling`) |
| `/platformConfig/global` | R | R | R | R | R | R | R | R, C, U, D |
| `/supportTickets/{id}` | — | C (`aberto`), R (próprio) | C, R (próprio) | C, R (próprio) | C, R (próprio) | C, R (próprio/loja) | C, R (próprio) | R, C, U, D |
| `/auditLogs/{logId}` | — | — | — | C (loja) | R, C (loja) | R, C (loja) | — | R, C (imutável) |
| `/supportAccessLogs/{id}` | — | — | — | — | — | R (loja) | — | R, C (imutável) |
| `/cityInterestLeads/{leadId}` | C (`lgpdConsent == true`) | C (`lgpdConsent == true`) | C | C | C | C | C | R, C, U (opt-out/notificado), D |
| `/cities/{cityId}` | R | R | R | R | R | R | R | R, C, U (`manageMarketplace`), D negado |
| `/clientErrors/{errorId}` | — | C (próprio `uid`) | C (próprio) | C (próprio) | C (próprio) | C (próprio) | C (próprio) | R (`get`/`list`), C (imutável) |
| `/rateLimits/{limitId}` | — | — | — | — | — | — | — | — (Server/Admin SDK apenas) |

---

## 2. Regras do Firebase Storage (`storage.rules`)

| Caminho | Leitura | Escrita | Limite de Tamanho | MIME Permitidos |
| :--- | :--- | :--- | :---: | :--- |
| `stores/{storeId}/products/{fileName}` | Pública | Dono/Staff ativo da loja ou Master | 2 MB | `image/jpeg`, `image/png`, `image/webp` |
| `stores/{storeId}/theme/{fileName}` | Pública | Dono/Staff ativo da loja ou Master | 5 MB | `image/jpeg`, `image/png`, `image/webp` |
| `couriers/{uid}/avatar/{fileName}` | Pública | Próprio entregador ou Master | 2 MB | `image/jpeg`, `image/png`, `image/webp` |
| `couriers/{uid}/proof/{fileName}` | Autenticado | Próprio entregador ou Master | 2 MB | `image/jpeg`, `image/png`, `image/webp` |
| Qualquer outro caminho (`/{allPaths=**}`) | **Negada** | **Negada** | — | — |

---

## 3. Invariantes Críticas de Segurança (Fases 0–7)

1. **Isolamento Multi-Tenant**: Todas as subcoleções da loja validam propriedade no `/stores/{storeId}` ou vínculo ativo em `/stores/{storeId}/staff/{uid}`.
2. **RBAC Zero-Trust**: `users/{uid}.role` é apenas informativo de navegação; autorização real verifica `/admins/{uid}`, `/stores/{storeId}.ownerId` ou `/stores/{storeId}/staff/{uid}.permissions`.
3. **Integridade Financeira e Pagamentos**: Somente `PIX_MANUAL`, `DINHEIRO` e `CARTAO_NA_ENTREGA` são aceitos. Cliente nunca altera `paymentStatus` para `pago`; apenas funcionário com `confirmPayments` (ou Master) pode confirmar Pix manual.
4. **Privacidade de PII e GPS (LGPD)**:
   - Endereço/telefone completos ficam em `/orders/{id}/private/customer` (invisível ao entregador antes do aceite e à Cozinha quando `hideCustomerInfo == true`).
   - GPS do entregador exige `status == 'EM_ENTREGA'` com throttle mínimo de 8s e deve ser removido ao concluir `ENTREGUE`; uma rotina diária nas Functions limpa coordenadas residuais após 1h e anonimiza pedidos encerrados após 180 dias.
5. **Logs Imutáveis**: `auditLogs`, `dispatchLogs`, `supportAccessLogs` e `clientErrors` proíbem `update` e `delete` por clientes.
6. **Tokens FCM e Preferências Isoladas**: `users/{uid}/fcmTokens` e `users/{uid}/notificationPrefs` só podem ser lidos/gravados pelo próprio usuário ou Master; logout remove o token do dispositivo atual.
7. **Rate Limit de Servidor**: `/rateLimits` bloqueia qualquer leitura/escrita cliente (uso exclusivo das Cloud Functions via Admin SDK).
8. **Regra 1 — Isolamento por Cidade (IBGE) e Raio de Entrega**: A coleção `/cities/{cityId}` (escrita restrita ao Master com `manageMarketplace`; `delete` sempre bloqueado para preservar histórico) controla quais cidades estão `ATIVA`, `EM_BREVE` ou `INATIVA`, além do teto `maxRadiusKm`. O cadastro valida obrigatoriamente código IBGE de 7 dígitos, nome oficial e UF contra o catálogo completo do IBGE (5.571 municípios, com CSP `connect-src` liberado para `servicodados.ibge.gov.br`), além de verificar por geocodificação reversa se as coordenadas pertencem ao mesmo município. A geolocalização do cliente identifica estritamente o município real (`administrative_area_level_2` + `administrative_area_level_1`, nunca `locality` de distrito/bairro e nunca substituição pela cidade ativa mais próxima), exige confirmação explícita em caso de baixa precisão (>5 km) e mantém o isolamento nas consultas Firestore (`where('status', '==', 'active')` + `where('servedCityIds', 'array-contains', cityId)`). Lojas só podem configurar cidade sede `ATIVA` (com pino verificado no mesmo município) e `radiusKm` / `deliveryConfig.maxRadiusKm` respeitando o teto `cities/{cityId}.maxRadiusKm` (e eventual `maxAllowedRadiusKm`), exigindo permissão `editDeliveryArea` (ou Dono/Master). Checkout e `createOrder` (cliente e Cloud Function) rejeitam entregas fora de `servedCityIds` ou além de `radiusKm`, sem adicionar nenhum `get()`/`exists()` em `orders.create`. Leads de interesse (`/cityInterestLeads`) exigem `lgpdConsent == true`, respeitam `optedOut` e são legíveis/gerenciáveis exclusivamente pelo Master.
9. **Regra 2 — Isolamento Estrito do Perfil Cliente**: Papéis vêm exclusivamente de documentos verificados no servidor (`/admins/{uid}`, `/stores/{id}.ownerId`, `/stores/{id}/staff/{uid}` ativo, `/couriers/{uid}` aprovado), nunca de `users/{uid}.role`. Listeners em tempo real revogam acesso imediatamente após remoção/bloqueio. Lançamentos financeiros manuais (`source == 'manual'`) exigem `manageExpenses`; funcionários limitados e clientes puros são bloqueados tanto nas rotas/chunks (`restricted-*` fora do precache PWA) quanto nas Security Rules.

---

## 4. Casos Adversariais Cobertos em `firestore.rules.test.ts` (Devem Retornar `PERMISSION_DENIED`)

1. Escalação de privilégio em `users/{uid}` (`role: 'MASTER'`).
2. Injeção de campos não autorizados (`isVerifiedAdmin: true`).
3. Leitura cruzada de PII (`/users/userA/private/info`), endereços, tokens FCM (`/users/userA/fcmTokens/dev_1`) ou preferências (`/users/userA/notificationPrefs/default`).
4. Raspagem (`list`) global em `/users`.
5. Funcionário `COZINHA` tentando editar própria permissão (`viewFinancial: true`).
6. Escrita cross-tenant em cardápio de outra loja.
7. Sequestro de `storeSlugs/{slug}`.
8. E-mail não verificado tentando acesso Master.
9. IDs inválidos (>128 chars) e timestamps falsificados (`createdAt != request.time`).
10. Alteração de pedido em estado terminal (`ENTREGUE`, `RETIRADO`, `CANCELADO`).
11. Alteração ou exclusão de `auditLogs`, `dispatchLogs`, `supportAccessLogs` ou `clientErrors`.
12. Adulteração de preço/total na criação de pedido ou status inicial diferente de `RECEBIDO` / `paymentStatus: 'pago'`.
13. Salto ilegal na máquina de estados ou cliente cancelando pedido após `CONFIRMADO`.
14. Cozinha lendo `private/customer` com `hideCustomerInfo == true`.
15. Entregador lendo endereço completo antes de aceitar oferta (`OFERTA_PENDENTE`).
16. Entregador se autoaprovando (`approved: true`) ou enviando GPS fora de entrega / abaixo de 8s / sem apagar GPS ao concluir.
17. Cliente, Cozinha (sem `confirmPayments`) ou Entregador marcando Pix manual como `pago`.
18. Lojista marcando própria fatura em `platformInvoices` como `paga`.
19. Usuário falsificando `uid` de terceiros ao registrar `clientErrors` ou tentando ler/escrever em `rateLimits`.
20. Cliente puro tentando ler/escrever `financialEntries`, `cashRegisters`, `stores/{id}/staff`, `platformInvoices`, ou se auto-promover em `/admins/{uid}` ou `/stores/{id}/staff/{uid}` sem convite válido.
21. Atendente limitado (sem `viewFinancial`/`manageExpenses`/`manageCoupons`/`editMenu`) tentando ler/gravar lançamentos manuais financeiros, cupons ou cardápio, ou acessar dados de outra loja (Loja B).
22. Criação de `cityInterestLeads` sem `lgpdConsent == true` ou leitura/edição da lista de leads por não-Master.
23. Cliente ou lojista tentando criar, atualizar ou excluir documentos em `/cities/{cityId}` (e qualquer tentativa de `delete` em `/cities/{cityId}`, bloqueada inclusive para preservar lojas e histórico).
24. Dono ou gerente tentando salvar `stores/{storeId}` com `radiusKm` ou `deliveryConfig.maxRadiusKm` acima de `cities/{cityId}.maxRadiusKm` (ou acima de `maxAllowedRadiusKm`), ou vinculando a loja a uma cidade com status `EM_BREVE`/`INATIVA`.
25. Funcionário sem permissão `editDeliveryArea` (ex.: Atendente/Cozinha ou Gerente sem essa flag) tentando alterar `radiusKm`, `cityId`, `servedCityIds`, `address`, `lat`, `lng`, `distanceMode` ou `deliveryConfig`.

---

## 5. Checklist Opcional de Ativação do Firebase App Check (Quando Desejar Ativar)

O App Check é **estritamente opcional** por padrão (`ENFORCE_APP_CHECK=false`; não inicializado no frontend sem a variável). Para ativá-lo em produção após o lançamento:

1. **Google reCAPTCHA Admin**: Crie uma chave **reCAPTCHA v3** incluindo seus domínios (`seu-dominio.com.br`, `seu-projeto.web.app`).
2. **Firebase Console → App Check**: Registre o app Web com o *Site Key* + *Secret Key* do reCAPTCHA v3.
3. **Frontend (`.env` / CI)**: Defina `VITE_RECAPTCHA_V3_SITE_KEY=<sua_site_key>` e gere novo build (`npm run build`).
4. **Cloud Functions**: Configure `ENFORCE_APP_CHECK=true` nas variáveis da função e faça `firebase deploy --only functions`.
5. **Validação antes de Enforcement**: Monitore por 24–48h em **App Check → Métricas** (confirmando >98% de requisições verificadas) antes de clicar em **Aplicar (Enforce)** para Firestore e Storage.
