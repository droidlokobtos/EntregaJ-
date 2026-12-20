import React, { useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { BottomSheet } from './BottomSheet';

export interface MobileNavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
  onSelect: () => void;
}

interface MobileBottomNavProps {
  primaryItems: MobileNavItem[];
  moreItems?: MobileNavItem[];
  activeId: string;
  moreTitle?: string;
}

/**
 * Mobile-only (md:hidden) fixed bottom navigation bar with up to 5 destinations
 * plus an optional "Mais" bottom sheet for secondary panel sections.
 * Zero rendering impact on desktop (>= 768px).
 */
export function MobileBottomNav({
  primaryItems,
  moreItems = [],
  activeId,
  moreTitle = 'Mais opções',
}: MobileBottomNavProps) {
  const [moreOpen, setMoreOpen] = useState(false);

  const visiblePrimary = moreItems.length > 0 ? primaryItems.slice(0, 4) : primaryItems.slice(0, 5);
  const isMoreActive = moreItems.some((item) => item.id === activeId);
  const moreBadgeTotal = moreItems.reduce((sum, item) => sum + (item.badge || 0), 0);
  const totalSlots = visiblePrimary.length + (moreItems.length > 0 ? 1 : 0);

  const gridColsClass =
    totalSlots === 5
      ? 'grid-cols-5'
      : totalSlots === 4
        ? 'grid-cols-4'
        : totalSlots === 3
          ? 'grid-cols-3'
          : 'grid-cols-2';

  return (
    <>
      <nav
        aria-label="Navegação móvel do painel"
        className="no-print md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-stone-900/95 backdrop-blur-md border-t border-stone-200 dark:border-stone-800 pb-safe"
      >
        <div className={`grid ${gridColsClass} h-16 mobile-landscape-compact-bar items-center`}>
          {visiblePrimary.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeId;
            return (
              <button
                key={item.id}
                type="button"
                onClick={item.onSelect}
                className={`relative min-h-[44px] h-full flex flex-col items-center justify-center gap-0.5 px-1 transition-colors ${
                  active
                    ? 'text-[#EA1D2C] font-bold'
                    : 'text-stone-500 dark:text-stone-400 font-medium'
                }`}
              >
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {Boolean(item.badge && item.badge > 0) && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#EA1D2C] text-white text-[10px] font-bold flex items-center justify-center">
                      {item.badge! > 99 ? '99+' : item.badge}
                    </span>
                  )}
                </div>
                <span className="text-[10px] leading-tight truncate max-w-full">
                  {item.label}
                </span>
              </button>
            );
          })}

          {moreItems.length > 0 && (
            <button
              type="button"
              onClick={() => setMoreOpen(true)}
              aria-expanded={moreOpen}
              className={`relative min-h-[44px] h-full flex flex-col items-center justify-center gap-0.5 px-1 transition-colors ${
                isMoreActive || moreOpen
                  ? 'text-[#EA1D2C] font-bold'
                  : 'text-stone-500 dark:text-stone-400 font-medium'
              }`}
            >
              <div className="relative">
                <MoreHorizontal className="w-5 h-5" />
                {moreBadgeTotal > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#EA1D2C] text-white text-[10px] font-bold flex items-center justify-center">
                    {moreBadgeTotal > 99 ? '99+' : moreBadgeTotal}
                  </span>
                )}
              </div>
              <span className="text-[10px] leading-tight">Mais</span>
            </button>
          )}
        </div>
      </nav>

      <BottomSheet
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        title={moreTitle}
        bodyClassName="p-3"
      >
        <div className="grid grid-cols-2 gap-2.5 pb-[env(safe-area-inset-bottom,0px)]">
          {moreItems.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeId;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  item.onSelect();
                  setMoreOpen(false);
                }}
                className={`min-h-[56px] p-3 rounded-2xl border text-left flex items-center gap-3 transition-colors ${
                  active
                    ? 'bg-red-50 dark:bg-red-950/40 border-[#EA1D2C] text-[#EA1D2C]'
                    : 'bg-stone-50 dark:bg-stone-800/70 border-stone-200 dark:border-stone-700 text-stone-800 dark:text-stone-200'
                }`}
              >
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    active
                      ? 'bg-[#EA1D2C] text-white'
                      : 'bg-white dark:bg-stone-900 text-stone-600 dark:text-stone-300'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold leading-snug truncate">{item.label}</p>
                  {Boolean(item.badge && item.badge > 0) && (
                    <span className="inline-block mt-0.5 text-[10px] font-bold text-[#EA1D2C]">
                      {item.badge} pendente{item.badge === 1 ? '' : 's'}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </BottomSheet>
    </>
  );
}
