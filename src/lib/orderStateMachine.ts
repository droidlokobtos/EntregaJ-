import {
  DeliveryType,
  Order,
  OrderStatus,
  StorePermissions,
  UserRole,
} from '../types/domain';
import { formatCurrencyBRL } from './validators';

export interface OrderStatusMeta {
  key: OrderStatus;
  label: string;
  shortLabel: string;
  description: string;
  kanbanColumn: 'novos' | 'preparo' | 'prontos' | 'entrega' | 'finalizados' | 'cancelados';
  badgeTone: string;
  isTerminal: boolean;
}

export const ORDER_STATUS_META: Record<OrderStatus, OrderStatusMeta> = {
  RECEBIDO: {
    key: 'RECEBIDO',
    label: 'Pedido recebido',
    shortLabel: 'Novo',
    description: 'Aguardando confirmação da loja',
    kanbanColumn: 'novos',
    badgeTone: 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40',
    isTerminal: false,
  },
  CONFIRMADO: {
    key: 'CONFIRMADO',
    label: 'Confirmado',
    shortLabel: 'Confirmado',
    description: 'Pedido aceito e na fila da cozinha',
    kanbanColumn: 'preparo',
    badgeTone: 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40',
    isTerminal: false,
  },
  EM_PREPARO: {
    key: 'EM_PREPARO',
    label: 'Em preparo',
    shortLabel: 'Preparando',
    description: 'Sendo preparado na cozinha',
    kanbanColumn: 'preparo',
    badgeTone: 'text-orange-700 dark:text-orange-300 bg-orange-50 dark:bg-orange-950/40',
    isTerminal: false,
  },
  PRONTO: {
    key: 'PRONTO',
    label: 'Pronto',
    shortLabel: 'Pronto',
    description: 'Embalado e pronto para entrega ou retirada',
    kanbanColumn: 'prontos',
    badgeTone: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40',
    isTerminal: false,
  },
  SAIU_PARA_ENTREGA: {
    key: 'SAIU_PARA_ENTREGA',
    label: 'Saiu para entrega',
    shortLabel: 'Em entrega',
    description: 'Entregador a caminho do endereço',
    kanbanColumn: 'entrega',
    badgeTone: 'text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/40',
    isTerminal: false,
  },
  ENTREGUE: {
    key: 'ENTREGUE',
    label: 'Entregue',
    shortLabel: 'Entregue',
    description: 'Pedido entregue ao cliente',
    kanbanColumn: 'finalizados',
    badgeTone: 'text-stone-700 dark:text-stone-300 bg-stone-100 dark:bg-stone-800',
    isTerminal: true,
  },
  RETIRADO: {
    key: 'RETIRADO',
    label: 'Retirado no balcão',
    shortLabel: 'Retirado',
    description: 'Cliente retirou o pedido na loja',
    kanbanColumn: 'finalizados',
    badgeTone: 'text-stone-700 dark:text-stone-300 bg-stone-100 dark:bg-stone-800',
    isTerminal: true,
  },
  CANCELADO: {
    key: 'CANCELADO',
    label: 'Cancelado',
    shortLabel: 'Cancelado',
    description: 'Pedido cancelado',
    kanbanColumn: 'cancelados',
    badgeTone: 'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40',
    isTerminal: true,
  },
};

export const TERMINAL_ORDER_STATUSES: OrderStatus[] = ['ENTREGUE', 'RETIRADO', 'CANCELADO'];
export const ACTIVE_ORDER_STATUSES: OrderStatus[] = [
  'RECEBIDO',
  'CONFIRMADO',
  'EM_PREPARO',
  'PRONTO',
  'SAIU_PARA_ENTREGA',
];

export function getAllowedNextStatuses(
  fromStatus: OrderStatus,
  deliveryType: DeliveryType
): OrderStatus[] {
  switch (fromStatus) {
    case 'RECEBIDO':
      return ['CONFIRMADO', 'CANCELADO'];
    case 'CONFIRMADO':
      return ['EM_PREPARO', 'CANCELADO'];
    case 'EM_PREPARO':
      return ['PRONTO', 'CANCELADO'];
    case 'PRONTO':
      return deliveryType === 'pickup' ? ['RETIRADO', 'CANCELADO'] : ['SAIU_PARA_ENTREGA', 'CANCELADO'];
    case 'SAIU_PARA_ENTREGA':
      return ['ENTREGUE', 'CANCELADO'];
    case 'ENTREGUE':
    case 'RETIRADO':
    case 'CANCELADO':
    default:
      return [];
  }
}

export function canTransitionOrder(
  fromStatus: OrderStatus,
  toStatus: OrderStatus,
  deliveryType: DeliveryType
): boolean {
  if (fromStatus === toStatus) return false;
  return getAllowedNextStatuses(fromStatus, deliveryType).includes(toStatus);
}

export function canRolePerformTransition(params: {
  role: UserRole;
  isOwnerOrMaster: boolean;
  permissions: StorePermissions | null;
  fromStatus: OrderStatus;
  toStatus: OrderStatus;
  deliveryType: DeliveryType;
}): boolean {
  const { role, isOwnerOrMaster, permissions, fromStatus, toStatus, deliveryType } = params;
  if (!canTransitionOrder(fromStatus, toStatus, deliveryType)) return false;
  if (isOwnerOrMaster || role === 'MASTER' || role === 'DONO') return true;

  if (toStatus === 'CANCELADO') {
    return Boolean(permissions?.cancelOrders);
  }

  if (role === 'COZINHA') {
    return Boolean(
      permissions?.updateOrderStatus &&
        ((fromStatus === 'CONFIRMADO' && toStatus === 'EM_PREPARO') ||
          (fromStatus === 'EM_PREPARO' && toStatus === 'PRONTO'))
    );
  }

  return Boolean(permissions?.updateOrderStatus);
}

export function getTimestampMillis(value: unknown): number {
  if (!value) return Date.now();
  if (typeof value === 'number') return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'object' && value !== null) {
    const maybeTs = value as { toMillis?: () => number; seconds?: number };
    if (typeof maybeTs.toMillis === 'function') return maybeTs.toMillis();
    if (typeof maybeTs.seconds === 'number') return maybeTs.seconds * 1000;
  }
  return Date.now();
}

export const DEFAULT_WHATSAPP_STATUS_TEMPLATES: Record<
  'CONFIRMADO' | 'PRONTO' | 'SAIU_PARA_ENTREGA',
  string
> = {
  CONFIRMADO:
    '✅ Olá {{cliente}}! Seu pedido *#{{numero}}* na *{{loja}}* foi confirmado! Previsão: *{{previsao}}*. Acompanhe ao vivo: {{link_pedido}}',
  PRONTO:
    '🍽️ Olá {{cliente}}! Seu pedido *#{{numero}}* da *{{loja}}* está *PRONTO*! {{tipo_acao}} Total: {{total}}. Acompanhe: {{link_pedido}}',
  SAIU_PARA_ENTREGA:
    '🛵 Olá {{cliente}}! Seu pedido *#{{numero}}* da *{{loja}}* acabou de *SAIR PARA ENTREGA*! Acompanhe: {{link_pedido}}',
};

export function renderStatusWhatsAppMessage(
  order: Order,
  targetStatus: 'CONFIRMADO' | 'PRONTO' | 'SAIU_PARA_ENTREGA',
  customTemplates: Partial<Record<'CONFIRMADO' | 'PRONTO' | 'SAIU_PARA_ENTREGA', string>> | undefined,
  trackingUrl: string
): string {
  const tpl = customTemplates?.[targetStatus]?.trim() || DEFAULT_WHATSAPP_STATUS_TEMPLATES[targetStatus];
  const eta = order.estimatedMinutes ? `${order.estimatedMinutes} min` : '30 a 45 min';
  const tipoAcao =
    order.deliveryType === 'pickup'
      ? 'Você já pode retirar no balcão.'
      : 'Em breve sairá com nosso entregador.';

  const map: Record<string, string> = {
    '{{cliente}}': order.customerDisplayName,
    '{{numero}}': order.orderNumber,
    '{{loja}}': order.storeName,
    '{{previsao}}': eta,
    '{{tipo_acao}}': tipoAcao,
    '{{total}}': formatCurrencyBRL(order.total),
    '{{link_pedido}}': trackingUrl,
  };

  let result = tpl;
  for (const [key, val] of Object.entries(map)) {
    result = result.split(key).join(val);
  }
  return result;
}
