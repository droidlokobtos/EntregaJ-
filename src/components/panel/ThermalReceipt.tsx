import { formatCurrencyBRL } from '../../lib/validators';
import { Order, OrderPrivateCustomer, PaymentMethod } from '../../types/domain';
import { getTimestampMillis } from '../../lib/orderStateMachine';

export type ReceiptWidth = '58mm' | '80mm';

const PAYMENT_SHORT: Record<PaymentMethod, string> = {
  PIX_MANUAL: 'PIX (MANUAL)',
  DINHEIRO: 'DINHEIRO',
  CARTAO_NA_ENTREGA: 'CARTÃO NA ENTREGA',
};

interface ThermalReceiptProps {
  order: Order;
  customerPrivate: OrderPrivateCustomer | null;
  width: ReceiptWidth;
  className?: string;
}

export function ThermalReceipt({
  order,
  customerPrivate,
  width,
  className = '',
}: ThermalReceiptProps) {
  const createdAtMs = getTimestampMillis(order.createdAt);
  const createdTimeStr = new Date(createdAtMs).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  const widthClass = width === '58mm' ? 'thermal-width-58 max-w-[240px]' : 'thermal-width-80 max-w-[320px]';

  return (
    <div
      className={`font-mono bg-white text-black border border-dashed border-stone-400 p-3.5 mx-auto text-[11px] leading-snug space-y-2.5 ${widthClass} ${className}`}
    >
      <div className="text-center border-b border-dashed border-black pb-2 space-y-0.5">
        <p className="font-bold text-xs uppercase tracking-wide">{order.storeName}</p>
        <p>WhatsApp: {order.storeWhatsapp}</p>
        <p className="text-sm font-extrabold pt-1">COMANDA #{order.orderNumber}</p>
        <p>{createdTimeStr}</p>
        <p className="font-bold uppercase">
          {order.deliveryType === 'pickup' ? 'RETIRADA NO BALCÃO' : 'ENTREGA (DELIVERY)'}
          {order.source === 'manual' ? ' · MANUAL' : ''}
        </p>
        {order.scheduledFor && (
          <p className="font-bold uppercase">
            AGENDADO: {new Date(order.scheduledFor).toLocaleString('pt-BR')}
          </p>
        )}
      </div>

      <div className="border-b border-dashed border-black pb-2 space-y-0.5">
        <p>
          <strong>CLIENTE:</strong> {customerPrivate?.customerName || order.customerDisplayName}
        </p>
        {customerPrivate?.customerPhone && (
          <p>
            <strong>TEL:</strong> {customerPrivate.customerPhone}
          </p>
        )}
        {order.deliveryType === 'delivery' && (
          <div className="pt-0.5">
            {customerPrivate?.address ? (
              <>
                <p>
                  <strong>END:</strong> {customerPrivate.address.street},{' '}
                  {customerPrivate.address.number}
                  {customerPrivate.address.complement
                    ? ` (${customerPrivate.address.complement})`
                    : ''}
                </p>
                <p>
                  {customerPrivate.address.neighborhood} - {customerPrivate.address.city}/
                  {customerPrivate.address.state}
                </p>
                {customerPrivate.address.reference && (
                  <p>REF: {customerPrivate.address.reference}</p>
                )}
              </>
            ) : (
              <p>{order.deliverySummary}</p>
            )}
          </div>
        )}
      </div>

      <div className="border-b border-dashed border-black pb-2 space-y-1.5">
        <p className="font-bold uppercase">ITENS</p>
        {order.items.map((item, idx) => (
          <div key={`${item.productId}-${idx}`} className="space-y-0.5">
            <div className="flex justify-between gap-2 font-bold">
              <span>
                {item.quantity}x {item.name}
                {item.variationName ? ` (${item.variationName})` : ''}
              </span>
              <span className="shrink-0 tabular-nums">{formatCurrencyBRL(item.lineTotal)}</span>
            </div>
            {item.addons.map((a, aIdx) => (
              <p key={aIdx} className="pl-2 text-[10px]">
                + {a.optionName}
                {a.price > 0 ? ` (${formatCurrencyBRL(a.price)})` : ''}
              </p>
            ))}
            {item.notes && (
              <p className="pl-2 font-bold uppercase text-[10px]">*** OBS: {item.notes}</p>
            )}
          </div>
        ))}
      </div>

      {order.notes && (
        <div className="border-b border-dashed border-black pb-2 font-bold uppercase">
          OBS GERAL: {order.notes}
        </div>
      )}

      <div className="border-b border-dashed border-black pb-2 space-y-0.5 tabular-nums">
        <div className="flex justify-between">
          <span>SUBTOTAL</span>
          <span>{formatCurrencyBRL(order.subtotal)}</span>
        </div>
        <div className="flex justify-between">
          <span>TAXA ENTREGA</span>
          <span>{order.deliveryFee === 0 ? 'GRÁTIS' : formatCurrencyBRL(order.deliveryFee)}</span>
        </div>
        {order.discount > 0 && (
          <div className="flex justify-between">
            <span>DESCONTO</span>
            <span>-{formatCurrencyBRL(order.discount)}</span>
          </div>
        )}
        <div className="flex justify-between font-extrabold text-xs pt-1">
          <span>TOTAL</span>
          <span>{formatCurrencyBRL(order.total)}</span>
        </div>
      </div>

      <div className="space-y-0.5 text-center">
        <p className="font-bold">PAGAMENTO: {PAYMENT_SHORT[order.paymentMethod]}</p>
        {order.paymentMethod === 'DINHEIRO' && order.changeFor ? (
          <p>
            TROCO PARA {formatCurrencyBRL(order.changeFor)} (LEVAR{' '}
            {formatCurrencyBRL(Math.max(0, order.changeFor - order.total))})
          </p>
        ) : null}
        <p className="text-[10px] pt-1">ID: {order.id.slice(0, 12)}</p>
      </div>
    </div>
  );
}
