import React, { useEffect } from 'react';
import { AlertTriangle, CheckCircle2, Inbox, RotateCcw, X } from 'lucide-react';

export function PageRouteSkeleton() {
  return (
    <div
      role="status"
      aria-label="Carregando página"
      className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6"
    >
      <div className="h-8 w-56 rounded-xl bg-stone-200 dark:bg-stone-800 animate-pulse" />
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {[1, 2, 3].map((i) => (
          <div
            key={i}
            className="h-44 rounded-3xl bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 p-5 space-y-3 animate-pulse"
          >
            <div className="h-4 w-2/3 rounded-lg bg-stone-200 dark:bg-stone-800" />
            <div className="h-3 w-full rounded-lg bg-stone-100 dark:bg-stone-800/70" />
            <div className="h-3 w-4/5 rounded-lg bg-stone-100 dark:bg-stone-800/70" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function EmptyStateCard({
  title,
  description,
  actionLabel,
  onAction,
  icon,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: React.ReactNode;
}) {
  return (
    <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-8 text-center space-y-3">
      <div className="w-12 h-12 rounded-2xl bg-stone-100 dark:bg-stone-800 text-stone-500 dark:text-stone-300 flex items-center justify-center mx-auto">
        {icon || <Inbox className="w-6 h-6" />}
      </div>
      <h3 className="font-display text-base font-extrabold">{title}</h3>
      <p className="text-xs sm:text-sm text-stone-500 dark:text-stone-400 max-w-md mx-auto leading-relaxed">
        {description}
      </p>
      {actionLabel && onAction && (
        <div className="pt-1">
          <button
            type="button"
            onClick={onAction}
            className="btn-tactile inline-flex items-center justify-center px-5 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-bold hover:bg-red-700"
          >
            {actionLabel}
          </button>
        </div>
      )}
    </div>
  );
}

export function ErrorRetryBanner({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-red-800 dark:text-red-200 flex flex-wrap items-center justify-between gap-3 text-xs"
    >
      <div className="flex items-center gap-2.5">
        <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
        <span className="font-semibold">{message}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl bg-red-600 text-white font-bold hover:bg-red-700"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Tentar de novo
        </button>
      )}
    </div>
  );
}

export function SuccessToast({
  message,
  onClose,
}: {
  message: string | null;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!message) return;
    const t = window.setTimeout(onClose, 3800);
    return () => window.clearTimeout(t);
  }, [message, onClose]);

  if (!message) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="no-print fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 px-4 py-3 rounded-2xl shadow-xl flex items-center gap-2.5 text-xs font-bold max-w-[92vw]"
    >
      <CheckCircle2 className="w-4 h-4 text-emerald-400 dark:text-emerald-600 shrink-0" />
      <span>{message}</span>
      <button
        type="button"
        onClick={onClose}
        aria-label="Fechar confirmação"
        className="p-1 opacity-70 hover:opacity-100"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
