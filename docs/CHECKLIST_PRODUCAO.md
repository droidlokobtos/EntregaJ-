# Checklist de Produção — Pré-Lançamento EntregaJá

Marque cada item abaixo **antes** de divulgar a plataforma para lojas e clientes reais.

---

## 1. Segurança & Credenciais
- [ ] Revisar `firestore.rules` e `storage.rules` publicadas no projeto de produção.
- [ ] Rodar `npm run verify` com 100% de aprovação (TypeScript, ESLint de Regras, Testes Unitários e Build).
- [ ] Restringir chave da API do **Google Maps** no Google Cloud apenas aos domínios de produção e às APIs necessárias (`Maps JavaScript`, `Places`, `Geocoding`).
- [ ] Ativar o provedor **Anônimo** em **Firebase Console → Authentication → Sign-in method** (obrigatório para o checkout de convidado com UID real e limite de 3 pedidos não confirmados/hora por telefone e dispositivo).
- [ ] Confirmar **Domínios autorizados** no Firebase Authentication (remover domínios temporários/de teste não usados).
- [ ] Confirmar que `VITE_ENABLE_DEMO_TOOLS` **não** está definida em produção (botões de seed e simulação ocultos).
- [ ] Confirmar que os chunks administrativos (`dist/assets/restricted-*.js`) não estão listados no precache do `dist/sw.js` e que o manifest do cliente não expõe atalhos para `/painel` ou `/entregador`.
- [ ] Confirmar que não existe nenhum resquício de gateway ou pagamento online (somente `PIX_MANUAL`, `DINHEIRO` e `CARTAO_NA_ENTREGA`).
- [ ] *(Opcional)* Se optar por ativar **Firebase App Check**: cadastrar reCAPTCHA v3 no Console, definir `VITE_RECAPTCHA_V3_SITE_KEY` e `ENFORCE_APP_CHECK=true`, validar métricas por 24–48h antes de aplicar Enforcement.

---

## 2. Dados & Limpeza
- [ ] Limpar todos os dados de demonstração (lojas de teste, pedidos fictícios, entregadores de teste, cupons demo).
- [ ] Implantar `firestore.indexes.json` (`firebase deploy --only firestore:indexes`) garantindo o índice `stores (status + servedCityIds)` e `cityInterestLeads (cityId + createdAt)`.
- [ ] Garantir em `/master` que nenhuma loja ativa está sem cidade IBGE cadastrada (`cityId` / `servedCityIds`) e que `activeCityIds` lista apenas as cidades liberadas para operação.
- [ ] Configurar conta **Master** definitiva em `/admins/{uid}` e revisar equipe Master (`administrador`, `financeiro`, `suporte`).
- [ ] Configurar **Chave Pix da Plataforma**, **WhatsApp de Suporte**, **Mensalidade Única (`mensalidadeCentavos`)**, período padrão de teste (30 dias) e **Régua de Inadimplência** em `/master`.

---

## 3. Infraestrutura, Backups & Custos
- [ ] Projeto no plano **Blaze** com todas as Cloud Functions implantadas sem erro (`firebase functions:log`).
- [ ] **Point-in-Time Recovery (PITR)** e **Backup diário agendado** ativados no Firestore.
- [ ] **Budget Alert (Alerta de Orçamento)** configurado no Google Cloud Billing (50%, 90%, 100%).
- [ ] **Chave Web Push (VAPID)** configurada em `VITE_FIREBASE_VAPID_KEY` e testada em Android e Desktop.
- [ ] Domínio próprio conectado ao Firebase Hosting com **HTTPS/SSL ativo** e `robots.txt` / `sitemap.xml` atualizados.
- [ ] Testar compartilhamento de uma loja real `/r/:slug` no WhatsApp para validar imagem + título + descrição (Open Graph).

---

## 4. Termos Legais & LGPD
- [ ] Revisar **Termos de Uso** e **Política de Privacidade** em `/termos` e `/privacidade` com os dados da sua empresa (CNPJ, razão social, e-mail DPO/suporte).
- [ ] Confirmar funcionamento da função agendada `cleanupLgpdGpsAndAnonymizeOldOrders` no Cloud Scheduler.
- [ ] Confirmar exclusão de conta / exportação de dados no perfil do usuário.

---

## 5. Teste Real de Ponta a Ponta (Smoke Test em Produção)
- [ ] **Teste real com 2 celulares:**
  - Celular 1 (Entregador): instalado na tela inicial, botão **ONLINE**, recebe alerta sonoro + push ao despachar pedido.
  - Celular 2 (Cliente): faz pedido real em uma loja cadastrada, acompanha status e fornece o código de 4 dígitos na entrega.
- [ ] **Teste real de Pix de R$ 1,00:**
  - Criar produto teste de R$ 1,00 em loja piloto.
  - Gerar QR Code e Copia e Cola no checkout (`PIX_MANUAL`).
  - Pagar R$ 1,00 real no app do banco, enviar comprovante no WhatsApp da loja.
  - Confirmar pagamento manualmente no `/painel/pedidos`, verificar entrada no DRE/Financeiro e depois cancelar/estornar ou desativar o produto teste.
- [ ] Verificar em `/master` (e coleção `/clientErrors`) que nenhum erro de runtime ocorreu durante os testes.
