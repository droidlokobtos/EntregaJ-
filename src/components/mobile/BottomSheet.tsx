import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  maxWidthClass?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
  /** Optional class override for content container */
  bodyClassName?: string;
}

/**
 * Responsive dialog that acts as a native swipe-to-dismiss Bottom Sheet on
 * mobile (< 768px) and a standard centered modal on desktop (>= 768px).
 */
export function BottomSheet({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'md:max-w-lg',
  footer,
  children,
  bodyClassName = 'p-4 md:p-6',
}: BottomSheetProps) {
  const [dragY, setDragY] = useState(0);
  const startYRef = useRef<number | null>(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    startYRef.current = e.touches[0].clientY;
    draggingRef.current = true;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!draggingRef.current || startYRef.current === null) return;
    const delta = e.touches[0].clientY - startYRef.current;
    if (delta > 0) {
      setDragY(delta);
    }
  };

  const handleTouchEnd = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    startYRef.current = null;
    if (dragY > 90) {
      setDragY(0);
      onClose();
    } else {
      setDragY(0);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title || 'Diálogo'}
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end md:items-center justify-center md:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={dragY > 0 ? { transform: `translateY(${dragY}px)` } : undefined}
        className={`w-full ${maxWidthClass} bg-white dark:bg-stone-900 rounded-t-3xl md:rounded-3xl border-t md:border border-stone-200 dark:border-stone-800 shadow-2xl max-h-[92dvh] md:max-h-[90vh] flex flex-col overflow-hidden transition-transform duration-150`}
      >
        {/* Mobile Swipe Drag Handle */}
        <div
          className="md:hidden pt-2.5 pb-1 flex justify-center touch-none cursor-grab"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          aria-hidden="true"
        >
          <div className="w-11 h-1.5 rounded-full bg-stone-300 dark:bg-stone-700" />
        </div>

        {/* Header */}
        {(title || subtitle) && (
          <div
            className="px-4 md:px-6 pt-2 pb-3 md:py-4 border-b border-stone-100 dark:border-stone-800 flex items-center justify-between gap-3 shrink-0"
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
          >
            <div className="min-w-0">
              {title && (
                <h2 className="font-display text-base md:text-lg font-extrabold text-stone-900 dark:text-white truncate">
                  {title}
                </h2>
              )}
              {subtitle && (
                <p className="text-xs text-stone-500 dark:text-stone-400 truncate mt-0.5">
                  {subtitle}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-300 hover:bg-stone-200 dark:hover:bg-stone-700 inline-flex items-center justify-center shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        )}

        {/* Scrollable Content */}
        <div className={`flex-1 overflow-y-auto overscroll-contain ${bodyClassName}`}>
          {children}
        </div>

        {/* Sticky Footer with iPhone Safe Area */}
        {footer && (
          <div className="px-4 md:px-6 py-3 md:py-4 border-t border-stone-100 dark:border-stone-800 bg-white dark:bg-stone-900 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] md:pb-4 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
