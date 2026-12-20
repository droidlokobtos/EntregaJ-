import React, { useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { BottomSheet } from './BottomSheet';

interface MobileFilterDrawerProps {
  title?: string;
  activeCount?: number;
  onReset?: () => void;
  children: React.ReactNode;
  buttonLabel?: string;
}

/**
 * Mobile-only (md:hidden) filter drawer trigger + BottomSheet with "Aplicar".
 */
export function MobileFilterDrawer({
  title = 'Filtros',
  activeCount = 0,
  onReset,
  children,
  buttonLabel = 'Filtrar',
}: MobileFilterDrawerProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="md:hidden inline-flex items-center justify-center gap-2 px-3.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs font-bold text-stone-800 dark:text-stone-100 shrink-0"
      >
        <SlidersHorizontal className="w-4 h-4 text-[#EA1D2C]" />
        <span>{buttonLabel}</span>
        {activeCount > 0 && (
          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#EA1D2C] text-white text-[11px] font-bold inline-flex items-center justify-center">
            {activeCount}
          </span>
        )}
      </button>

      <BottomSheet
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        footer={
          <div className="flex items-center gap-2.5">
            {onReset && (
              <button
                type="button"
                onClick={() => {
                  onReset();
                  setOpen(false);
                }}
                className="flex-1 min-h-[48px] rounded-xl border border-stone-200 dark:border-stone-700 text-sm font-bold text-stone-700 dark:text-stone-200"
              >
                Limpar
              </button>
            )}
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="flex-1 min-h-[48px] rounded-xl bg-[#EA1D2C] text-white text-sm font-bold"
            >
              Aplicar
            </button>
          </div>
        }
      >
        <div className="space-y-4">{children}</div>
      </BottomSheet>
    </>
  );
}
