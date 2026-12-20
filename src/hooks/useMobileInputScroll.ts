import { useEffect } from 'react';

/**
 * Ensures focused form fields on mobile devices remain visible above the
 * virtual keyboard without altering desktop behavior.
 */
export function useMobileInputScroll(): void {
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let timer: number | null = null;

    const scrollActiveField = (target: EventTarget | null) => {
      if (window.innerWidth > 767) return;
      if (!(target instanceof HTMLElement)) return;
      const tag = target.tagName;
      if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') return;
      if (
        target instanceof HTMLInputElement &&
        (target.type === 'checkbox' || target.type === 'radio' || target.type === 'file')
      ) {
        return;
      }

      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        try {
          target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        } catch {
          // ignore browser quirks
        }
      }, 260);
    };

    const onFocusIn = (e: FocusEvent) => scrollActiveField(e.target);
    const onViewportResize = () => {
      if (window.innerWidth <= 767 && document.activeElement) {
        scrollActiveField(document.activeElement);
      }
    };

    document.addEventListener('focusin', onFocusIn, { passive: true });
    window.visualViewport?.addEventListener('resize', onViewportResize);

    return () => {
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('focusin', onFocusIn);
      window.visualViewport?.removeEventListener('resize', onViewportResize);
    };
  }, []);
}
