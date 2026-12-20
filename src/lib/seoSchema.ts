import { Store } from '../types/domain';

export interface StoreSeoMetadata {
  title: string;
  description: string;
  image: string;
  canonicalUrl: string;
  faviconUrl: string;
  appleTouchIconUrl: string;
  jsonLd: Record<string, unknown>;
}

const DAY_SCHEMA_MAP: Record<string, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};

export function buildStoreSeoMetadata(store: Store, origin: string): StoreSeoMetadata {
  const displayName = store.theme?.displayName || store.name;
  const description =
    store.theme?.slogan ||
    store.description ||
    store.theme?.welcomeMessage ||
    `Peça online em ${displayName} pelo EntregaJá com Pix direto na loja, dinheiro ou cartão na entrega.`;

  const safeOrigin = origin.replace(/\/+$/, '');
  const canonicalUrl = `${safeOrigin}/r/${store.slug}`;
  const rawImage = store.theme?.bannerUrl || store.theme?.logoUrl || '/pwa-512x512.png';
  const image = rawImage.startsWith('http') ? rawImage : `${safeOrigin}${rawImage.startsWith('/') ? '' : '/'}${rawImage}`;

  const faviconUrl = store.theme?.faviconUrl || store.theme?.logoUrl || '/icon.svg';
  const appleTouchIconUrl = store.theme?.logoUrl || '/apple-touch-icon.png';

  const openingHoursSpecification = store.operatingHours
    ? Object.entries(store.operatingHours)
        .filter(([, slot]) => slot && !slot.closed && slot.open && slot.close)
        .map(([dayKey, slot]) => ({
          '@type': 'OpeningHoursSpecification',
          dayOfWeek: DAY_SCHEMA_MAP[dayKey] || dayKey,
          opens: slot.open,
          closes: slot.close,
        }))
    : undefined;

  const jsonLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Restaurant',
    name: displayName,
    description,
    url: canonicalUrl,
    image,
    servesCuisine: store.category || 'Delivery',
    priceRange: store.minOrderValue && store.minOrderValue >= 50 ? '$$' : '$',
    acceptsReservations: false,
    ...(store.whatsapp ? { telephone: `+55${store.whatsapp.replace(/\D/g, '')}` } : {}),
    ...(store.address
      ? {
          address: {
            '@type': 'PostalAddress',
            streetAddress: store.address,
            addressCountry: 'BR',
          },
        }
      : {}),
    ...(typeof store.rating === 'number' && store.rating > 0
      ? {
          aggregateRating: {
            '@type': 'AggregateRating',
            ratingValue: Number(store.rating.toFixed(1)),
            reviewCount: Math.max(1, Number(store.reviewCount || 1)),
          },
        }
      : {}),
    ...(openingHoursSpecification && openingHoursSpecification.length > 0
      ? { openingHoursSpecification }
      : {}),
  };

  return {
    title: `${displayName} · Peça online | EntregaJá`,
    description,
    image,
    canonicalUrl,
    faviconUrl,
    appleTouchIconUrl,
    jsonLd,
  };
}
