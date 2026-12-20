import { Order, OrderPrivateCustomer, PaymentMethod } from '../types/domain';
import { formatCurrencyBRL } from './validators';

export const DEFAULT_WHATSAPP_TEMPLATE = [
  '🛵 *NOVO PEDIDO #{{numero}}* — {{loja}}',
  '',
  '👤 *Cliente:* {{cliente}} ({{telefone}})',
  '📍 *Tipo:* {{entrega_ou_retirada}}',
  '{{endereco_bloco}}',
  '{{agendamento_bloco}}',
  '',
  '🧾 *Itens do pedido:*',
  '{{itens}}',
  '',
  '💳 *Pagamento:* {{pagamento}}',
  '💵 *Subtotal:* {{subtotal}}',
  '🚚 *Taxa de entrega:* {{taxa_entrega}}',
  '✅ *TOTAL:* {{total}}',
  '{{observacoes_bloco}}',
  '',
  '📲 *Acompanhe seu pedido:* {{link_pedido}}',
].join('\n');

const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  PIX_MANUAL: 'Pix (Pagar e enviar comprovante)',
  DINHEIRO: 'Dinheiro na entrega',
  CARTAO_NA_ENTREGA: 'Cartão na entrega',
};

export function renderWhatsAppOrderMessage(
  order: Order,
  customerPrivate: Pick<OrderPrivateCustomer, 'customerName' | 'customerPhone' | 'address'>,
  trackingUrl: string,
  customTemplate?: string
): string {
  const template = customTemplate && customTemplate.trim().length > 0
    ? customTemplate
    : DEFAULT_WHATSAPP_TEMPLATE;

  const itemsText = order.items
    .map((item) => {
      const lines = [`• ${item.quantity}x ${item.name}${item.variationName ? ` (${item.variationName})` : ''} — ${formatCurrencyBRL(item.lineTotal)}`];
      if (item.addons && item.addons.length > 0) {
        item.addons.forEach((a) => {
          lines.push(`   + ${a.optionName}${a.price > 0 ? ` (${formatCurrencyBRL(a.price)})` : ''}`);
        });
      }
      if (item.notes) {
        lines.push(`   _Obs: ${item.notes}_`);
      }
      return lines.join('\n');
    })
    .join('\n');

  const isDelivery = order.deliveryType === 'delivery';
  const addr = customerPrivate.address;
  const addressBlock = isDelivery && addr
    ? [
        `🏠 *Endereço:* ${addr.street}, ${addr.number}${addr.complement ? ` - ${addr.complement}` : ''}`,
        `📌 *Bairro/Cidade:* ${addr.neighborhood} · ${addr.city}/${addr.state} (CEP ${addr.cep})`,
        ...(addr.reference ? [`🔎 *Referência:* ${addr.reference}`] : []),
      ].join('\n')
    : '🏪 *Retirada no balcão da loja*';

  const scheduleBlock = order.scheduledFor ? `⏰ *Agendado para:* ${order.scheduledFor}` : '';
  const paymentLabel =
    order.paymentMethod === 'DINHEIRO' && order.changeFor
      ? `${PAYMENT_LABELS.DINHEIRO} (Troco para ${formatCurrencyBRL(order.changeFor)})`
      : PAYMENT_LABELS[order.paymentMethod];

  const notesBlock = order.notes ? `\n📝 *Observações gerais:* ${order.notes}` : '';

  const replacements: Record<string, string> = {
    '{{numero}}': order.orderNumber,
    '{{loja}}': order.storeName,
    '{{cliente}}': customerPrivate.customerName,
    '{{telefone}}': customerPrivate.customerPhone,
    '{{entrega_ou_retirada}}': isDelivery ? 'Entrega (Delivery)' : 'Retirada no balcão',
    '{{endereco_bloco}}': addressBlock,
    '{{agendamento_bloco}}': scheduleBlock,
    '{{itens}}': itemsText,
    '{{pagamento}}': paymentLabel,
    '{{subtotal}}': formatCurrencyBRL(order.subtotal),
    '{{taxa_entrega}}': order.deliveryFee === 0 ? 'Grátis' : formatCurrencyBRL(order.deliveryFee),
    '{{total}}': formatCurrencyBRL(order.total),
    '{{observacoes_bloco}}': notesBlock,
    '{{link_pedido}}': trackingUrl,
  };

  let output = template;
  for (const [token, value] of Object.entries(replacements)) {
    output = output.split(token).join(value);
  }
  return output.replace(/\n{3,}/g, '\n\n').trim();
}

export function normalizeWhatsAppDigits(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('55') && digits.length >= 12) return digits;
  if (digits.length >= 10) return `55${digits}`;
  return digits;
}

export function buildWhatsAppLink(phone: string, message: string): string {
  const normalized = normalizeWhatsAppDigits(phone);
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}

export const DEFAULT_COURIER_WHATSAPP_TEMPLATE = [
  '🛵 *NOVA ENTREGA #{{numero}}* — {{loja}}',
  '',
  '📍 *Coleta (Loja):* {{endereco_loja}}',
  '👤 *Cliente:* {{cliente}} ({{telefone_cliente}})',
  '🏠 *Entrega:* {{endereco_cliente}}',
  '🔎 *Referência:* {{referencia}}',
  '',
  '💳 *Pagamento:* {{pagamento}}',
  '💵 *Valor a cobrar:* {{valor_cobrar}}',
  '💰 *Taxa do entregador:* {{ganho_entregador}}',
  '🔐 *Código de entrega:* {{codigo_entrega}}',
  '📝 *Obs.:* {{observacoes}}',
  '',
  '🗺️ *Maps:* {{link_maps}}',
  '🚗 *Waze:* {{link_waze}}',
  '📲 *Painel do pedido:* {{link_pedido}}',
].join('\n');

export function renderCourierWhatsAppMessage(params: {
  order: Order;
  customerPrivate: Pick<OrderPrivateCustomer, 'customerName' | 'customerPhone' | 'address'> | null;
  storeAddress?: string;
  courierPayout?: number;
  trackingUrl: string;
  customTemplate?: string;
}): string {
  const { order, customerPrivate, storeAddress, courierPayout, trackingUrl, customTemplate } = params;
  const template =
    customTemplate && customTemplate.trim().length > 0
      ? customTemplate
      : DEFAULT_COURIER_WHATSAPP_TEMPLATE;

  const addr = customerPrivate?.address;
  const addressLine = addr
    ? `${addr.street}, ${addr.number}${addr.complement ? ` (${addr.complement})` : ''} - ${addr.neighborhood}, ${addr.city}/${addr.state}`
    : order.deliverySummary || 'Ver endereço no painel do entregador';

  const coordsOrAddress =
    addr && typeof addr.lat === 'number' && typeof addr.lng === 'number'
      ? `${addr.lat},${addr.lng}`
      : addressLine;

  const mapsLink = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coordsOrAddress)}`;
  const wazeLink =
    addr && typeof addr.lat === 'number' && typeof addr.lng === 'number'
      ? `https://waze.com/ul?ll=${addr.lat},${addr.lng}&navigate=yes`
      : `https://waze.com/ul?q=${encodeURIComponent(addressLine)}&navigate=yes`;

  const collectOnDelivery =
    order.paymentMethod === 'DINHEIRO' || order.paymentMethod === 'CARTAO_NA_ENTREGA'
      ? formatCurrencyBRL(order.total)
      : 'R$ 0,00 (Pix direto para a loja)';

  const paymentLabel =
    order.paymentMethod === 'DINHEIRO' && order.changeFor
      ? `${PAYMENT_LABELS.DINHEIRO} (Troco p/ ${formatCurrencyBRL(order.changeFor)})`
      : PAYMENT_LABELS[order.paymentMethod];

  const map: Record<string, string> = {
    '{{numero}}': order.orderNumber,
    '{{loja}}': order.storeName,
    '{{endereco_loja}}': storeAddress || order.storeName,
    '{{cliente}}': customerPrivate?.customerName || order.customerDisplayName,
    '{{telefone_cliente}}': customerPrivate?.customerPhone || 'Ver no app',
    '{{endereco_cliente}}': addressLine,
    '{{referencia}}': addr?.reference || 'Nenhuma',
    '{{pagamento}}': paymentLabel,
    '{{valor_cobrar}}': collectOnDelivery,
    '{{ganho_entregador}}': formatCurrencyBRL(courierPayout ?? order.courierPayout ?? 0),
    '{{codigo_entrega}}': order.confirmationCode || '----',
    '{{observacoes}}': order.notes || 'Sem observações',
    '{{link_maps}}': mapsLink,
    '{{link_waze}}': wazeLink,
    '{{link_pedido}}': trackingUrl,
  };

  let output = template;
  for (const [token, value] of Object.entries(map)) {
    output = output.split(token).join(value);
  }
  return output.replace(/\n{3,}/g, '\n\n').trim();
}
