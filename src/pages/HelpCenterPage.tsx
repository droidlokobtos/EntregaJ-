import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronDown,
  ChevronUp,
  HelpCircle,
  MessageCircle,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { AppVersionFooter, PWAInstallButton } from '../components/PWAManager';
import { getPlatformGlobalConfig } from '../lib/platformMasterService';
import { PlatformGlobalConfig } from '../types/domain';

type HelpProfile = 'cliente' | 'loja' | 'entregador' | 'master';

interface FaqItem {
  profile: HelpProfile;
  question: string;
  answer: string;
}

const FAQ_ITEMS: FaqItem[] = [
  // Cliente
  {
    profile: 'cliente',
    question: 'Como funciona o pagamento via Pix?',
    answer:
      'Ao finalizar o pedido com Pix, o EntregaJá gera o QR Code e o código copia-e-cola com o valor exato direto para a conta da loja. Depois de pagar no seu banco, envie o comprovante no WhatsApp da loja pelo botão na tela do pedido e toque em "Já enviei o comprovante". A loja confere no extrato e confirma o preparo.',
  },
  {
    profile: 'cliente',
    question: 'Posso pagar com cartão pela internet?',
    answer:
      'A plataforma trabalha exclusivamente com Pix manual (direto para a loja), dinheiro na entrega (com troco) e cartão na maquininha física na entrega ou retirada.',
  },
  {
    profile: 'cliente',
    question: 'Como acompanho meu pedido e recebo alertas?',
    answer:
      'A tela do pedido atualiza em tempo real a cada etapa (Recebido, Confirmado, Em preparo, Pronto, Saiu para entrega e Entregue). Você também pode instalar o app na tela inicial e ativar notificações push na sua conta.',
  },
  {
    profile: 'cliente',
    question: 'Para que serve o código de 4 dígitos na entrega?',
    answer:
      'O código de confirmação protege seu pedido. Informe os 4 dígitos ao entregador apenas no momento em que receber o pacote em mãos.',
  },
  // Loja / Cozinha
  {
    profile: 'loja',
    question: 'Como confirmar um pagamento Pix com segurança?',
    answer:
      'Nunca confirme um pedido apenas pelo print enviado no WhatsApp. Abra o aplicativo do banco da loja, confirme que o valor caiu na conta e só então clique em "Confirmar pagamento" na aba Pagamentos a confirmar.',
  },
  {
    profile: 'loja',
    question: 'Quando o pedido Pix aparece na tela da cozinha (KDS)?',
    answer:
      'Em Painel > Pagamentos você escolhe entre Política A (padrão: só libera na cozinha depois de confirmar o Pix) ou Política B (aparece na cozinha imediatamente com aviso visível de "Pagamento pendente").',
  },
  {
    profile: 'loja',
    question: 'Como instalar o Painel ou a Cozinha em um tablet?',
    answer:
      'Abra /painel ou /cozinha no Chrome (Android) ou Safari (iPad/iPhone), toque no botão "Instalar" ou em "Adicionar à Tela de Início". O app abre em tela cheia e mantém o alerta sonoro ativo.',
  },
  {
    profile: 'loja',
    question: 'Como funciona a mensalidade da plataforma?',
    answer:
      'O EntregaJá trabalha com uma única mensalidade fixa, sem comissão por pedido e com todos os módulos liberados (cardápio, KDS, entregadores, cupons, financeiro e aparência). Em Painel > Assinatura (/painel/assinatura) você vê suas faturas com QR Code Pix oficial, envia o comprovante ao WhatsApp do Master e acompanha a confirmação sem cadastrar cartão.',
  },
  // Entregador
  {
    profile: 'entregador',
    question: 'Como funciona a fila de entregas?',
    answer:
      'Ao tocar em "Ficar Online", você entra na fila por ordem de chegada (FIFO). Quem está livre há mais tempo recebe a oferta primeiro. Se recusar ou o tempo acabar, você vai para o final da fila.',
  },
  {
    profile: 'entregador',
    question: 'Por que as notificações push não chegaram no meu iPhone?',
    answer:
      'No iPhone (iOS 16.4+), o Safari só permite notificações push se você instalar o app na Tela de Início (Compartilhar > Adicionar à Tela de Início) e abrir pelo ícone instalado.',
  },
  {
    profile: 'entregador',
    question: 'O GPS funciona com a tela bloqueada?',
    answer:
      'Em aplicativos web (PWA), o navegador pode pausar o GPS quando o celular fica bloqueado por muito tempo. Durante entregas ativas, mantenha o app aberto e a tela ativa no suporte.',
  },
  // Master
  {
    profile: 'master',
    question: 'Como funciona a régua de inadimplência?',
    answer:
      'A régua envia avisos antes e no dia do vencimento; após o vencimento a loja entra em carência com aviso pré-bloqueio e, após o prazo configurado, a loja pública pausa novos pedidos e o painel fica restrito à tela de Assinatura (/painel/assinatura). Assim que o Master confirma o Pix, o desbloqueio é imediato.',
  },
  {
    profile: 'master',
    question: 'Como limpar dados de demonstração antes de lançar?',
    answer:
      'No Painel Master > Configurações e Produção, utilize o botão de limpeza de dados de demonstração em ambiente de desenvolvimento e percorra todo o Checklist "Ir para Produção".',
  },
];

import { useAuth } from '../contexts/AuthContext';

const ALL_PROFILE_TABS: { id: HelpProfile; label: string }[] = [
  { id: 'cliente', label: 'Cliente' },
  { id: 'loja', label: 'Lojista & Cozinha' },
  { id: 'entregador', label: 'Entregador' },
  { id: 'master', label: 'Master' },
];

export function HelpCenterPage() {
  const { isMaster, hasStoreAccess, isApprovedCourier, viewMode } = useAuth();
  const [activeProfile, setActiveProfile] = useState<HelpProfile>('cliente');
  const [search, setSearch] = useState('');
  const [openIdx, setOpenIdx] = useState<number | null>(0);
  const [globalCfg, setGlobalCfg] = useState<PlatformGlobalConfig | null>(null);

  useEffect(() => {
    void getPlatformGlobalConfig().then(setGlobalCfg);
  }, []);

  const allowedProfiles = useMemo<HelpProfile[]>(() => {
    const list: HelpProfile[] = ['cliente'];
    if (viewMode === 'staff') {
      if (hasStoreAccess || isMaster) list.push('loja');
      if (isApprovedCourier || isMaster) list.push('entregador');
      if (isMaster) list.push('master');
    }
    return list;
  }, [viewMode, hasStoreAccess, isApprovedCourier, isMaster]);

  const visibleTabs = useMemo(
    () => ALL_PROFILE_TABS.filter((t) => allowedProfiles.includes(t.id)),
    [allowedProfiles]
  );

  useEffect(() => {
    if (!allowedProfiles.includes(activeProfile)) {
      setActiveProfile('cliente');
    }
  }, [allowedProfiles, activeProfile]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return FAQ_ITEMS.filter((item) => {
      if (!allowedProfiles.includes(item.profile)) return false;
      if (!q && item.profile !== activeProfile) return false;
      if (!q) return true;
      return (
        item.question.toLowerCase().includes(q) ||
        item.answer.toLowerCase().includes(q)
      );
    });
  }, [allowedProfiles, activeProfile, search]);

  const masterPhone = (globalCfg?.platformWhatsapp || '5511999990000').replace(/\D/g, '');
  const waSupportUrl = `https://wa.me/${masterPhone}?text=${encodeURIComponent(
    'Olá! Preciso de ajuda com a plataforma EntregaJá.'
  )}`;

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <header className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <p className="text-xs font-bold text-[#EA1D2C] flex items-center gap-1.5">
              <HelpCircle className="w-4 h-4" />
              Central de Ajuda EntregaJá
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold">
              Dúvidas frequentes e suporte rápido
            </h1>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              Encontre respostas diretas sobre seus pedidos ou fale com o suporte oficial no WhatsApp.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <PWAInstallButton compact />
            <a
              href={waSupportUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-tactile inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
            >
              <MessageCircle className="w-4 h-4" />
              Suporte no WhatsApp
            </a>
          </div>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Busque por Pix, entrega, acompanhamento, código de confirmação..."
            aria-label="Buscar na Central de Ajuda"
            className="w-full pl-10 pr-4 py-3 min-h-[44px] rounded-2xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-sm"
          />
        </div>

        {!search.trim() && visibleTabs.length > 1 && (
          <div className="flex flex-wrap max-md:flex-nowrap max-md:overflow-x-auto max-md:no-scrollbar gap-2" role="tablist" aria-label="Perfil de ajuda">
            {visibleTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeProfile === tab.id}
                onClick={() => {
                  setActiveProfile(tab.id);
                  setOpenIdx(0);
                }}
                className={`px-4 py-2 min-h-[40px] max-md:min-h-[44px] rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                  activeProfile === tab.id
                    ? 'bg-[#EA1D2C] text-white'
                    : 'bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-200 dark:hover:bg-stone-700'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
      </header>

      <section className="space-y-2.5" aria-label="Perguntas frequentes">
        {filtered.length === 0 ? (
          <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-8 text-center space-y-2">
            <p className="font-display text-base font-bold">Nenhum resultado encontrado</p>
            <p className="text-xs text-stone-500">
              Tente outro termo ou chame nossa equipe diretamente pelo botão de WhatsApp acima.
            </p>
          </div>
        ) : (
          filtered.map((item, idx) => {
            const isOpen = openIdx === idx;
            return (
              <div
                key={item.question}
                className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden"
              >
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenIdx(isOpen ? null : idx)}
                  className="w-full px-5 py-4 min-h-[52px] text-left flex items-center justify-between gap-3 font-semibold text-sm hover:bg-stone-50 dark:hover:bg-stone-800/40"
                >
                  <span>{item.question}</span>
                  {isOpen ? (
                    <ChevronUp className="w-4 h-4 text-stone-400 shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-stone-400 shrink-0" />
                  )}
                </button>
                {isOpen && (
                  <div className="px-5 pb-4 text-xs sm:text-sm text-stone-600 dark:text-stone-300 leading-relaxed border-t border-stone-100 dark:border-stone-800 pt-3">
                    {item.answer}
                  </div>
                )}
              </div>
            );
          })
        )}
      </section>

      <footer className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 text-stone-600 dark:text-stone-400">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>Quer consultar seus direitos LGPD, exportar ou excluir seus dados?</span>
        </div>
        <Link
          to="/privacidade"
          className="font-bold text-[#EA1D2C] hover:underline whitespace-nowrap"
        >
          Abrir Privacidade e LGPD →
        </Link>
      </footer>

      <AppVersionFooter />
    </div>
  );
}
