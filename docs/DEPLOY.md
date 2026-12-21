# Guia de Deploy Passo a Passo — EntregaJá

Este guia foi escrito para que você consiga colocar o **EntregaJá** no ar do zero, passo a passo, usando o Console do Firebase e do Google Cloud.

---

## 1. Preparar o Projeto no Firebase Console

1. Acesse [console.firebase.google.com](https://console.firebase.google.com) e abra seu projeto (ex.: `modular-bongo-7m2sj`).
2. **Ativar Plano Blaze (obrigatório para Cloud Functions v2 e agendamentos):**
   - No canto inferior esquerdo, clique em **Fazer upgrade** → selecione **Blaze (pagamento conforme o uso)**.
   - O plano Blaze mantém toda a cota gratuita (free tier) mensal, mas libera Cloud Functions e Cloud Scheduler.
3. **Configurar Budget Alert (alerta de gastos — faça agora!):**
   - Acesse [console.cloud.google.com/billing/budgets](https://console.cloud.google.com/billing/budgets).
   - Clique em **Criar orçamento** → defina um valor mensal confortável (ex.: **R$ 50,00** ou **US$ 10**).
   - Configure alertas em **50%**, **90%** e **100%** por e-mail.

---

## 2. Ativar Serviços no Firebase

### 2.1 Authentication
- Menu **Criação → Authentication → Começar**.
- Na aba **Sign-in method**, ative:
  - **Anônimo (OBRIGATÓRIO para checkout de convidado):** clique em **Adicionar novo provedor → Anônimo → Ativar → Salvar**. Todo cliente convidado recebe um `uid` real do Firebase Auth sem mudar a experiência do checkout, eliminando criação de pedidos sem autenticação e permitindo o controle anti-abuso no servidor (limite de **3 pedidos não confirmados por hora** por telefone e por dispositivo em `/orderRateLimits`, com liberação apenas quando a loja confirma o pedido).
  - **Google** (defina e-mail de suporte do projeto).
  - **E-mail/senha** (ative também verificação de e-mail para contas novas).
  - **Telefone** (para login rápido de clientes e entregadores via SMS).
- Na aba **Configurações → Domínios autorizados**, adicione seu domínio próprio (ex.: `app.seudominio.com.br`), além de `localhost` e `seu-projeto.web.app`.

### 2.2 Cloud Firestore
- Menu **Criação → Firestore Database**.
- Confirme o ID do banco configurado em `firebase-applet-config.json` e `firebase.json` (`ai-studio-ee47bbb6-b166-40bb-a98e-c78d983ceb2e`).
- **Backups automáticos (PITR + Backup Agendado):**
  - Em **Firestore → Recuperação de desastres**, ative **Point-in-Time Recovery (PITR)** (permite restaurar qualquer minuto dos últimos 7 dias).
  - Em **Backups**, crie uma agenda **diária** com retenção de 14 ou 30 dias.

### 2.3 Firebase Storage
- Menu **Criação → Storage → Começar** (escolha a mesma região do Firestore, ex.: `southamerica-east1` ou `us-central1`).
- As regras de MIME (`image/jpeg`, `image/png`, `image/webp`) e limite de tamanho (2 MB produtos/avatar/comprovantes, 5 MB banner/logo) estão prontas em `storage.rules`.

### 2.4 Firebase Cloud Messaging (Push Notifications)
1. No Firebase Console, clique na engrenagem → **Configurações do projeto → aba Cloud Messaging**.
2. Na seção **Configuração da Web → Certificados Web Push**, clique em **Gerar par de chaves**.
3. Copie a chave pública (**VAPID Key**) — você vai colá-la na variável `VITE_FIREBASE_VAPID_KEY`.

---

## 3. Configurar Google Maps Platform (Restrito por Domínio)

1. Acesse [console.cloud.google.com/google/maps-apis](https://console.cloud.google.com/google/maps-apis).
2. Ative as APIs: **Maps JavaScript API**, **Places API** e **Geocoding API**.
3. Em **Credenciais**, abra sua API Key do navegador e configure:
   - **Restrições de aplicativo:** `Sites (referenciadores HTTP)`.
   - Adicione apenas seus domínios:
     - `https://seu-projeto.web.app/*`
     - `https://seu-dominio.com.br/*`
     - `http://localhost:3000/*` (remova em produção se quiser chave exclusiva de prod).
   - **Restrições de API:** restrinja somente para `Maps JavaScript API`, `Places API` e `Geocoding API`.

---

## 4. Variáveis de Ambiente

Crie o arquivo `.env` (ou configure no seu CI/CD) com base no `.env.example`:

```env
# Google Maps Platform (chave restrita por domínio)
VITE_GOOGLE_MAPS_API_KEY="AIza..."

# Firebase Cloud Messaging (Chave Web Push VAPID pública)
VITE_FIREBASE_VAPID_KEY="B..."

# Opcional: URL de webhook de alertas para o Master
VITE_SUPPORT_WHATSAPP="5511999999999"
```

> **Sobre ferramentas de demonstração:** NÃO defina `VITE_ENABLE_DEMO_TOOLS=true` em produção. Sem essa variável, botões de seed e simulação ficam ocultos automaticamente.

> **Sobre o Firebase App Check (OPCIONAL):**
> O sistema funciona 100% sem App Check (`ENFORCE_APP_CHECK` tem padrão `false` e o cliente não inicializa App Check sem a variável).
> Se desejar ativar proteção anti-bot depois:
> 1. Crie uma chave **reCAPTCHA v3** em [google.com/recaptcha/admin](https://www.google.com/recaptcha/admin).
> 2. Cadastre-a em **Firebase Console → App Check → Apps → Web**.
> 3. Adicione `VITE_RECAPTCHA_V3_SITE_KEY="6L..."` no build do frontend.
> 4. Nas Cloud Functions, defina `ENFORCE_APP_CHECK=true` e refaça o deploy das Functions.
> 5. Só clique em **Aplicar (Enforce)** no Console do App Check após 24–48h confirmando tráfego verificado.

---

## 5. Build e Deploy Completo via CLI

No terminal, na pasta raiz do projeto:

```bash
# 1. Login na sua conta Google do Firebase
firebase login

# 2. Selecionar o projeto correto
firebase use modular-bongo-7m2sj

# 3. Rodar verificação completa (TypeScript + Rules + Testes + Build)
npm run verify

# 4. Instalar dependências das Cloud Functions e compilar
cd functions && npm install && npm run build && cd ..

# 5. Publicar Regras e Índices do Firestore + Regras do Storage
firebase deploy --only firestore:rules,firestore:indexes,storage

# 6. Publicar Cloud Functions (triggers, despacho FIFO, push FCM, LGPD e SEO /r/:slug)
firebase deploy --only functions

# 7. Publicar Frontend (Firebase Hosting com headers de segurança e rewrite /r/**)
firebase deploy --only hosting
```

---

## 6. Domínio Próprio e SSL (HTTPS)

1. No Firebase Console → **Hosting → Adicionar domínio personalizado**.
2. Informe seu domínio (ex.: `pedir.suaempresa.com.br` ou `entregaja.com.br`).
3. Crie os registros DNS (`TXT` de verificação e `A`/`CNAME`) no painel do seu provedor (Registro.br, Cloudflare, GoDaddy etc.).
4. Aguarde a propagação (15 min a 24h). O certificado **SSL/HTTPS** é emitido e renovado automaticamente pelo Firebase.
5. Volte em **Authentication → Domínios autorizados** e **Google Maps → Restrições HTTP** e adicione o domínio novo.
6. Atualize `public/robots.txt` e `public/sitemap.xml` com seu domínio definitivo antes do deploy final.

---

## 7. Primeiro Acesso Master & Limpeza Pré-Lançamento

1. Crie a conta do administrador Master fazendo login com Google/E-mail verificado.
2. Cadastre o documento `/admins/{seuUid}` no Firestore (ou use o e-mail bootstrap verificado configurado nas regras) com `role: 'administrador'`.
3. Acesse `/master` → **Configurações & Produção** e `/master/financeiro`:
   - Cadastre a **Chave Pix da Plataforma** e o **WhatsApp Oficial** (recebimento de mensalidades e suporte em `/ajuda`).
   - Revise a **mensalidade global (`mensalidadeCentavos`)** (padrão `5990` = R$ 59,90), os dias de teste grátis (padrão `30`) e os prazos da **régua de inadimplência** (aviso prévio, carência e bloqueio).
   - Confirme no Firebase Console → **Functions** que as rotinas agendadas `generateMonthlySubscriptionInvoices` (diária 06:00) e `runDailyDelinquencyRuler` (diária 08:00) foram implantadas com o Cloud Scheduler ativo.
4. Caso tenha testado com dados de demonstração, execute a limpeza antes de abrir ao público (ver [Checklist de Produção](CHECKLIST_PRODUCAO.md)).
