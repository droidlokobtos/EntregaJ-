import {
  StoreSectionKey,
  StoreTheme,
  StoreThemeFont,
  StoreThemePresetId,
} from '../types/domain';

export const DEFAULT_SECTION_ORDER: StoreSectionKey[] = [
  'banners',
  'highlights',
  'bestsellers',
  'promotions',
  'menu',
  'reviews',
];

export const DEFAULT_STORE_THEME: StoreTheme = {
  version: 2,
  presetId: 'minimalista',
  primaryColor: '#EA1D2C',
  secondaryColor: '#1C1917',
  accentColor: '#F59E0B',
  backgroundColor: '#FAFAF9',
  surfaceColor: '#FFFFFF',
  textColor: '#1C1917',
  buttonTextColor: '#FFFFFF',
  fontFamily: 'Plus Jakarta Sans',
  headingFont: 'Plus Jakarta Sans',
  bodyFont: 'DM Sans',
  baseFontSize: 'md',
  borderRadius: 'md',
  shadowStyle: 'soft',
  buttonStyle: 'rounded',
  cardStyle: 'bordered',
  density: 'normal',
  colorMode: 'light',
  menuLayout: 'grid',
  showProductPhotos: true,
  categoryNavStyle: 'sticky_tabs',
  sectionOrder: [...DEFAULT_SECTION_ORDER],
  darkMode: false,
  welcomeMessage: 'Peça agora com entrega rápida e acompanhamento em tempo real.',
  logoUrl: '',
  bannerUrl: '',
  badges: ['Aceita Pix', 'Entrega Rápida'],
};

export interface ThemePresetDefinition {
  id: Exclude<StoreThemePresetId, 'custom'>;
  name: string;
  description: string;
  theme: Partial<StoreTheme>;
}

export const STORE_THEME_PRESETS: ThemePresetDefinition[] = [
  {
    id: 'hamburgueria',
    name: 'Hamburgueria Artesanal',
    description: 'Brava, quente e apetitosa — vermelho fogo + âmbar cheddar',
    theme: {
      presetId: 'hamburgueria',
      primaryColor: '#D9261C',
      secondaryColor: '#1C1917',
      accentColor: '#F59E0B',
      backgroundColor: '#FAF7F2',
      surfaceColor: '#FFFFFF',
      textColor: '#1C1917',
      buttonTextColor: '#FFFFFF',
      headingFont: 'Space Grotesk',
      bodyFont: 'Plus Jakarta Sans',
      fontFamily: 'Plus Jakarta Sans',
      borderRadius: 'md',
      shadowStyle: 'soft',
      buttonStyle: 'rounded',
      cardStyle: 'elevated',
      menuLayout: 'large_cards',
      colorMode: 'light',
      darkMode: false,
      badges: ['Smash na Chapa', 'Aceita Pix', 'Entrega Expressa'],
    },
  },
  {
    id: 'acai',
    name: 'Açaí & Gelateria',
    description: 'Roxo vibrante com toques tropicais e visual refrescante',
    theme: {
      presetId: 'acai',
      primaryColor: '#6D28D9',
      secondaryColor: '#3B0764',
      accentColor: '#10B981',
      backgroundColor: '#FAF5FF',
      surfaceColor: '#FFFFFF',
      textColor: '#1E1B4B',
      buttonTextColor: '#FFFFFF',
      headingFont: 'Plus Jakarta Sans',
      bodyFont: 'DM Sans',
      fontFamily: 'DM Sans',
      borderRadius: 'lg',
      shadowStyle: 'soft',
      buttonStyle: 'pill',
      cardStyle: 'bordered',
      menuLayout: 'grid',
      colorMode: 'light',
      darkMode: false,
      badges: ['Açaí Puro', 'Monte do Seu Jeito', 'Aceita Pix'],
    },
  },
  {
    id: 'pizzaria',
    name: 'Pizzaria Tradicional',
    description: 'Terracota italiana, verde manjericão e tipografia editorial',
    theme: {
      presetId: 'pizzaria',
      primaryColor: '#B91C1C',
      secondaryColor: '#166534',
      accentColor: '#CA8A04',
      backgroundColor: '#FFFDF8',
      surfaceColor: '#FFFFFF',
      textColor: '#292524',
      buttonTextColor: '#FFFFFF',
      headingFont: 'Fraunces',
      bodyFont: 'DM Sans',
      fontFamily: 'DM Sans',
      borderRadius: 'sm',
      shadowStyle: 'soft',
      buttonStyle: 'rounded',
      cardStyle: 'bordered',
      menuLayout: 'list',
      colorMode: 'light',
      darkMode: false,
      badges: ['Forno a Lenha', 'Fermentação Natural', 'Aceita Pix'],
    },
  },
  {
    id: 'minimalista',
    name: 'Minimalista Editorial',
    description: 'Limpo, leve e com foco total nas fotos do cardápio',
    theme: {
      presetId: 'minimalista',
      primaryColor: '#18181B',
      secondaryColor: '#52525B',
      accentColor: '#EA1D2C',
      backgroundColor: '#FFFFFF',
      surfaceColor: '#FAFAFA',
      textColor: '#18181B',
      buttonTextColor: '#FFFFFF',
      headingFont: 'Inter',
      bodyFont: 'Inter',
      fontFamily: 'Manrope',
      borderRadius: 'sm',
      shadowStyle: 'none',
      buttonStyle: 'sharp',
      cardStyle: 'minimal',
      menuLayout: 'grid',
      colorMode: 'light',
      darkMode: false,
      badges: ['Cardápio Digital', 'Aceita Pix'],
    },
  },
  {
    id: 'premium_escuro',
    name: 'Premium Escuro',
    description: 'Sofisticado noturno com ouro fosco para alta gastronomia e sushi',
    theme: {
      presetId: 'premium_escuro',
      primaryColor: '#D97706',
      secondaryColor: '#F59E0B',
      accentColor: '#FBBF24',
      backgroundColor: '#0C0A09',
      surfaceColor: '#1C1917',
      textColor: '#F5F5F4',
      buttonTextColor: '#0C0A09',
      headingFont: 'Playfair Display',
      bodyFont: 'Manrope',
      fontFamily: 'Manrope',
      borderRadius: 'md',
      shadowStyle: 'strong',
      buttonStyle: 'rounded',
      cardStyle: 'bordered',
      menuLayout: 'large_cards',
      colorMode: 'dark',
      darkMode: true,
      badges: ['Seleção do Chef', 'Aceita Pix', 'Embalagem Térmica'],
    },
  },
];

export const GOOGLE_FONT_OPTIONS: StoreThemeFont[] = [
  'Plus Jakarta Sans',
  'DM Sans',
  'Manrope',
  'Inter',
  'Space Grotesk',
  'Playfair Display',
  'Fraunces',
];

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

export function isValidHexColor(color: unknown): color is string {
  return typeof color === 'string' && HEX_COLOR_RE.test(color.trim());
}

/**
 * Computes WCAG 2.1 contrast ratio between two hex colors (1.0 to 21.0).
 */
export function calculateContrastRatio(hex1: string, hex2: string): number {
  if (!isValidHexColor(hex1) || !isValidHexColor(hex2)) return 1;
  const luminance = (hex: string) => {
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  };
  const l1 = luminance(hex1);
  const l2 = luminance(hex2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
}

export interface ContrastAuditItem {
  label: string;
  ratio: number;
  passesAA: boolean;
  passesLargeAA: boolean;
}

export function auditThemeContrast(theme: StoreTheme): ContrastAuditItem[] {
  const bg = theme.backgroundColor || DEFAULT_STORE_THEME.backgroundColor!;
  const surface = theme.surfaceColor || DEFAULT_STORE_THEME.surfaceColor!;
  const text = theme.textColor || DEFAULT_STORE_THEME.textColor!;
  const primary = theme.primaryColor || DEFAULT_STORE_THEME.primaryColor;
  const btnText = theme.buttonTextColor || '#FFFFFF';

  const make = (label: string, c1: string, c2: string): ContrastAuditItem => {
    const ratio = calculateContrastRatio(c1, c2);
    return {
      label,
      ratio,
      passesAA: ratio >= 4.5,
      passesLargeAA: ratio >= 3.0,
    };
  };

  return [
    make('Texto sobre Fundo', text, bg),
    make('Texto sobre Cards', text, surface),
    make('Texto do Botão sobre Cor Primária', btnText, primary),
  ];
}

/**
 * Sanitizes custom CSS for Pro+ stores:
 * - Blocks scripts, @import, external url(), expression(), behavior:, -moz-binding
 * - Blocks tampering with checkout/security/payment elements
 * - Scopes length safely
 */
export function sanitizeStoreCustomCss(rawCss?: string): {
  safeCss: string;
  blockedPatterns: string[];
} {
  if (!rawCss || typeof rawCss !== 'string') {
    return { safeCss: '', blockedPatterns: [] };
  }

  const blockedPatterns: string[] = [];
  let css = rawCss.slice(0, 6000);

  const dangerousChecks: { label: string; regex: RegExp }[] = [
    { label: 'tags HTML/script', regex: /<\/?[a-z][^>]*>/gi },
    { label: '@import externo', regex: /@import\b[^;]*;?/gi },
    { label: 'url() externo', regex: /url\s*\([^)]*\)/gi },
    { label: 'expression() / javascript:', regex: /(expression\s*\(|javascript:|vbscript:)/gi },
    { label: 'behavior / binding', regex: /(behavior\s*:|-moz-binding\s*:)/gi },
    {
      label: 'seletores de checkout/pagamento/segurança',
      regex: /([.#\[]?(checkout|payment|pix|security|auth|lgpd|modal-confirm|audit)[a-z0-9_-]*[^{]*\{[^}]*\})/gi,
    },
  ];

  for (const check of dangerousChecks) {
    if (check.regex.test(css)) {
      blockedPatterns.push(check.label);
      css = css.replace(check.regex, '/* bloqueado por segurança */');
    }
  }

  return { safeCss: css.trim(), blockedPatterns };
}

/**
 * Validates and resolves any persisted storeTheme object with safe fallback to defaults.
 * If the stored theme is corrupted/invalid, falls back cleanly without breaking the storefront.
 */
export function resolveSafeStoreTheme(rawTheme: unknown): {
  theme: StoreTheme;
  usedFallback: boolean;
} {
  if (!rawTheme || typeof rawTheme !== 'object' || Array.isArray(rawTheme)) {
    return { theme: { ...DEFAULT_STORE_THEME }, usedFallback: true };
  }

  const input = rawTheme as Partial<StoreTheme>;
  let invalidCritical = false;

  const pickColor = (val: unknown, fallback: string) => {
    if (val === undefined || val === '') return fallback;
    if (isValidHexColor(val)) return val.trim();
    invalidCritical = true;
    return fallback;
  };

  const validLayouts = ['grid', 'list', 'large_cards'] as const;
  const validBtnStyles = ['rounded', 'pill', 'sharp'] as const;
  const validCardStyles = ['elevated', 'bordered', 'minimal'] as const;
  const validRadii = ['none', 'sm', 'md', 'lg', 'full'] as const;
  const validShadows = ['none', 'soft', 'strong'] as const;
  const validDensity = ['compact', 'normal', 'comfortable'] as const;
  const validColorModes = ['light', 'dark', 'auto'] as const;
  const validSizes = ['sm', 'md', 'lg'] as const;

  const headingFont = GOOGLE_FONT_OPTIONS.includes(input.headingFont as StoreThemeFont)
    ? (input.headingFont as StoreThemeFont)
    : GOOGLE_FONT_OPTIONS.includes(input.fontFamily as StoreThemeFont)
      ? (input.fontFamily as StoreThemeFont)
      : DEFAULT_STORE_THEME.headingFont!;

  const bodyFont = GOOGLE_FONT_OPTIONS.includes(input.bodyFont as StoreThemeFont)
    ? (input.bodyFont as StoreThemeFont)
    : GOOGLE_FONT_OPTIONS.includes(input.fontFamily as StoreThemeFont)
      ? (input.fontFamily as StoreThemeFont)
      : DEFAULT_STORE_THEME.bodyFont!;

  const sectionOrder = Array.isArray(input.sectionOrder)
    ? input.sectionOrder.filter((s): s is StoreSectionKey =>
        DEFAULT_SECTION_ORDER.includes(s as StoreSectionKey)
      )
    : [...DEFAULT_SECTION_ORDER];

  const finalSectionOrder =
    sectionOrder.length > 0 ? sectionOrder : [...DEFAULT_SECTION_ORDER];

  const colorMode = validColorModes.includes(input.colorMode as typeof validColorModes[number])
    ? input.colorMode!
    : input.darkMode
      ? 'dark'
      : 'light';

  const isDark = colorMode === 'dark';

  const safeTheme: StoreTheme = {
    version: typeof input.version === 'number' && input.version > 0 ? input.version : 2,
    presetId: input.presetId || 'custom',
    primaryColor: pickColor(input.primaryColor, DEFAULT_STORE_THEME.primaryColor),
    secondaryColor: pickColor(input.secondaryColor, DEFAULT_STORE_THEME.secondaryColor),
    accentColor: pickColor(input.accentColor, DEFAULT_STORE_THEME.accentColor!),
    backgroundColor: pickColor(
      input.backgroundColor,
      isDark ? '#0C0A09' : DEFAULT_STORE_THEME.backgroundColor!
    ),
    surfaceColor: pickColor(
      input.surfaceColor,
      isDark ? '#1C1917' : DEFAULT_STORE_THEME.surfaceColor!
    ),
    textColor: pickColor(
      input.textColor,
      isDark ? '#F5F5F4' : DEFAULT_STORE_THEME.textColor!
    ),
    buttonTextColor: pickColor(input.buttonTextColor, '#FFFFFF'),
    fontFamily: headingFont,
    headingFont,
    bodyFont,
    baseFontSize: validSizes.includes(input.baseFontSize as typeof validSizes[number])
      ? input.baseFontSize!
      : 'md',
    borderRadius: validRadii.includes(input.borderRadius as typeof validRadii[number])
      ? input.borderRadius!
      : 'md',
    shadowStyle: validShadows.includes(input.shadowStyle as typeof validShadows[number])
      ? input.shadowStyle!
      : 'soft',
    buttonStyle: validBtnStyles.includes(input.buttonStyle as typeof validBtnStyles[number])
      ? input.buttonStyle!
      : 'rounded',
    cardStyle: validCardStyles.includes(input.cardStyle as typeof validCardStyles[number])
      ? input.cardStyle!
      : 'bordered',
    density: validDensity.includes(input.density as typeof validDensity[number])
      ? input.density!
      : 'normal',
    colorMode,
    menuLayout: validLayouts.includes(input.menuLayout as typeof validLayouts[number])
      ? input.menuLayout!
      : 'grid',
    showProductPhotos: input.showProductPhotos !== false,
    categoryNavStyle: input.categoryNavStyle === 'sections' ? 'sections' : 'sticky_tabs',
    sectionOrder: finalSectionOrder,
    darkMode: isDark,
    displayName: typeof input.displayName === 'string' ? input.displayName.slice(0, 100) : '',
    slogan: typeof input.slogan === 'string' ? input.slogan.slice(0, 140) : '',
    welcomeMessage:
      typeof input.welcomeMessage === 'string'
        ? input.welcomeMessage.slice(0, 300)
        : DEFAULT_STORE_THEME.welcomeMessage,
    aboutText: typeof input.aboutText === 'string' ? input.aboutText.slice(0, 600) : '',
    logoUrl: typeof input.logoUrl === 'string' ? input.logoUrl : '',
    faviconUrl: typeof input.faviconUrl === 'string' ? input.faviconUrl : '',
    bannerUrl: typeof input.bannerUrl === 'string' ? input.bannerUrl : '',
    bannerCarousel: Array.isArray(input.bannerCarousel)
      ? input.bannerCarousel.filter((u): u is string => typeof u === 'string' && u.length > 0).slice(0, 5)
      : [],
    bannerCarouselUrls: Array.isArray(input.bannerCarouselUrls)
      ? input.bannerCarouselUrls.filter((u): u is string => typeof u === 'string' && u.length > 0).slice(0, 5)
      : Array.isArray(input.bannerCarousel)
        ? input.bannerCarousel.filter((u): u is string => typeof u === 'string' && u.length > 0).slice(0, 5)
        : [],
    instagramUrl: typeof input.instagramUrl === 'string' ? input.instagramUrl.slice(0, 200) : '',
    facebookUrl: typeof input.facebookUrl === 'string' ? input.facebookUrl.slice(0, 200) : '',
    websiteUrl: typeof input.websiteUrl === 'string' ? input.websiteUrl.slice(0, 200) : '',
    socialLinks: input.socialLinks
      ? {
          instagram: typeof input.socialLinks.instagram === 'string' ? input.socialLinks.instagram.slice(0, 200) : '',
          facebook: typeof input.socialLinks.facebook === 'string' ? input.socialLinks.facebook.slice(0, 200) : '',
          website: typeof input.socialLinks.website === 'string' ? input.socialLinks.website.slice(0, 200) : '',
        }
      : undefined,
    badges: Array.isArray(input.badges)
      ? input.badges.filter((b): b is string => typeof b === 'string' && b.trim().length > 0).slice(0, 6)
      : ['Aceita Pix'],
    customCss: sanitizeStoreCustomCss(input.customCss).safeCss,
    updatedAt: typeof input.updatedAt === 'number' ? input.updatedAt : Date.now(),
  };

  return { theme: safeTheme, usedFallback: invalidCritical };
}

export function buildThemeCssVariables(theme: StoreTheme): Record<string, string> {
  const radiusMap: Record<NonNullable<StoreTheme['borderRadius']>, string> = {
    none: '0px',
    sm: '8px',
    md: '16px',
    lg: '24px',
    full: '9999px',
  };
  const btnRadiusMap: Record<StoreTheme['buttonStyle'], string> = {
    sharp: '6px',
    rounded: '12px',
    pill: '9999px',
  };
  const shadowMap: Record<NonNullable<StoreTheme['shadowStyle']>, string> = {
    none: 'none',
    soft: '0 4px 16px -4px rgba(0, 0, 0, 0.08)',
    strong: '0 14px 30px -8px rgba(0, 0, 0, 0.22)',
  };
  const fontSizeMap: Record<NonNullable<StoreTheme['baseFontSize']>, string> = {
    sm: '14px',
    md: '15px',
    lg: '17px',
  };

  return {
    '--store-primary': theme.primaryColor,
    '--store-secondary': theme.secondaryColor,
    '--store-accent': theme.accentColor || '#F59E0B',
    '--store-bg': theme.backgroundColor || '#FAFAF9',
    '--store-surface': theme.surfaceColor || '#FFFFFF',
    '--store-text': theme.textColor || '#1C1917',
    '--store-btn-text': theme.buttonTextColor || '#FFFFFF',
    '--store-heading-font': `"${theme.headingFont || theme.fontFamily}", sans-serif`,
    '--store-body-font': `"${theme.bodyFont || theme.fontFamily}", sans-serif`,
    '--store-radius': radiusMap[theme.borderRadius || 'md'],
    '--store-btn-radius': btnRadiusMap[theme.buttonStyle || 'rounded'],
    '--store-shadow': shadowMap[theme.shadowStyle || 'soft'],
    '--store-base-size': fontSizeMap[theme.baseFontSize || 'md'],
  };
}

/**
 * Extracts a suggested palette (primary + accent) from a logo URL/DataURL in the browser using Canvas.
 */
export async function extractPaletteFromLogo(
  logoUrl: string
): Promise<{ primaryColor: string; secondaryColor: string; accentColor: string } | null> {
  if (typeof document === 'undefined' || !logoUrl) return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 24;
        canvas.height = 24;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, 24, 24);
        const data = ctx.getImageData(0, 0, 24, 24).data;
        let bestSat = -1;
        let bestRgb: [number, number, number] = [234, 29, 44];
        let darkRgb: [number, number, number] = [28, 25, 23];
        let minLum = 999;

        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          if (a < 180) continue;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const sat = max === 0 ? 0 : (max - min) / max;
          if (sat > bestSat && lum > 35 && lum < 225) {
            bestSat = sat;
            bestRgb = [r, g, b];
          }
          if (lum < minLum && lum > 15) {
            minLum = lum;
            darkRgb = [r, g, b];
          }
        }
        const toHex = ([r, g, b]: [number, number, number]) =>
          `#${[r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('').toUpperCase()}`;

        resolve({
          primaryColor: toHex(bestRgb),
          secondaryColor: toHex(darkRgb),
          accentColor: '#F59E0B',
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = logoUrl;
  });
}

/**
 * Dynamically loads Google Fonts stylesheet for preview/storefront if not yet loaded.
 */
export function ensureGoogleFontLoaded(font: StoreThemeFont): void {
  if (typeof document === 'undefined') return;
  const id = `gfont-${font.toLowerCase().replace(/\s+/g, '-')}`;
  if (document.getElementById(id)) return;
  const link = document.createElement('link');
  link.id = id;
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(font)}:wght@400;600;700;800&display=swap`;
  document.head.appendChild(link);
}

const THEME_CACHE_PREFIX = 'entregaja_theme_v2_';

export function cacheStoreTheme(storeId: string, theme: StoreTheme): void {
  try {
    localStorage.setItem(`${THEME_CACHE_PREFIX}${storeId}`, JSON.stringify(theme));
  } catch {
    // ignore quota errors
  }
}

export function loadCachedStoreTheme(storeId: string): StoreTheme | null {
  try {
    const raw = localStorage.getItem(`${THEME_CACHE_PREFIX}${storeId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return resolveSafeStoreTheme(parsed).theme;
  } catch {
    return null;
  }
}
