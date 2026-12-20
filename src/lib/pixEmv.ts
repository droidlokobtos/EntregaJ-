import { Order, PixKeyType } from '../types/domain';
import { centsToReais, formatCentsBRL, reaisToCents } from './money';
import { buildWhatsAppLink } from './whatsapp';

/**
 * Normalizes strings to ASCII uppercase without accents for EMV BR Code compliance
 * (Banco Central do Brasil Manual de Padrões para Iniciação do Pix).
 */
export function sanitizeEmvText(input: string, maxLength: number): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 \-\.\/]/g, '')
    .trim()
    .toUpperCase()
    .slice(0, maxLength);
}

/**
 * Formats an EMV TLV field: ID (2 chars) + Length (2 digits) + Value.
 */
function emvField(id: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${id}${len}${value}`;
}

/**
 * Computes CRC-16/CCITT-FALSE (polynomial 0x1021, initial value 0xFFFF, no reflection, xorOut 0x0000)
 * as mandated by the EMVCo / Banco Central Pix BR Code specification.
 */
export function computePixCrc16(payloadWithoutCrc: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payloadWithoutCrc.length; i++) {
    crc ^= payloadWithoutCrc.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Verifies the CRC-16 checksum at the tail of any Pix BR Code string.
 */
export function verifyPixBrCodeCrc(brCode: string): boolean {
  const trimmed = brCode.trim();
  if (trimmed.length < 12) return false;
  const crcTagIndex = trimmed.lastIndexOf('6304');
  if (crcTagIndex < 0 || crcTagIndex + 8 !== trimmed.length) return false;
  const body = trimmed.slice(0, crcTagIndex + 4);
  const providedCrc = trimmed.slice(crcTagIndex + 4).toUpperCase();
  return computePixCrc16(body) === providedCrc;
}

/**
 * Normalizes a Pix key according to its declared type for EMV payload compatibility.
 */
export function normalizePixKey(key: string, type: PixKeyType): string {
  const raw = key.trim();
  if (type === 'cpf_cnpj') {
    return raw.replace(/\D/g, '');
  }
  if (type === 'telefone') {
    const digits = raw.replace(/\D/g, '');
    if (digits.startsWith('55') && digits.length >= 12) return `+${digits}`;
    if (digits.length >= 10) return `+55${digits}`;
    return raw;
  }
  if (type === 'email') {
    return raw.toLowerCase();
  }
  return raw;
}

export function validatePixKey(key: string, type: PixKeyType): { valid: boolean; reason?: string } {
  const normalized = normalizePixKey(key, type);
  if (!normalized) return { valid: false, reason: 'Informe a chave Pix.' };

  if (type === 'cpf_cnpj') {
    if (!/^\d{11}$|^\d{14}$/.test(normalized)) {
      return { valid: false, reason: 'CPF deve ter 11 dígitos ou CNPJ 14 dígitos.' };
    }
  } else if (type === 'telefone') {
    if (!/^\+55\d{10,11}$/.test(normalized)) {
      return { valid: false, reason: 'Informe um telefone válido com DDD (10 ou 11 dígitos).' };
    }
  } else if (type === 'email') {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      return { valid: false, reason: 'Informe um e-mail válido para a chave Pix.' };
    }
  } else if (type === 'aleatoria') {
    if (normalized.length < 16 || normalized.length > 77) {
      return { valid: false, reason: 'Chave aleatória deve ter entre 16 e 77 caracteres.' };
    }
  }
  return { valid: true };
}

export interface GeneratePixBrCodeInput {
  pixKey: string;
  pixKeyType?: PixKeyType;
  beneficiaryName: string;
  city: string;
  amountCents: number;
  txid?: string;
  description?: string;
}

/**
 * Generates a static Pix BR Code ("Pix Copia e Cola") compliant with EMVCo / BCB
 * with exact integer-cent amount and validated CRC-16/CCITT-FALSE.
 */
export function generateStaticPixBrCode(input: GeneratePixBrCodeInput): string {
  const key = input.pixKeyType
    ? normalizePixKey(input.pixKey, input.pixKeyType)
    : input.pixKey.trim();

  if (!key) {
    throw new Error('Chave Pix obrigatória para gerar o código Pix.');
  }

  const merchantName = sanitizeEmvText(input.beneficiaryName || 'ENTREGAJA', 25) || 'ENTREGAJA';
  const merchantCity = sanitizeEmvText(input.city || 'SAO PAULO', 15) || 'SAO PAULO';
  const cleanTxid =
    (input.txid || '***')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9*]/g, '')
      .slice(0, 25) || '***';

  // ID 26: Merchant Account Information (GUI + Key + optional description)
  let mai = emvField('00', 'br.gov.bcb.pix') + emvField('01', key.slice(0, 77));
  if (input.description) {
    const cleanDesc = sanitizeEmvText(input.description, 40);
    if (cleanDesc) {
      mai += emvField('02', cleanDesc);
    }
  }

  const amountStr =
    Number.isInteger(input.amountCents) && input.amountCents > 0
      ? centsToReais(input.amountCents).toFixed(2)
      : '';

  const additionalData = emvField('05', cleanTxid);

  let payload = '';
  payload += emvField('00', '01'); // Payload Format Indicator
  payload += emvField('01', '11'); // Point of Initiation Method: 11 = static
  payload += emvField('26', mai); // Merchant Account Information - Pix
  payload += emvField('52', '0000'); // Merchant Category Code
  payload += emvField('53', '986'); // Transaction Currency: BRL (986)
  if (amountStr) {
    payload += emvField('54', amountStr); // Transaction Amount
  }
  payload += emvField('58', 'BR'); // Country Code
  payload += emvField('59', merchantName); // Merchant Name (max 25)
  payload += emvField('60', merchantCity); // Merchant City (max 15)
  payload += emvField('62', additionalData); // Additional Data Field Template (txid)
  payload += '6304'; // CRC16 header

  const crc = computePixCrc16(payload);
  return `${payload}${crc}`;
}

export const PIX_KEY_TYPE_LABELS: Record<PixKeyType, string> = {
  cpf_cnpj: 'CPF / CNPJ',
  telefone: 'Telefone',
  email: 'E-mail',
  aleatoria: 'Chave Aleatória',
};

export function buildPixProofWhatsAppMessage(params: {
  order: Pick<Order, 'id' | 'orderNumber' | 'storeName' | 'total' | 'financialSnapshot'>;
  customerName: string;
  trackingUrl: string;
}): string {
  const totalCents =
    params.order.financialSnapshot?.totalCents ?? reaisToCents(params.order.total);
  return [
    `Olá, *${params.order.storeName}*! Segue o comprovante do pagamento via *Pix* do meu pedido:`,
    '',
    `🧾 *Pedido:* #${params.order.orderNumber}`,
    `👤 *Cliente:* ${params.customerName}`,
    `💰 *Valor pago:* ${formatCentsBRL(totalCents)}`,
    `🔗 *Link do pedido:* ${params.trackingUrl}`,
    '',
    '_(Anexando o comprovante logo abaixo)_',
  ].join('\n');
}

export function buildPixProofWhatsAppLink(params: {
  storeWhatsapp: string;
  order: Pick<Order, 'id' | 'orderNumber' | 'storeName' | 'total' | 'financialSnapshot'>;
  customerName: string;
  trackingUrl: string;
}): string {
  const message = buildPixProofWhatsAppMessage({
    order: params.order,
    customerName: params.customerName,
    trackingUrl: params.trackingUrl,
  });
  return buildWhatsAppLink(params.storeWhatsapp, message);
}

export function buildInvoiceProofWhatsAppLink(params: {
  masterWhatsapp: string;
  storeName: string;
  periodKey: string;
  totalDueCents: number;
  invoiceId: string;
}): string {
  const msg = [
    `Olá! Segue o comprovante de pagamento via *Pix* da fatura *EntregaJá*:`,
    '',
    `🏪 *Loja:* ${params.storeName}`,
    `📅 *Referência:* ${params.periodKey}`,
    `🧾 *Fatura:* #${params.invoiceId.slice(-6).toUpperCase()}`,
    `💰 *Valor:* ${formatCentsBRL(params.totalDueCents)}`,
    '',
    '_(Comprovante anexado abaixo)_',
  ].join('\n');
  return buildWhatsAppLink(params.masterWhatsapp, msg);
}
