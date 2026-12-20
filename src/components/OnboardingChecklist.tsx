import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bike,
  CheckCircle2,
  ChevronRight,
  Circle,
  Sparkles,
  Store as StoreIcon,
  X,
} from 'lucide-react';
import { Store } from '../types/domain';

interface StoreOnboardingProps {
  store: Store;
  productCount: number;
  staffCount: number;
  onJumpToTab: (tab: string) => void;
}

export function StoreOnboardingChecklist({
  store,
  productCount,
  staffCount,
  onJumpToTab,
}: StoreOnboardingProps) {
  const dismissKey = `entregaja_store_onboarding_hide_${store.id}`;
  const [hidden, setHidden] = useState<boolean>(() => {
    try {
      return localStorage.getItem(dismissKey) === '1';
    } catch {
      return false;
    }
  });

  const steps = [
    {
      id: 'logo',
      label: 'Logo e identidade visual',
      done: Boolean(store.theme?.logoUrl || store.theme?.presetId),
      actionLabel: 'Personalizar',
      tab: 'theme',
    },
    {
      id: 'menu',
      label: 'Cadastrar produtos no cardápio',
      done: productCount > 0,
      actionLabel: 'Cardápio',
      tab: 'menu',
    },
    {
      id: 'hours',
      label: 'Horário de funcionamento e WhatsApp',
      done: Boolean(store.whatsapp && store.whatsapp.length >= 10),
      actionLabel: 'Configurar',
      tab: 'delivery',
    },
    {
      id: 'delivery',
      label: 'Taxa de entrega ou retirada',
      done: Boolean(store.deliveryConfig),
      actionLabel: 'Entrega',
      tab: 'delivery',
    },
    {
      id: 'pix',
      label: 'Chave Pix manual e pagamentos',
      done: Boolean(store.paymentConfig?.pixKey || store.paymentConfig?.acceptCash),
      actionLabel: 'Pagamentos',
      tab: 'payments',
    },
    {
      id: 'team',
      label: 'Equipe e permissões',
      done: staffCount > 0,
      actionLabel: 'Equipe',
      tab: 'team',
    },
    {
      id: 'publish',
      label: 'Loja ativa e link publicado',
      done: store.status === 'active' && store.isOpen !== false,
      actionLabel: 'Ver loja',
      href: `/r/${store.slug}`,
    },
  ];

  const completed = steps.filter((s) => s.done).length;
  const pct = Math.round((completed / steps.length) * 100);

  if (hidden || completed === steps.length) return null;

  return (
    <section
      aria-label="Checklist de configuração da loja"
      className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 space-y-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-xs font-bold text-[#EA1D2C] flex items-center gap-1.5">
            <StoreIcon className="w-4 h-4" />
            Configure sua loja · {completed} de {steps.length} etapas ({pct}%)
          </p>
          <h3 className="font-display text-base font-extrabold">
            Deixe sua vitrine pronta para receber pedidos
          </h3>
        </div>
        <button
          type="button"
          onClick={() => {
            try {
              localStorage.setItem(dismissKey, '1');
            } catch {
              // ignore
            }
            setHidden(true);
          }}
          aria-label="Ocultar checklist inicial"
          className="p-2 min-w-[44px] min-h-[44px] md:min-w-[40px] md:min-h-[40px] rounded-xl text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 flex items-center justify-center"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="h-2 rounded-full bg-stone-100 dark:bg-stone-800 overflow-hidden">
        <div
          className="h-full rounded-full bg-[#EA1D2C] transition-all"
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {steps.map((step) => (
          <div
            key={step.id}
            className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl border border-stone-200 dark:border-stone-800 text-xs"
          >
            <span className="flex items-center gap-2 min-w-0">
              {step.done ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <Circle className="w-4 h-4 text-stone-300 dark:text-stone-600 shrink-0" />
              )}
              <span className={`truncate ${step.done ? 'line-through text-stone-400' : 'font-semibold'}`}>
                {step.label}
              </span>
            </span>
            {!step.done &&
              (step.href ? (
                <Link
                  to={step.href}
                  className="text-[#EA1D2C] font-bold inline-flex items-center shrink-0"
                >
                  {step.actionLabel}
                  <ChevronRight className="w-3.5 h-3.5" />
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => step.tab && onJumpToTab(step.tab)}
                  className="text-[#EA1D2C] font-bold inline-flex items-center shrink-0"
                >
                  {step.actionLabel}
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              ))}
          </div>
        ))}
      </div>
    </section>
  );
}

export function CourierOnboardingGuide() {
  const key = 'entregaja_courier_onboarding_hide_v1';
  const [hidden, setHidden] = useState<boolean>(() => {
    try {
      return localStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  });

  if (hidden) return null;

  return (
    <section
      aria-label="Guia rápido do entregador"
      className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 space-y-3"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-display text-sm font-extrabold">
          <Bike className="w-4 h-4" />
          Como funciona a fila e as entregas
        </div>
        <button
          type="button"
          onClick={() => {
            try {
              localStorage.setItem(key, '1');
            } catch {
              // ignore
            }
            setHidden(true);
          }}
          aria-label="Fechar guia do entregador"
          className="p-1.5 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 inline-flex items-center justify-center rounded-lg text-stone-400 hover:text-stone-700"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <ol className="grid sm:grid-cols-3 gap-2.5 text-xs text-stone-600 dark:text-stone-300">
        <li className="p-3 rounded-2xl bg-stone-50 dark:bg-stone-800/50 space-y-1">
          <p className="font-bold text-stone-900 dark:text-stone-100">1. Permissões e Som</p>
          <p>Ative localização (GPS) e notificações push para receber ofertas com som forte.</p>
        </li>
        <li className="p-3 rounded-2xl bg-stone-50 dark:bg-stone-800/50 space-y-1">
          <p className="font-bold text-stone-900 dark:text-stone-100">2. Fila por ordem de chegada</p>
          <p>Ao ficar ONLINE, você entra no fim da fila. Quem está livre há mais tempo recebe primeiro.</p>
        </li>
        <li className="p-3 rounded-2xl bg-stone-50 dark:bg-stone-800/50 space-y-1">
          <p className="font-bold text-stone-900 dark:text-stone-100">3. Aceite e código</p>
          <p>Aceite dentro do tempo limite, colete na loja e confirme os 4 dígitos na entrega ao cliente.</p>
        </li>
      </ol>
    </section>
  );
}

export function CustomerFirstOrderGuide() {
  const key = 'entregaja_customer_guide_hide_v1';
  const [hidden, setHidden] = useState<boolean>(() => {
    try {
      return localStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  });

  if (hidden) return null;

  return (
    <section
      aria-label="Como fazer seu primeiro pedido"
      className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
    >
      <div className="space-y-1">
        <p className="text-xs font-bold text-[#EA1D2C] flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5" />
          Primeiro pedido no EntregaJá?
        </p>
        <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-300">
          1) Escolha a loja · 2) Monte sua sacola · 3) Pague por <strong>Pix direto à loja</strong>, dinheiro ou cartão na entrega e acompanhe ao vivo.
        </p>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <Link
          to="/ajuda"
          className="px-3.5 py-2 min-h-[44px] md:min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-bold inline-flex items-center hover:bg-stone-50 dark:hover:bg-stone-800"
        >
          Central de Ajuda
        </Link>
        <button
          type="button"
          onClick={() => {
            try {
              localStorage.setItem(key, '1');
            } catch {
              // ignore
            }
            setHidden(true);
          }}
          aria-label="Ocultar dica de primeiro pedido"
          className="p-2 min-w-[44px] min-h-[44px] md:min-w-[40px] md:min-h-[40px] rounded-xl text-stone-400 hover:text-stone-700 flex items-center justify-center"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </section>
  );
}
