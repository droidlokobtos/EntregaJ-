# Roadmap Pós-Lançamento — EntregaJá

Sugestões priorizadas de evolução após a entrada em produção e validação com as primeiras lojas reais.

---

## Curto Prazo (30 – 60 dias pós-lançamento)
- **Programa de fidelidade por loja (Cartão Fidelidade Digital):** a cada *N* pedidos concluídos na mesma loja, liberar cupom automático de recompensa.
- **Avaliação detalhada por item e resposta da loja:** permitir que o cliente avalie embalagem/sabor e o lojista responda publicamente na vitrine.
- **Relatório semanal automático no WhatsApp/E-mail do lojista:** resumo consolidado de faturamento, ticket médio, top produtos e taxa de cancelamento.
- **Ativação opcional de App Check (reCAPTCHA v3):** habilitar em modo monitoramento e depois enforcement quando o tráfego crescer.

---

## Médio Prazo (3 – 6 meses)
- **App Nativo / Wrapper (Capacitor ou React Native) para Entregadores:** elimina a limitação de GPS em segundo plano dos navegadores móveis (PWAs) e adiciona som de chamada em tela bloqueada mesmo em modo economia de bateria.
- **Impressão térmica silenciosa via ponte local (Bluetooth / ESC-POS):** impressão automática ao confirmar pedido sem abrir diálogo de impressão do navegador.
- **Roteirização de entregas agrupadas (batching):** permitir que um mesmo entregador leve 2 pedidos próximos da mesma loja em rota otimizada.
- **Multi-idioma e expansão regional:** suporte a múltiplas cidades/bairros com vitrine filtrada por geolocalização no marketplace (`/`).

---

## Longo Prazo (6 – 12 meses)
- **Cardápio inteligente com sugestões de combo (upsell):** sugerir bebida ou sobremesa com maior conversão no carrinho com base no histórico da loja.
- **Integração fiscal opcional (NFC-e via parceiro externo):** emissão de cupom fiscal sob demanda para lojas que precisarem de automação contábil.
- **API / Webhooks de saída para ERPs e PDVs de restaurantes:** sincronização de estoque e pedidos com sistemas locais de grandes redes.
- **Cobrança recorrente automatizada (opcional):** caso o volume de assinantes ultrapasse a conciliação manual de Pix mensal, adicionar conciliação bancária automatizada via API Pix mantendo o modelo de mensalidade única sem comissão por pedido.
