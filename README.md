# EntregaJá — Plataforma Multi-Tenant de Delivery (PWA)

O **EntregaJá** é uma plataforma completa de delivery multi-lojas (multi-tenant) projetada para operação real no Brasil: **vitrine pública por loja (`/r/:slug`)**, **cardápio completo com variações e complementos**, **checkout com Pix manual direto na loja (com comprovante por WhatsApp), dinheiro com troco e cartão na entrega**, **painel de pedidos e cozinha (KDS)** com alertas sonoros, **fila FIFO de entregadores próprios e da plataforma**, **módulo financeiro em centavos**, **cupons**, **assinatura por mensalidade única sem comissão por pedido (Pix manual)** e **PWA instalável com push notifications (FCM)**.

> **Decisão de escopo financeiro:** A plataforma **não processa pagamentos online** e não usa gateway/split de cartão. Toda cobrança ocorre direto entre cliente e loja via **Pix Manual** (QR Code + Copia e Cola + comprovante no WhatsApp), **Dinheiro** ou **Cartão na entrega**.

---

## Arquitetura Geral

```text
+-----------------------------------------------------------------------+
|                       CLIENTES / LOJAS / ENTREGADORES                 |
|  PWA Instalável (React 19 + TypeScript + Vite + Tailwind CSS v4)      |
|  - Cliente:    / , /r/:slug , /checkout , /pedido/:id , /ajuda        |
|  - Loja & KDS: /painel , /painel/pedidos , /cozinha , /painel/fin...  |
|  - Entregador: /entregador , /entregador/cadastro                     |
|  - Master:     /master , /master/financeiro                           |
|  - Service Workers: Workbox (shell/assets) + firebase-messaging-sw.js |
+-----------------------------------+-----------------------------------+
                                    |
                     HTTPS / Firebase SDK / Maps JS
                                    v
+-----------------------------------------------------------------------+
|                      FIREBASE & GOOGLE CLOUD                          |
|  - Firebase Auth: Google, E-mail/Senha e Telefone (SMS)               |
|  - Cloud Firestore: Multi-tenant + PII isolada + Regras Zero-Trust    |
|  - Firebase Storage: Fotos de produtos, tema e entregas (MIME/size)   |
|  - Cloud Functions v2 (Node 20):                                      |
|      * createOrder (recalculo em centavos + idempotência)             |
|      * dispatchNextCourier / respondDispatchOffer (fila FIFO)         |
|      * sweepExpiredOffersAndHeartbeats / expirePendingPixOrders       |
|      * Triggers FCM Push (Loja, Cozinha, Entregador, Cliente, Master) |
|      * cleanupLgpdGpsAndAnonymizeOldOrders (rotina diária LGPD)       |
|      * renderStoreMeta (Open Graph dinâmico /r/:slug p/ WhatsApp)     |
|  - Firebase Hosting: SPA + CSP/Security Headers + rewrite /r/**       |
|  - Firebase Cloud Messaging (FCM): Push web/PWA                       |
|  - Google Maps Platform: Seleção de endereço, distância e raio        |
+-----------------------------------------------------------------------+
```

---

## Stack Tecnológica

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, React Router v7, Lucide Icons, Framer Motion, `vite-plugin-pwa`, `qrcode.react`, `@vis.gl/react-google-maps`.
- **Backend / Serverless:** Firebase Auth, Cloud Firestore, Firebase Storage, Cloud Functions v2 (`functions/src/index.ts`), Firebase Cloud Messaging, Firebase Hosting.
- **Segurança & Qualidade:** Firestore Security Rules + Storage Security Rules auditadas via `@firebase/eslint-plugin-security-rules`, testes unitários determinísticos (`tsx` + `node:assert`), suíte Playwright E2E (`tests/e2e/critical-flows.spec.ts`), App Check opcional (ativável sem alterar código).

---

## Estrutura de Pastas

```text
/
├── public/                     # Manifests PWA (3 escopos), ícones PNG/maskable, offline.html,
│                               # firebase-messaging-sw.js, robots.txt, sitemap.xml
├── src/
│   ├── components/             # UI base, PWAManager, NotificationSettingsPanel, ErrorBoundary,
│   │   ├── master/             # Painel Master (Lojas, Planos, Faturas, Suporte, Produção)
│   │   └── ui/                 # FeedbackStates (skeleton, empty, error, offline)
│   ├── contexts/               # AuthContext, CartContext, ThemeContext
│   ├── hooks/                  # usePWA, useSafeAction (anti duplo-clique)
│   ├── lib/                    # Serviços Firestore, money.ts (centavos), pixEmv.ts,
│   │                           # orderStateMachine.ts, dispatchService.ts, pushService.ts,
│   │                           # seoSchema.ts, themeEngine.ts, planGuard.ts, testes *.test.ts
│   ├── pages/                  # Páginas code-split via React.lazy (/r/:slug, /painel, /cozinha...)
│   └── types/domain.ts         # Contratos TypeScript de todas as coleções
├── functions/src/index.ts      # Cloud Functions v2 (Pedidos, Despacho, Pix, Push, LGPD, SEO)
├── tests/e2e/                  # Testes Playwright dos 6 fluxos críticos
├── docs/                       # Guias de Deploy, Checklist de Produção, QA e Manuais por Perfil
├── firestore.rules             # Regras de segurança do Firestore
├── storage.rules               # Regras de segurança do Firebase Storage
├── firestore.indexes.json      # Índices compostos do Firestore
├── firebase.json               # Configuração Hosting + Headers CSP + Functions + Rules
└── security_spec.md            # Matriz Perfil × Coleção × Operação + casos adversariais
```

---

## Como Rodar Localmente

### Pré-requisitos
- Node.js 20+ e npm 10+
- Firebase CLI (`npm install -g firebase-tools`) para deploy e emuladores

### 1. Instalar dependências e configurar `.env`
```bash
npm install
cp .env.example .env
```
Preencha no `.env` as variáveis desejadas (ex.: `VITE_GOOGLE_MAPS_API_KEY`, `VITE_FIREBASE_VAPID_KEY`).  
*(Opcional)* Para exibir botões de seed/simulação em ambiente local, adicione `VITE_ENABLE_DEMO_TOOLS=true`. **Nunca** ative em produção.

### 2. Rodar em desenvolvimento (porta 3000)
```bash
npm run dev
```

### 3. Rodar com Firebase Emulators (recomendado para testes isolados)
```bash
firebase emulators:start
```

### 4. Comando único de verificação completa
Antes de qualquer deploy, execute:
```bash
npm run verify
```
Esse comando executa em sequência:
1. `npm run lint` (`tsc --noEmit`)
2. `npm run test:rules` (ESLint de segurança em `DRAFT_firestore.rules` e `firestore.rules`)
3. `npm run test:unit` (`moneyAndCoupons.test.ts`, `fase6.test.ts`, `fase7.test.ts`)
4. `npm run build` (build de produção com geração de Service Worker Workbox e code-splitting)

---

## Documentação Complementar

- **[Guia de Deploy Passo a Passo](docs/DEPLOY.md)**
- **[Checklist de Lançamento em Produção](docs/CHECKLIST_PRODUCAO.md)**
- **[Checklist de QA Manual por Perfil](docs/QA_CHECKLIST.md)**
- **[Manual do Lojista](docs/MANUAL_LOJISTA.md)**
- **[Manual do Entregador](docs/MANUAL_ENTREGADOR.md)**
- **[Manual do Administrador Master](docs/MANUAL_MASTER.md)**
- **[Guia de Operação, Custos e Troubleshooting](docs/OPERACAO.md)**
- **[Especificação de Segurança (Matriz RBAC)](security_spec.md)**
- **[Roadmap Pós-Lançamento](docs/ROADMAP.md)**
