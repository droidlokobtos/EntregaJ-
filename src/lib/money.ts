export function reaisToCents(reais: number | string | null | undefined): number {
  if (typeof reais === 'string') {
    const cleaned = reais.replace(/[^\d.,-]/g, '').replace(',', '.');
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? Math.round(parsed * 100) : 0;
  }
  const num = Number(reais);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function centsToReais(cents: number): number {
  if (!Number.isFinite(cents)) return 0;
  return Math.round(cents) / 100;
}

export function clampCents(cents: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  const intCents = Math.round(Number(cents) || 0);
  return Math.max(min, Math.min(max, intCents));
}

export function formatCentsBRL(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.round(cents) : 0;
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(safe / 100);
}

/**
 * Applies a percentage (e.g., 10 or 12.5) to an integer cent value
 * without floating-point drift on the monetary base.
 */
export function applyPercentCents(amountCents: number, percent: number): number {
  const base = Math.round(Number(amountCents) || 0);
  const bps = Math.round((Number(percent) || 0) * 100); // basis points: 10% = 1000
  if (base <= 0 || bps <= 0) return 0;
  return Math.round((base * bps) / 10000);
}

/**
 * Splits totalCents into two integer parts whose sum is guaranteed === totalCents.
 */
export function splitPercentCents(
  totalCents: number,
  firstSharePercent: number
): { firstCents: number; secondCents: number } {
  const safeTotal = Math.max(0, Math.round(totalCents));
  const clampedPct = Math.max(0, Math.min(100, Number(firstSharePercent) || 0));
  const firstCents = Math.min(safeTotal, applyPercentCents(safeTotal, clampedPct));
  const secondCents = safeTotal - firstCents;
  return { firstCents, secondCents };
}

export function normalizePhoneDigits(raw: string | undefined | null): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('55') && digits.length >= 12) {
    return digits.slice(2);
  }
  return digits;
}

export function normalizeCouponCode(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
}

export function generateCouponCode(prefix = 'PROMO'): string {
  const cleanPrefix = normalizeCouponCode(prefix).slice(0, 8) || 'PROMO';
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${cleanPrefix}${suffix}`;
}

export function exportRowsToCsv(
  filename: string,
  headers: string[],
  rows: (string | number | boolean | null | undefined)[][]
): void {
  const escapeCell = (val: string | number | boolean | null | undefined): string => {
    const str = val === null || val === undefined ? '' : String(val);
    if (str.includes(';') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvBody = [headers.map(escapeCell).join(';'), ...rows.map((r) => r.map(escapeCell).join(';'))].join('\n');
  const blob = new Blob(['\uFEFF' + csvBody], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
