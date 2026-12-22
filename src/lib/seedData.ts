import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { centsToReais, reaisToCents } from './money';
import { createOrder, generateIdempotencyKey, transitionOrderStatus } from './orderService';
import {
  DAY_MS,
  DEFAULT_MENSALIDADE_CENTAVOS,
  DEFAULT_PLATFORM_GLOBAL_CONFIG,
  DEFAULT_TRIAL_DAYS,
} from './subscriptionEngine';
import { evaluateOrderPricing } from './pricingEngine';
import { DEFAULT_STORE_THEME, STORE_THEME_PRESETS } from './themeEngine';
import {
  DEFAULT_ROLE_PERMISSIONS,
  DeliveryType,
  OrderStatus,
  PaymentMethod,
  Product,
  Store,
} from '../types/domain';
import { DEFAULT_WHATSAPP_TEMPLATE } from './whatsapp';
import { DEFAULT_PLATFORM_CITIES } from './cities';

export interface SeedResult {
  storesCreated: number;
  staffCreated: number;
  couriersCreated: number;
  categoriesCreated: number;
  productsCreated: number;
  ordersCreated: number;
  citiesCreated?: number;
  fase5Seeded?: boolean;
  fase6Seeded?: boolean;
}

const DEFAULT_HOURS: Store['operatingHours'] = {
  mon: { open: '11:00', close: '23:30', closed: false },
  tue: { open: '11:00', close: '23:30', closed: false },
  wed: { open: '11:00', close: '23:30', closed: false },
  thu: { open: '11:00', close: '23:30', closed: false },
  fri: { open: '11:00', close: '23:59', closed: false },
  sat: { open: '11:00', close: '23:59', closed: false },
  sun: { open: '12:00', close: '23:00', closed: false },
};

const DEMO_CATEGORIES = [
  { id: 'cat-burgers', storeId: 'store-brava-burger', name: 'Smash Burgers', sortOrder: 1, active: true },
  { id: 'cat-bebidas-brava', storeId: 'store-brava-burger', name: 'Acompanhamentos & Shakes', sortOrder: 2, active: true },
  { id: 'cat-pizzas', storeId: 'store-forno-massa', name: 'Pizzas Napoletanas', sortOrder: 1, active: true },
  { id: 'cat-entradas-forno', storeId: 'store-forno-massa', name: 'Entradas & Bebidas', sortOrder: 2, active: true },
  { id: 'cat-pokes', storeId: 'store-koi-sushi', name: 'Pokes & Combinados', sortOrder: 1, active: true },
  { id: 'cat-temakis-koi', storeId: 'store-koi-sushi', name: 'Temakis & Hot Rolls', sortOrder: 2, active: true },
];

const DEMO_PRODUCTS: Product[] = [
  // === BRAVA BURGER (9 products) ===
  {
    id: 'prod-duplo-bacon',
    storeId: 'store-brava-burger',
    categoryId: 'cat-burgers',
    name: 'Brava Duplo Cheddar',
    description: 'Dois smashs de 90g, cheddar inglês, cebola caramelizada e maionese defumada no brioche.',
    price: 38.9,
    promoPrice: 34.9,
    prepTimeMinutes: 18,
    imageUrl: '/src/assets/images/store_brava_burger_1797607246965.jpg',
    available: true,
    stockEnabled: false,
    stockCount: 0,
    variations: [
      { id: 'var-single', name: 'Simples (1 carne 90g)', price: 29.9 },
      { id: 'var-double', name: 'Duplo (2 carnes 180g)', price: 34.9 },
      { id: 'var-triple', name: 'Triplo (3 carnes 270g)', price: 42.9 },
    ],
    addonGroups: [
      {
        id: 'grp-ponto-brava',
        name: 'Ponto da carne',
        required: true,
        min: 1,
        max: 1,
        options: [
          { id: 'opt-mal', name: 'Ao ponto para mal', price: 0 },
          { id: 'opt-ponto', name: 'Ao ponto da casa', price: 0 },
          { id: 'opt-bem', name: 'Bem passado', price: 0 },
        ],
      },
      {
        id: 'grp-extras-brava',
        name: 'Adicionais na chapa',
        required: false,
        min: 0,
        max: 3,
        options: [
          { id: 'opt-bacon', name: 'Bacon crocante', price: 6.5 },
          { id: 'opt-cheddar', name: 'Extra Cheddar Inglês', price: 5.0 },
          { id: 'opt-ovo', name: 'Ovo caipira na chapa', price: 4.0 },
        ],
      },
    ],
  },
  {
    id: 'prod-brava-trufado',
    storeId: 'store-brava-burger',
    categoryId: 'cat-burgers',
    name: 'Smash Trufado & Brie',
    description: 'Blend bovino 160g, queijo brie derretido, rúcula selvagem e aioli de trufas negras.',
    price: 44.9,
    prepTimeMinutes: 20,
    imageUrl: '/src/assets/images/store_brava_burger_1797607246965.jpg',
    available: true,
    stockEnabled: true,
    stockCount: 25,
    variations: [],
    addonGroups: [
      {
        id: 'grp-extras-trufado',
        name: 'Extras',
        required: false,
        min: 0,
        max: 2,
        options: [
          { id: 'opt-bacon-t', name: 'Bacon artesanal', price: 6.5 },
          { id: 'opt-geleia', name: 'Geleia de pimenta', price: 4.5 },
        ],
      },
    ],
  },
  {
    id: 'prod-brava-classic',
    storeId: 'store-brava-burger',
    categoryId: 'cat-burgers',
    name: 'Classic Salad Smash',
    description: 'Smash 100g, queijo prato, alface americana, tomate caqui, picles da casa e molho especial.',
    price: 28.9,
    prepTimeMinutes: 15,
    imageUrl: '/src/assets/images/store_brava_burger_1797607246965.jpg',
    available: true,
    variations: [],
    addonGroups: [],
  },
  {
    id: 'prod-brava-crispy-chicken',
    storeId: 'store-brava-burger',
    categoryId: 'cat-burgers',
    name: 'Crispy Chicken Honey',
    description: 'Sobrecoxa empanada na panko, coleslaw fresca e mel picante no pão brioche.',
    price: 33.9,
    prepTimeMinutes: 18,
    imageUrl: '/src/assets/images/store_brava_burger_1797607246965.jpg',
    available: true,
    variations: [],
    addonGroups: [],
  },
  {
    id: 'prod-brava-veggie',
    storeId: 'store-brava-burger',
    categoryId: 'cat-burgers',
    name: 'Cogumelo & Grão Veggie',
    description: 'Hambúrguer artesanal de cogumelos portobello, queijo muçarela e maionese verde.',
    price: 32.0,
    prepTimeMinutes: 18,
    imageUrl: '/src/assets/images/store_brava_burger_1797607246965.jpg',
    available: true,
    variations: [],
    addonGroups: [],
  },
  {
    id: 'prod-brava-fritas',
    storeId: 'store-brava-burger',
    categoryId: 'cat-bebidas-brava',
    name: 'Fritas Rústicas com Alecrim',
    description: 'Batatas cortadas à mão, fritas duas vezes com sal de alecrim e páprica defumada.',
    price: 19.9,
    prepTimeMinutes: 12,
    imageUrl: '/src/assets/images/store_brava_burger_1797607246965.jpg',
    available: true,
    variations: [
      { id: 'var-p', name: 'Individual (180g)', price: 16.9 },
      { id: 'var-g', name: 'Para compartilhar (350g)', price: 26.9 },
    ],
    addonGroups: [
      {
        id: 'grp-molho-fritas',
        name: 'Molhos extras',
        required: false,
        min: 0,
        max: 2,
        options: [
          { id: 'opt-cheddar-fr', name: 'Cheddar cremoso + bacon', price: 9.0 },
          { id: 'opt-maio-verde', name: 'Maionese verde da casa', price: 3.5 },
        ],
      },
    ],
  },
  {
    id: 'prod-brava-onions',
    storeId: 'store-brava-burger',
    categoryId: 'cat-bebidas-brava',
    name: 'Onion Rings Crocantes',
    description: 'Anéis de cebola empanados na cerveja preta com molho barbecue artesanal.',
    price: 22.9,
    prepTimeMinutes: 12,
    available: true,
    variations: [],
    addonGroups: [],
  },
  {
    id: 'prod-brava-shake-nutella',
    storeId: 'store-brava-burger',
    categoryId: 'cat-bebidas-brava',
    name: 'Milkshake Chocolate Belga',
    description: 'Sorvete artesanal de creme batido com chocolate 70% e calda de avelã (400ml).',
    price: 24.9,
    promoPrice: 21.9,
    prepTimeMinutes: 8,
    available: true,
    variations: [],
    addonGroups: [],
  },
  {
    id: 'prod-brava-refri',
    storeId: 'store-brava-burger',
    categoryId: 'cat-bebidas-brava',
    name: 'Refrigerante Lata 350ml',
    description: 'Gelado na temperatura ideal.',
    price: 7.5,
    prepTimeMinutes: 2,
    available: true,
    variations: [
      { id: 'var-coca', name: 'Coca-Cola Original', price: 7.5 },
      { id: 'var-coca-zero', name: 'Coca-Cola Zero', price: 7.5 },
      { id: 'var-guarana', name: 'Guaraná Antarctica', price: 7.5 },
    ],
    addonGroups: [],
  },

  // === FORNO & MASSA (9 products) ===
  {
    id: 'prod-margherita-doc',
    storeId: 'store-forno-massa',
    categoryId: 'cat-pizzas',
    name: 'Margherita D.O.C.',
    description: 'Molho de tomate San Marzano, mozzarella di bufala, manjericão fresco e azeite extravirgem.',
    price: 62.0,
    promoPrice: 54.0,
    prepTimeMinutes: 25,
    imageUrl: '/src/assets/images/store_forno_massa_1797607248222.jpg',
    available: true,
    variations: [
      { id: 'var-individual', name: 'Individual (4 fatias)', price: 44.0 },
      { id: 'var-grande', name: 'Grande Napoletana (8 fatias)', price: 54.0 },
    ],
    addonGroups: [
      {
        id: 'grp-borda-marg',
        name: 'Borda artesanal',
        required: true,
        min: 1,
        max: 1,
        options: [
          { id: 'opt-trad', name: 'Tradicional aerada', price: 0 },
          { id: 'opt-requeijao', name: 'Recheada com Catupiry', price: 12.0 },
        ],
      },
    ],
  },
  {
    id: 'prod-diavola',
    storeId: 'store-forno-massa',
    categoryId: 'cat-pizzas',
    name: 'Diavola Calabresa & Mel Picante',
    description: 'Salame picante italiano, fior di latte, azeitonas pretas e toque de mel picante.',
    price: 68.0,
    prepTimeMinutes: 25,
    imageUrl: '/src/assets/images/store_forno_massa_1797607248222.jpg',
    available: true,
    variations: [],
    addonGroups: [],
  },
  {
    id: 'prod-quattro-formaggi',
    storeId: 'store-forno-massa',
    categoryId: 'cat-pizzas',
    name: 'Quattro Formaggi',
    description: 'Fior di latte, gorgonzola dolce, fontina e grana padano ralado na hora.',
    price: 66.0,
    prepTimeMinutes: 25,
    imageUrl: '/src/assets/images/store_forno_massa_1797607248222.jpg',
    available: true,
    variations: [],
    addonGroups: [],
  },
  {
    id: 'prod-portuguesa-forno',
    storeId: 'store-forno-massa',
    categoryId: 'cat-pizzas',
    name: 'Portuguesa da Casa',
    description: 'Presunto cozido artesanal, ovos, cebola roxa, ervilhas frescas e muçarela.',
    price: 64.0,
    prepTimeMinutes: 25,
    imageUrl: '/src/assets/images/store_forno_massa_1797607248222.jpg',
    available: true,
    variations: [],
    addonGroups: [],
  },
  {
    id: 'prod-parma-rucula',
    storeId: 'store-forno-massa',
    categoryId: 'cat-pizzas',
    name: 'Parma & Rúcula',
    description: 'Presunto di Parma curado 18 meses, rúcula fresca, tomate cereja e lascas de parmesão.',
    price: 74.0,
    prepTimeMinutes: 25,
    imageUrl: '/src/assets/images/store_forno_massa_1797607248222.jpg',
    available: true,
    variations: [],
    addonGroups: [],
  },
  {
    id: 'prod-burrata-focaccia',
    storeId: 'store-forno-massa',
    categoryId: 'cat-entradas-forno',
    name: 'Focaccia com Burrata & Pesto',
    description: 'Massa de fermentação longa assada com flor de sal, burrata inteira e pesto genovês.',
    price: 48.0,
    prepTimeMinutes: 15,
    imageUrl: '/src/assets/images/store_forno_massa_1797607248222.jpg',
    available: true,
    variations: [],
    addonGroups: [],
  },
  {
    id: 'prod-corniccione',
    storeId: 'store-forno-massa',
    categoryId: 'cat-entradas-forno',
    name: 'Corniccione de Alho & Alecrim',
    description: 'Massa crocante assada no forno a lenha para compartilhar.',
    price: 26.0,
    prepTimeMinutes: 12,
    available: true,
    variations: [],
    addonGroups: [],
  },
  {
    id: 'prod-tiramisu',
    storeId: 'store-forno-massa',
    categoryId: 'cat-entradas-forno',
    name: 'Tiramisù Clássico',
    description: 'Creme de mascarpone italiano, biscoito savoiardi embebido em espresso e cacau.',
    price: 29.0,
    promoPrice: 24.9,
    prepTimeMinutes: 5,
    available: true,
    variations: [],
    addonGroups: [],
  },
  {
    id: 'prod-soda-italiana',
    storeId: 'store-forno-massa',
    categoryId: 'cat-entradas-forno',
    name: 'Soda Italiana Artesanal',
    description: 'Água com gás, xarope natural de frutas e gelo.',
    price: 16.0,
    prepTimeMinutes: 5,
    available: true,
    variations: [
      { id: 'var-limao', name: 'Limão Siciliano', price: 16.0 },
      { id: 'var-maca', name: 'Maçã Verde', price: 16.0 },
      { id: 'var-tangerina', name: 'Tangerina & Gengibre', price: 17.5 },
    ],
    addonGroups: [],
  },

  // === KOI SUSHI & POKE (9 products) ===
  {
    id: 'prod-poke-salmao',
    storeId: 'store-koi-sushi',
    categoryId: 'cat-pokes',
    name: 'Poke Salmão Trufado',
    description: 'Salmão fresco em cubos, arroz gohan, avocado, edamame, sunomono e crispy de alho-poró.',
    price: 52.9,
    promoPrice: 47.9,
    prepTimeMinutes: 18,
    imageUrl: '/src/assets/images/store_koi_sushi_1797607248349.jpg',
    available: true,
    variations: [
      { id: 'var-poke-m', name: 'Bowl Médio (380g)', price: 47.9 },
      { id: 'var-poke-g', name: 'Bowl Grande (520g)', price: 59.9 },
    ],
    addonGroups: [
      {
        id: 'grp-base-poke',
        name: 'Base do poke',
        required: true,
        min: 1,
        max: 1,
        options: [
          { id: 'opt-gohan', name: 'Arroz Gohan temperado', price: 0 },
          { id: 'opt-mix', name: 'Mix de folhas verdes', price: 0 },
          { id: 'opt-meio', name: 'Meio Gohan + Meio Folhas', price: 0 },
        ],
      },
      {
        id: 'grp-toppings-koi',
        name: 'Adicionais',
        required: false,
        min: 0,
        max: 3,
        options: [
          { id: 'opt-cream', name: 'Cream cheese extra', price: 5.0 },
          { id: 'opt-salmao-extra', name: 'Porção extra de salmão (60g)', price: 14.0 },
          { id: 'opt-shimeji', name: 'Shimeji na manteiga', price: 8.0 },
        ],
      },
    ],
  },
  {
    id: 'prod-combinado-24',
    storeId: 'store-koi-sushi',
    categoryId: 'cat-pokes',
    name: 'Combinado Koi 24 Peças',
    description: 'Sashimi de salmão, nigiris, uramakis Philadelphia e hossomakis frescos.',
    price: 89.9,
    prepTimeMinutes: 25,
    imageUrl: '/src/assets/images/store_koi_sushi_1797607248349.jpg',
    available: true,
    variations: [],
    addonGroups: [],
  },
  {
    id: 'prod-poke-atum',
    storeId: 'store-koi-sushi',
    categoryId: 'cat-pokes',
    name: 'Poke Atum Spicy',
    description: 'Atum fresco marinado no ponzu, manga, pepino japonês, gergelim e spicy mayo.',
    price: 49.9,
    prepTimeMinutes: 18,
    imageUrl: '/src/assets/images/store_koi_sushi_1797607248349.jpg',
    available: true,
    variations: [],
    addonGroups: [],
  },
  {
    id: 'prod-sashimi-12',
    storeId: 'store-koi-sushi',
    categoryId: 'cat-pokes',
    name: 'Sashimi de Salmão (12 lâminas)',
    description: 'Cortes nobres da barriga e lombo de salmão fresco.',
    price: 46.0,
    prepTimeMinutes: 15,
    imageUrl: '/src/assets/images/store_koi_sushi_1797607248349.jpg',
    available: true,
    variations: [],
    addonGroups: [],
  },
  {
    id: 'prod-ceviche-koi',
    storeId: 'store-koi-sushi',
    categoryId: 'cat-pokes',
    name: 'Ceviche Clássico de Peixe Branco',
    description: 'Peixe branco do dia no leite de tigre cítrico, cebola roxa, coentro e milho crocante.',
    price: 42.0,
    prepTimeMinutes: 15,
    imageUrl: '/src/assets/images/store_koi_sushi_1797607248349.jpg',
    available: true,
    variations: [],
    addonGroups: [],
  },
  {
    id: 'prod-temaki-salmao',
    storeId: 'store-koi-sushi',
    categoryId: 'cat-temakis-koi',
    name: 'Temaki Salmão Completo',
    description: 'Cone de alga nori crocante com salmão fresco, cream cheese e cebolinha.',
    price: 32.9,
    prepTimeMinutes: 12,
    imageUrl: '/src/assets/images/store_koi_sushi_1797607248349.jpg',
    available: true,
    variations: [],
    addonGroups: [],
  },
  {
    id: 'prod-hot-roll-10',
    storeId: 'store-koi-sushi',
    categoryId: 'cat-temakis-koi',
    name: 'Hot Roll Salmão Crocante (10 unid.)',
    description: 'Empanado na farinha panko com tarê artesanal e gergelim torrado.',
    price: 36.9,
    promoPrice: 31.9,
    prepTimeMinutes: 15,
    imageUrl: '/src/assets/images/store_koi_sushi_1797607248349.jpg',
    available: true,
    variations: [],
    addonGroups: [],
  },
  {
    id: 'prod-guioza-6',
    storeId: 'store-koi-sushi',
    categoryId: 'cat-temakis-koi',
    name: 'Guioza Suíno Grelhado (6 unid.)',
    description: 'Selado na chapa com molho ponzu e óleo de gergelim.',
    price: 26.0,
    prepTimeMinutes: 14,
    available: true,
    variations: [],
    addonGroups: [],
  },
  {
    id: 'prod-cha-verde',
    storeId: 'store-koi-sushi',
    categoryId: 'cat-temakis-koi',
    name: 'Chá Verde Gelado com Limão',
    description: 'Infusão natural sem conservantes (350ml).',
    price: 11.0,
    prepTimeMinutes: 3,
    available: true,
    variations: [],
    addonGroups: [],
  },
];

export async function seedDemoPlatformData(
  actorUid: string,
  isMasterUser: boolean
): Promise<SeedResult> {
  const sentinelRef = doc(db, 'stores', 'store-brava-burger');
  let existingStoreSnap;
  try {
    existingStoreSnap = await getDoc(sentinelRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'stores/store-brava-burger');
  }

  let storesCreated = 0;
  let staffCreated = 0;
  let couriersCreated = 0;
  let citiesCreated = 0;

  // Seed platform cities + sample waitlist leads when Master runs seed (idempotent)
  if (isMasterUser) {
    try {
      const citySentinel = await getDoc(doc(db, 'cities', '3550308'));
      if (!citySentinel.exists()) {
        const cityBatch = writeBatch(db);
        for (const city of DEFAULT_PLATFORM_CITIES) {
          cityBatch.set(doc(db, 'cities', city.id), {
            ...city,
            updatedByUid: actorUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        // Sample waitlist leads for Curitiba (EM_BREVE) with explicit LGPD consent
        cityBatch.set(doc(db, 'cityInterestLeads', 'lead-demo-curitiba-1'), {
          id: 'lead-demo-curitiba-1',
          cityId: '4106902',
          city: 'Curitiba',
          state: 'PR',
          name: 'Beatriz Nogueira',
          contact: '(41) 99876-1234',
          lgpdConsent: true,
          optedOut: false,
          createdAt: serverTimestamp(),
        });
        cityBatch.set(doc(db, 'cityInterestLeads', 'lead-demo-curitiba-2'), {
          id: 'lead-demo-curitiba-2',
          cityId: '4106902',
          city: 'Curitiba',
          state: 'PR',
          name: 'Pizzaria Batel Artesanal',
          contact: '(41) 99123-4567',
          lgpdConsent: true,
          optedOut: false,
          createdAt: serverTimestamp(),
        });
        await cityBatch.commit();
        citiesCreated = DEFAULT_PLATFORM_CITIES.length;
      }
    } catch (err) {
      console.warn('Seed de cidades/lista de espera parcial:', err);
    }
  }

  if (!existingStoreSnap.exists()) {
    const demoStores = [
      {
        id: 'store-brava-burger',
        slug: 'brava-burger',
        name: 'Brava Burger Artesanal',
        description: 'Smash burgers na chapa quente, pão brioche selado na manteiga e molho da casa.',
        category: 'Hambúrgueres',
        status: 'active' as const,
        isOpen: true,
        subscriptionStatus: 'active' as const,
        billingDay: 10,
        subscription: {
          trialDays: DEFAULT_TRIAL_DAYS,
          trialEndsAt: Date.now() - 40 * DAY_MS,
          customPriceCents: 3990,
          customPriceLabel: 'Preço de fundador',
          customPriceMonths: 6,
          customPriceEndsAt: Date.now() + 140 * DAY_MS,
          isExempt: false,
          billingDay: 10,
          billingStartDate: new Date(Date.now() - 40 * DAY_MS).toISOString().slice(0, 10),
        },
        supportAccessConsent: true,
        commissionRate: 0,
        orderFixedFeeCents: 0,
        ownerId: actorUid,
        whatsapp: '5511998765432',
        whatsappMessageTemplate: DEFAULT_WHATSAPP_TEMPLATE,
        dispatchMode: 'auto' as const,
        dispatchTriggerStatus: 'ready' as const,
        courierMode: 'both_own_first' as const,
        offerTimeoutSeconds: 30,
        maxDispatchLoops: 2,
        requireCourierAccept: false,
        deliveryConfirmMode: 'code' as const,
        courierPayoutMode: 'fixed' as const,
        courierFixedFee: 7.5,
        deliveryFeeBase: 7.9,
        minOrderValue: 25,
        estimatedTimeMin: 25,
        estimatedTimeMax: 40,
        allowScheduledOrders: true,
        rating: 4.9,
        reviewCount: 342,
        city: 'São Paulo',
        state: 'SP',
        cityId: '3550308',
        servedCityIds: ['3550308', '3518800', '3534401'],
        address: 'Rua Augusta, 1420 - Consolação',
        lat: -23.5558,
        lng: -46.6586,
        radiusKm: 12,
        maxAllowedRadiusKm: 15,
        distanceMode: 'straight_line' as const,
        operatingHours: DEFAULT_HOURS,
        paymentConfig: {
          pixEnabled: true,
          pixKeyType: 'cpf_cnpj' as const,
          pixKey: '12345678000199',
          pixBeneficiaryName: 'BRAVA BURGER LTDA',
          pixCity: 'SAO PAULO',
          pixInstructions: 'Envie o comprovante no WhatsApp para agilizar a liberação da chapa.',
          pixWhatsappOverride: '5511998765432',
          pixExpirationMinutes: 30,
          pixTimeoutAction: 'auto_cancel' as const,
          pixKitchenPolicy: 'release_after_confirm' as const,
          acceptCash: true,
          acceptCardOnDelivery: true,
        },
        deliveryConfig: {
          mode: 'radius' as const,
          maxRadiusKm: 12,
          neighborhoods: [
            { id: 'nb-1', neighborhood: 'Consolação', fee: 6.9, active: true },
            { id: 'nb-2', neighborhood: 'Bela Vista', fee: 7.9, active: true },
            { id: 'nb-3', neighborhood: 'Jardins', fee: 8.9, active: true },
          ],
          distanceTiers: [
            { id: 'tier-1', upToKm: 3, fee: 5.9 },
            { id: 'tier-2', upToKm: 7, fee: 8.9 },
            { id: 'tier-3', upToKm: 12, fee: 12.9 },
          ],
          pickupEnabled: true,
        },
        kitchenConfig: {
          hidePrices: true,
          hideCustomerInfo: false,
          showOrderType: true,
          stationFilter: 'todas',
          stationMap: {
            'cat-burgers': 'Chapa',
            'cat-bebidas-brava': 'Bebidas',
          },
          kdsWarnMinutes: 12,
          kdsDangerMinutes: 20,
          kdsSoundEnabled: true,
          kdsSoundVolume: 0.85,
        },
        theme: {
          ...DEFAULT_STORE_THEME,
          ...(STORE_THEME_PRESETS.find((p) => p.id === 'hamburgueria')?.theme || {}),
          slogan: 'Smash artesanal selado na hora',
          welcomeMessage: 'Peça direto do nosso balcão sem filas e pague via Pix manual.',
          logoUrl: '/src/assets/images/store_brava_burger_1797607246965.jpg',
          bannerUrl: '/src/assets/images/store_brava_burger_1797607246965.jpg',
          badges: ['Blend Angus', 'Entrega Rápida', 'Aceita Pix'],
        },
      },
      {
        id: 'store-forno-massa',
        slug: 'forno-e-massa',
        name: 'Forno & Massa Napoletana',
        description: 'Fermentação natural de 48h, farinha italiana tipo 00 e forno a lenha a 450°C.',
        category: 'Pizzas',
        status: 'active' as const,
        isOpen: true,
        subscriptionStatus: 'trial' as const,
        trialEndsAt: Date.now() + 18 * DAY_MS,
        billingDay: 15,
        subscription: {
          trialDays: DEFAULT_TRIAL_DAYS,
          trialEndsAt: Date.now() + 18 * DAY_MS,
          isExempt: false,
          billingDay: 15,
          billingStartDate: new Date(Date.now() + 18 * DAY_MS).toISOString().slice(0, 10),
        },
        commissionRate: 0,
        orderFixedFeeCents: 0,
        ownerId: actorUid,
        whatsapp: '5511997654321',
        whatsappMessageTemplate: DEFAULT_WHATSAPP_TEMPLATE,
        dispatchMode: 'manual' as const,
        dispatchTriggerStatus: 'ready' as const,
        deliveryFeeBase: 9.5,
        minOrderValue: 40,
        estimatedTimeMin: 35,
        estimatedTimeMax: 50,
        allowScheduledOrders: true,
        rating: 4.8,
        reviewCount: 218,
        city: 'Campinas',
        state: 'SP',
        cityId: '3509502',
        servedCityIds: ['3509502'],
        address: 'Av. Júlio de Mesquita, 510 - Cambuí',
        lat: -22.8975,
        lng: -47.0537,
        radiusKm: 10,
        maxAllowedRadiusKm: 15,
        distanceMode: 'straight_line' as const,
        operatingHours: DEFAULT_HOURS,
        paymentConfig: {
          pixEnabled: true,
          pixKeyType: 'email' as const,
          pixKey: 'financeiro@fornoemassa.demo',
          pixBeneficiaryName: 'FORNO E MASSA PIZZARIA',
          pixCity: 'CAMPINAS',
          pixExpirationMinutes: 40,
          pixTimeoutAction: 'flag_only' as const,
          pixKitchenPolicy: 'release_with_warning' as const,
          acceptCash: true,
          acceptCardOnDelivery: true,
        },
        deliveryConfig: {
          mode: 'distance_tiers' as const,
          maxRadiusKm: 10,
          neighborhoods: [
            { id: 'nb-f1', neighborhood: 'Jardins', fee: 7.5, active: true },
            { id: 'nb-f2', neighborhood: 'Cerqueira César', fee: 8.5, active: true },
          ],
          distanceTiers: [
            { id: 'tier-f1', upToKm: 3, fee: 6.5 },
            { id: 'tier-f2', upToKm: 6, fee: 9.5 },
            { id: 'tier-f3', upToKm: 10, fee: 13.5 },
          ],
          pickupEnabled: true,
        },
        kitchenConfig: {
          hidePrices: true,
          hideCustomerInfo: true,
          stationFilter: 'forno',
        },
        theme: {
          ...DEFAULT_STORE_THEME,
          ...(STORE_THEME_PRESETS.find((p) => p.id === 'pizzaria')?.theme || {}),
          slogan: 'Forno a lenha a 450°C nos Jardins',
          welcomeMessage: 'Massa aberta à mão na hora do pedido. Bom apetite!',
          logoUrl: '/src/assets/images/store_forno_massa_1797607248222.jpg',
          bannerUrl: '/src/assets/images/store_forno_massa_1797607248222.jpg',
          badges: ['Fermentação 48h', 'Forno a Lenha'],
        },
      },
      {
        id: 'store-koi-sushi',
        slug: 'koi-sushi-poke',
        name: 'Koi Sushi & Poke',
        description: 'Cortes frescos de salmão, pokes autorais e combinados preparados sob demanda.',
        category: 'Japonesa',
        status: 'active' as const,
        isOpen: true,
        subscriptionStatus: 'grace_period' as const,
        overdueDays: 4,
        delinquentSince: Date.now() - 4 * DAY_MS,
        billingDay: 5,
        subscription: {
          trialDays: DEFAULT_TRIAL_DAYS,
          trialEndsAt: Date.now() - 60 * DAY_MS,
          isExempt: false,
          billingDay: 5,
          billingStartDate: new Date(Date.now() - 60 * DAY_MS).toISOString().slice(0, 10),
        },
        commissionRate: 0,
        orderFixedFeeCents: 0,
        ownerId: actorUid,
        whatsapp: '5511996543210',
        whatsappMessageTemplate: DEFAULT_WHATSAPP_TEMPLATE,
        dispatchMode: 'auto' as const,
        dispatchTriggerStatus: 'confirmed' as const,
        deliveryFeeBase: 8.9,
        minOrderValue: 35,
        estimatedTimeMin: 30,
        estimatedTimeMax: 45,
        allowScheduledOrders: true,
        rating: 4.9,
        reviewCount: 189,
        city: 'Belo Horizonte',
        state: 'MG',
        cityId: '3106200',
        servedCityIds: ['3106200'],
        address: 'Rua Fernandes Tourinho, 880 - Savassi',
        lat: -19.9367,
        lng: -43.9347,
        radiusKm: 8,
        maxAllowedRadiusKm: 12,
        distanceMode: 'straight_line' as const,
        operatingHours: DEFAULT_HOURS,
        paymentConfig: {
          pixEnabled: true,
          pixKeyType: 'telefone' as const,
          pixKey: '+5511996543210',
          pixBeneficiaryName: 'KOI SUSHI SAVASSI',
          pixCity: 'BELO HORIZONTE',
          pixExpirationMinutes: 30,
          pixTimeoutAction: 'auto_cancel' as const,
          pixKitchenPolicy: 'release_after_confirm' as const,
          acceptCash: true,
          acceptCardOnDelivery: true,
        },
        deliveryConfig: {
          mode: 'radius' as const,
          maxRadiusKm: 8,
          neighborhoods: [
            { id: 'nb-k1', neighborhood: 'Pinheiros', fee: 7.0, active: true },
            { id: 'nb-k2', neighborhood: 'Vila Madalena', fee: 8.9, active: true },
          ],
          distanceTiers: [
            { id: 'tier-k1', upToKm: 4, fee: 7.9 },
            { id: 'tier-k2', upToKm: 8, fee: 12.9 },
          ],
          pickupEnabled: true,
        },
        kitchenConfig: {
          hidePrices: true,
          hideCustomerInfo: false,
          stationFilter: 'frios',
        },
        theme: {
          ...DEFAULT_STORE_THEME,
          ...(STORE_THEME_PRESETS.find((p) => p.id === 'minimalista')?.theme || {}),
          primaryColor: '#0F766E',
          secondaryColor: '#0F172A',
          slogan: 'Peixes frescos selecionados diariamente',
          welcomeMessage: 'Peixes selecionados diariamente com entrega refrigerada.',
          logoUrl: '/src/assets/images/store_koi_sushi_1797607248349.jpg',
          bannerUrl: '/src/assets/images/store_koi_sushi_1797607248349.jpg',
          badges: ['Salmão Fresco', 'Entrega Refrigerada'],
        },
      },
      {
        id: 'store-doce-vila',
        slug: 'doce-vila-confeitaria',
        name: 'Doce Vila Confeitaria',
        description: 'Bolos artesanais, tortas de vitrine e doces finos preparados diariamente.',
        category: 'Doces & Bolos',
        status: 'active' as const,
        isOpen: true,
        subscriptionStatus: 'exempt' as const,
        billingDay: 10,
        subscription: {
          trialDays: DEFAULT_TRIAL_DAYS,
          isExempt: true,
          exemptReason: 'Parceiro piloto inaugural da plataforma',
          billingDay: 10,
          billingStartDate: new Date(Date.now() - 30 * DAY_MS).toISOString().slice(0, 10),
        },
        commissionRate: 0,
        orderFixedFeeCents: 0,
        ownerId: actorUid,
        whatsapp: '5511995432109',
        whatsappMessageTemplate: DEFAULT_WHATSAPP_TEMPLATE,
        dispatchMode: 'manual' as const,
        dispatchTriggerStatus: 'ready' as const,
        deliveryFeeBase: 6.5,
        minOrderValue: 20,
        estimatedTimeMin: 20,
        estimatedTimeMax: 35,
        allowScheduledOrders: true,
        rating: 4.9,
        reviewCount: 94,
        city: 'São Paulo',
        state: 'SP',
        cityId: '3550308',
        servedCityIds: ['3550308'],
        address: 'Rua Harmonia, 310 - Vila Madalena',
        lat: -23.5535,
        lng: -46.6902,
        radiusKm: 5,
        maxAllowedRadiusKm: 15,
        distanceMode: 'straight_line' as const,
        operatingHours: DEFAULT_HOURS,
        paymentConfig: {
          pixEnabled: true,
          pixKeyType: 'email' as const,
          pixKey: 'pix@docevila.demo',
          pixBeneficiaryName: 'DOCE VILA CONFEITARIA',
          pixCity: 'SAO PAULO',
          pixExpirationMinutes: 30,
          pixTimeoutAction: 'flag_only' as const,
          pixKitchenPolicy: 'release_after_confirm' as const,
          acceptCash: true,
          acceptCardOnDelivery: true,
        },
        deliveryConfig: {
          mode: 'neighborhoods' as const,
          maxRadiusKm: 5,
          neighborhoods: [
            { id: 'nb-dv1', neighborhood: 'Vila Madalena', fee: 6.5, active: true },
            { id: 'nb-dv2', neighborhood: 'Pinheiros', fee: 7.5, active: true },
          ],
          distanceTiers: [{ id: 'tier-dv1', upToKm: 5, fee: 7.5 }],
          pickupEnabled: true,
        },
        kitchenConfig: {
          hidePrices: true,
          hideCustomerInfo: false,
          stationFilter: 'confeitaria',
        },
        theme: {
          ...DEFAULT_STORE_THEME,
          ...(STORE_THEME_PRESETS.find((p) => p.id === 'acai')?.theme || {}),
          slogan: 'Doces artesanais feitos no dia',
          welcomeMessage: 'Peça seu bolo ou doce preferido direto da vitrine.',
          badges: ['Produção Diária', 'Loja Parceira'],
        },
      },
      {
        id: 'store-sem-cidade',
        slug: 'emporio-sem-cidade',
        name: 'Empório Legado (Sem Cidade)',
        description: 'Loja ativa sem cidade IBGE cadastrada — fica oculta do marketplace até configuração no painel.',
        category: 'Mercados',
        status: 'active' as const,
        isOpen: true,
        subscriptionStatus: 'trial' as const,
        billingDay: 10,
        subscription: {
          trialDays: DEFAULT_TRIAL_DAYS,
          trialEndsAt: Date.now() + 20 * DAY_MS,
          isExempt: false,
          billingDay: 10,
          billingStartDate: new Date(Date.now() + 20 * DAY_MS).toISOString().slice(0, 10),
        },
        commissionRate: 0,
        orderFixedFeeCents: 0,
        ownerId: actorUid,
        whatsapp: '5511991234567',
        whatsappMessageTemplate: DEFAULT_WHATSAPP_TEMPLATE,
        dispatchMode: 'manual' as const,
        dispatchTriggerStatus: 'ready' as const,
        deliveryFeeBase: 8,
        minOrderValue: 20,
        estimatedTimeMin: 30,
        estimatedTimeMax: 45,
        allowScheduledOrders: false,
        rating: 4.5,
        reviewCount: 12,
        address: 'Endereço pendente de padronização',
        operatingHours: DEFAULT_HOURS,
        paymentConfig: {
          pixEnabled: false,
          acceptCash: true,
          acceptCardOnDelivery: true,
        },
        theme: DEFAULT_STORE_THEME,
      },
    ];

    const batch1 = writeBatch(db);
    for (const s of demoStores) {
      batch1.set(doc(db, 'stores', s.id), {
        ...s,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch1.set(doc(db, 'storeSlugs', s.slug), {
        slug: s.slug,
        storeId: s.id,
        ownerId: actorUid,
        createdAt: serverTimestamp(),
      });
      batch1.set(doc(db, 'users', actorUid, 'memberships', s.id), {
        storeId: s.id,
        storeName: s.name,
        storeSlug: s.slug,
        role: 'DONO',
        active: true,
        updatedAt: serverTimestamp(),
      });
    }
    const auditRef = doc(collection(db, 'auditLogs'));
    batch1.set(auditRef, {
      id: auditRef.id,
      actorUid,
      action: 'SEED_DEMO_STORES',
      targetCollection: 'stores',
      targetId: 'batch-4-stores',
      details: 'Criadas 4 lojas cobrindo os 4 estados de assinatura (em dia, teste, vencida, isenta).',
      createdAt: serverTimestamp(),
    });

    try {
      await batch1.commit();
      storesCreated = demoStores.length;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'stores/seed-batch-1');
    }

    // Staff & Couriers
    const batchCouriers = writeBatch(db);
    batchCouriers.set(doc(db, 'stores', 'store-brava-burger', 'staff', 'demo-staff-gerente'), {
      uid: 'demo-staff-gerente',
      storeId: 'store-brava-burger',
      name: 'Camila Ferreira (Gerente)',
      phone: '+5511991112233',
      email: 'gerente@bravaburger.demo',
      role: 'GERENTE',
      permissions: DEFAULT_ROLE_PERMISSIONS.GERENTE,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batchCouriers.set(doc(db, 'stores', 'store-brava-burger', 'staff', 'demo-staff-cozinha'), {
      uid: 'demo-staff-cozinha',
      storeId: 'store-brava-burger',
      name: 'Lucas Ribeiro (Cozinha)',
      phone: '+5511992223344',
      email: 'cozinha@bravaburger.demo',
      role: 'COZINHA',
      permissions: DEFAULT_ROLE_PERMISSIONS.COZINHA,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batchCouriers.set(doc(db, 'stores', 'store-brava-burger', 'staff', 'demo-atendente-limitado'), {
      uid: 'demo-atendente-limitado',
      storeId: 'store-brava-burger',
      name: 'Diego Santos (Atendente Limitado)',
      phone: '+5511993334455',
      email: 'atendente@bravaburger.demo',
      role: 'ATENDENTE',
      permissions: {
        viewOrders: true,
        updateOrderStatus: true,
        cancelOrders: false,
        editMenu: false,
        viewFinancial: false,
        manageCoupons: false,
        manageCouriers: false,
        editStoreTheme: false,
        editDeliveryArea: false,
        confirmPayments: false,
      },
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const nowMs = Date.now();
    const demoCouriers = [
      {
        uid: 'demo-courier-1',
        name: 'Rafael Costa',
        phone: '+5511988881101',
        vehicleType: 'moto' as const,
        vehiclePlate: 'ABC1D23',
        affiliationType: isMasterUser ? ('platform' as const) : ('store' as const),
        storeId: isMasterUser ? '' : 'store-brava-burger',
        storeName: isMasterUser ? '' : 'Brava Burger Artesanal',
        registrationStatus: 'APROVADO' as const,
        approved: true,
        status: 'ONLINE_LIVRE' as const,
        onlineSince: nowMs - 1800000,
        queueSince: nowMs - 1800000,
        lastHeartbeatAt: nowMs,
        lat: -23.5542,
        lng: -46.6571,
        completedDeliveries: 42,
        ratingAvg: 4.9,
        lgpdAccepted: true,
        pixKey: '11988881101',
      },
      {
        uid: 'demo-courier-2',
        name: 'Bruno Almeida',
        phone: '+5511988881102',
        vehicleType: 'moto' as const,
        vehiclePlate: 'XYZ9E88',
        affiliationType: isMasterUser ? ('platform' as const) : ('store' as const),
        storeId: isMasterUser ? '' : 'store-brava-burger',
        storeName: isMasterUser ? '' : 'Brava Burger Artesanal',
        registrationStatus: 'APROVADO' as const,
        approved: true,
        status: 'ONLINE_LIVRE' as const,
        onlineSince: nowMs - 900000,
        queueSince: nowMs - 900000,
        lastHeartbeatAt: nowMs,
        lat: -23.5581,
        lng: -46.6612,
        completedDeliveries: 28,
        ratingAvg: 4.8,
        lgpdAccepted: true,
        pixKey: 'bruno.entregas@pix.demo',
      },
      {
        uid: 'demo-courier-3',
        name: 'Mariana Souza',
        phone: '+5511988881103',
        vehicleType: 'bicicleta' as const,
        vehiclePlate: '',
        affiliationType: 'store' as const,
        storeId: 'store-brava-burger',
        storeName: 'Brava Burger Artesanal',
        registrationStatus: 'APROVADO' as const,
        approved: true,
        status: 'ONLINE_LIVRE' as const,
        onlineSince: nowMs - 450000,
        queueSince: nowMs - 450000,
        lastHeartbeatAt: nowMs,
        lat: -23.5569,
        lng: -46.6552,
        completedDeliveries: 19,
        ratingAvg: 5.0,
        lgpdAccepted: true,
        pixKey: 'mariana.bike@pix.demo',
      },
      {
        uid: 'demo-courier-4',
        name: 'Thiago Oliveira',
        phone: '+5511988881104',
        vehicleType: 'carro' as const,
        vehiclePlate: 'KLM4F56',
        affiliationType: 'store' as const,
        storeId: 'store-forno-massa',
        storeName: 'Forno & Massa Napoletana',
        registrationStatus: 'APROVADO' as const,
        approved: true,
        status: 'OFFLINE' as const,
        onlineSince: 0,
        queueSince: 0,
        lastHeartbeatAt: 0,
        completedDeliveries: 11,
        ratingAvg: 4.7,
        lgpdAccepted: true,
        pixKey: 'thiago.carro@pix.demo',
      },
      {
        uid: 'demo-courier-pendente',
        name: 'Carlos Mendes (Em análise)',
        phone: '+5511988881105',
        vehicleType: 'moto' as const,
        vehiclePlate: 'PND0A00',
        affiliationType: 'store' as const,
        storeId: 'store-brava-burger',
        storeName: 'Brava Burger Artesanal',
        registrationStatus: 'PENDENTE' as const,
        approved: false,
        status: 'OFFLINE' as const,
        onlineSince: 0,
        queueSince: 0,
        lastHeartbeatAt: 0,
        completedDeliveries: 0,
        ratingAvg: 0,
        lgpdAccepted: true,
        pixKey: 'carlos.pendente@pix.demo',
      },
    ];
    for (const c of demoCouriers) {
      const { pixKey, ...publicCourier } = c;
      batchCouriers.set(doc(db, 'couriers', c.uid), {
        ...publicCourier,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batchCouriers.set(doc(db, 'courierQueue', c.uid), {
        uid: c.uid,
        affiliationType: c.affiliationType,
        ...(c.storeId ? { storeId: c.storeId } : {}),
        registrationStatus: c.registrationStatus,
        status: c.status,
        queueSince: c.queueSince,
        lastHeartbeatAt: c.lastHeartbeatAt,
        updatedAt: serverTimestamp(),
      });
      batchCouriers.set(doc(db, 'couriers', c.uid, 'private', 'info'), {
        uid: c.uid,
        pixKey,
        lgpdAccepted: true,
        updatedAt: serverTimestamp(),
      });
    }

    if (isMasterUser) {
      batchCouriers.set(doc(db, 'platformConfig', 'dispatch'), {
        id: 'dispatch',
        keepQueueOnRefusal: false,
        defaultOfferTimeoutSeconds: 30,
        maxDispatchLoops: 2,
        heartbeatTimeoutSeconds: 120,
        updatedAt: serverTimestamp(),
      });
    }

    try {
      await batchCouriers.commit();
      staffCreated = 2;
      couriersCreated = 4;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'couriers/seed-batch-staff');
    }
  }

  // Seed or expand Phase 2 menus (6 categories + 27 products) safely if sentinel product missing
  let categoriesCreated = 0;
  let productsCreated = 0;
  const menuSentinel = await getDoc(
    doc(db, 'stores', 'store-brava-burger', 'categories', 'cat-bebidas-brava')
  );
  if (!menuSentinel.exists()) {
    const batchMenu = writeBatch(db);
    for (const cat of DEMO_CATEGORIES) {
      batchMenu.set(doc(db, 'stores', cat.storeId, 'categories', cat.id), {
        ...cat,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    for (const prod of DEMO_PRODUCTS) {
      batchMenu.set(doc(db, 'stores', prod.storeId, 'products', prod.id), {
        ...prod,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await batchMenu.commit();
      categoriesCreated = DEMO_CATEGORIES.length;
      productsCreated = DEMO_PRODUCTS.length;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'stores/seed-phase2-menu');
    }
  }

  // Seed Fase 3 sample orders across multiple statuses using rules-compliant service calls
  let ordersCreated = 0;
  try {
    const existingOrdersSnap = await getDocs(
      query(collection(db, 'orders'), where('storeId', '==', 'store-brava-burger'), limit(1))
    );
    if (existingOrdersSnap.empty) {
      const sampleSpecs: {
        customerName: string;
        phone: string;
        deliveryType: 'delivery' | 'pickup';
        paymentMethod: PaymentMethod;
        prodId: string;
        variationId?: string;
        addons?: { groupId: string; optionIds: string[] }[];
        notes?: string;
        scheduledFor?: string;
        targetPath: OrderStatus[];
        cancelReason?: string;
      }[] = [
        {
          customerName: 'Mariana Alencar',
          phone: '(11) 99101-1001',
          deliveryType: 'delivery',
          paymentMethod: 'PIX_MANUAL',
          prodId: 'prod-duplo-bacon',
          variationId: 'var-double',
          addons: [{ groupId: 'grp-ponto-brava', optionIds: ['opt-ponto'] }],
          notes: 'Sem cebola caramelizada (alergia)',
          targetPath: [],
        },
        {
          customerName: 'Rafael Nogueira',
          phone: '(11) 99202-2002',
          deliveryType: 'delivery',
          paymentMethod: 'CARTAO_NA_ENTREGA',
          prodId: 'prod-brava-trufado',
          notes: 'Tocar interfone 42',
          targetPath: ['CONFIRMADO'],
        },
        {
          customerName: 'Fernanda Lima',
          phone: '(11) 99303-3003',
          deliveryType: 'pickup',
          paymentMethod: 'PIX_MANUAL',
          prodId: 'prod-brava-classic',
          notes: 'Embalagem separada para batata',
          targetPath: ['CONFIRMADO', 'EM_PREPARO'],
        },
        {
          customerName: 'Lucas Martins',
          phone: '(11) 99404-4004',
          deliveryType: 'delivery',
          paymentMethod: 'DINHEIRO',
          prodId: 'prod-brava-crispy-chicken',
          targetPath: ['CONFIRMADO', 'EM_PREPARO', 'PRONTO'],
        },
        {
          customerName: 'Paula Rocha',
          phone: '(11) 99505-5005',
          deliveryType: 'delivery',
          paymentMethod: 'PIX_MANUAL',
          prodId: 'prod-brava-shake-nutella',
          targetPath: ['CONFIRMADO', 'EM_PREPARO', 'PRONTO', 'SAIU_PARA_ENTREGA'],
        },
        {
          customerName: 'Henrique Dias',
          phone: '(11) 99606-6006',
          deliveryType: 'pickup',
          paymentMethod: 'PIX_MANUAL',
          prodId: 'prod-brava-onions',
          scheduledFor: new Date(Date.now() + 25 * 60_000).toISOString(),
          targetPath: ['CONFIRMADO'],
        },
        {
          customerName: 'Gustavo Tavares',
          phone: '(11) 99707-7007',
          deliveryType: 'delivery',
          paymentMethod: 'DINHEIRO',
          prodId: 'prod-brava-veggie',
          targetPath: ['CANCELADO'],
          cancelReason: 'Cliente solicitou alteração de endereço após fechamento',
        },
      ];

      for (const spec of sampleSpecs) {
        const res = await createOrder({
          storeId: 'store-brava-burger',
          idempotencyKey: generateIdempotencyKey(),
          customerName: spec.customerName,
          customerPhone: spec.phone,
          deliveryType: spec.deliveryType,
          ...(spec.scheduledFor ? { scheduledFor: spec.scheduledFor } : {}),
          ...(spec.deliveryType === 'delivery'
            ? {
                address: {
                  cep: '01304-001',
                  street: 'Rua Augusta',
                  number: '1420',
                  neighborhood: 'Consolação',
                  city: 'São Paulo',
                  state: 'SP',
                  lat: -23.5558,
                  lng: -46.6586,
                },
              }
            : {}),
          paymentMethod: spec.paymentMethod,
          ...(spec.notes ? { notes: spec.notes } : {}),
          source: 'manual',
          items: [
            {
              productId: spec.prodId,
              quantity: 1,
              ...(spec.variationId ? { variationId: spec.variationId } : {}),
              ...(spec.addons ? { selectedAddons: spec.addons } : {}),
            },
          ],
        });

        let currentOrder = res.order;
        for (const st of spec.targetPath) {
          await transitionOrderStatus({
            order: currentOrder,
            nextStatus: st,
            actorUid,
            actorName: 'Sistema Demo',
            estimatedMinutes: 35,
            ...(st === 'CANCELADO' ? { cancelReason: spec.cancelReason } : {}),
          });
          currentOrder = {
            ...currentOrder,
            status: st,
            statusHistory: [
              ...currentOrder.statusHistory,
              { status: st, at: Date.now(), byUid: actorUid, byName: 'Sistema Demo' },
            ],
          };
        }
        ordersCreated += 1;
      }
    }
  } catch {
    // Non-fatal if seeded by user without write access to store
  }

  // Seed Fase 5: Cupons, Promoções Automáticas, 60 Pedidos Históricos (30d), Caixa, Lançamentos e Repasses
  let fase5Seeded = false;
  try {
    const f5Sentinel = await getDoc(doc(db, 'coupons', 'cp-brava-bemvindo'));
    if (!f5Sentinel.exists()) {
      const nowMs = Date.now();
      const periodKey = `${new Date(nowMs).getFullYear()}-${String(new Date(nowMs).getMonth() + 1).padStart(2, '0')}`;

      const bravaStore = {
        id: 'store-brava-burger',
        slug: 'brava-burger',
        name: 'Brava Burger Artesanal',
        whatsapp: '5511998765432',
        commissionRate: 0,
        orderFixedFeeCents: 0,
        courierPayoutMode: 'fixed' as const,
        courierFixedFee: 7.5,
      } as Store;

      const fornoStore = {
        id: 'store-forno-massa',
        slug: 'forno-e-massa',
        name: 'Forno & Massa Napoletana',
        whatsapp: '5511997654321',
        commissionRate: 0,
        orderFixedFeeCents: 0,
        courierPayoutMode: 'fixed' as const,
        courierFixedFee: 8.5,
      } as Store;

      const koiStore = {
        id: 'store-koi-sushi',
        slug: 'koi-sushi-poke',
        name: 'Koi Sushi & Poke',
        whatsapp: '5511996543210',
        commissionRate: 0,
        orderFixedFeeCents: 0,
        courierPayoutMode: 'fixed' as const,
        courierFixedFee: 8.0,
      } as Store;

      const setupBatch = writeBatch(db);

      // 1. Platform Coupon (Master only)
      if (isMasterUser) {
        setupBatch.set(doc(db, 'coupons', 'cp-plat-entregavip'), {
          id: 'cp-plat-entregavip',
          scope: 'platform',
          storeId: 'platform',
          code: 'ENTREGAVIP',
          title: 'R$ 12 OFF EntregaJá VIP',
          description: 'Campanha da plataforma com rateio 50/50 para pedidos acima de R$ 50.',
          type: 'fixed',
          valueCents: 1200,
          minOrderCents: 5000,
          usedCount: 0,
          funding: 'split',
          platformSplitPercent: 50,
          restoreUsageOnCancel: true,
          active: true,
          createdByUid: actorUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      // 2. 6 Store Coupons on Brava Burger
      const storeCoupons = [
        {
          id: 'cp-brava-bemvindo',
          scope: 'store',
          storeId: 'store-brava-burger',
          code: 'BEMVINDO15',
          title: '15% OFF no 1º pedido',
          description: 'Desconto de boas-vindas limitado a R$ 20,00.',
          type: 'percent',
          percent: 15,
          maxDiscountCents: 2000,
          minOrderCents: 2500,
          firstOrderOnly: true,
          usageLimitPerCustomer: 1,
          usedCount: 0,
          funding: 'store',
          restoreUsageOnCancel: true,
          active: true,
          createdByUid: actorUid,
        },
        {
          id: 'cp-brava-sexta10',
          scope: 'store',
          storeId: 'store-brava-burger',
          code: 'SEXTA10',
          title: 'Sextou com R$ 10 OFF',
          description: 'Válido às sextas-feiras para pedidos a partir de R$ 45.',
          type: 'fixed',
          valueCents: 1000,
          minOrderCents: 4500,
          daysOfWeek: ['fri'],
          usedCount: 0,
          funding: 'store',
          restoreUsageOnCancel: true,
          active: true,
          createdByUid: actorUid,
        },
        {
          id: 'cp-brava-fretezero',
          scope: 'store',
          storeId: 'store-brava-burger',
          code: 'FRETEZERO',
          title: 'Frete Grátis acima de R$ 60',
          type: 'free_shipping',
          minOrderCents: 6000,
          deliveryTypes: ['delivery'],
          usedCount: 0,
          funding: 'store',
          restoreUsageOnCancel: true,
          active: true,
          createdByUid: actorUid,
        },
        {
          id: 'cp-brava-balcao20',
          scope: 'store',
          storeId: 'store-brava-burger',
          code: 'BALCAO20',
          title: '20% OFF Retirada no Balcão',
          type: 'percent',
          percent: 20,
          maxDiscountCents: 2500,
          deliveryTypes: ['pickup'],
          usedCount: 0,
          funding: 'store',
          restoreUsageOnCancel: true,
          active: true,
          createdByUid: actorUid,
        },
        {
          id: 'cp-brava-expirado',
          scope: 'store',
          storeId: 'store-brava-burger',
          code: 'EXPIRADO50',
          title: 'Campanha Encerrada 50% OFF',
          type: 'percent',
          percent: 50,
          endsAt: nowMs - 3 * 86_400_000,
          usedCount: 0,
          funding: 'store',
          restoreUsageOnCancel: true,
          active: true,
          createdByUid: actorUid,
        },
        {
          id: 'cp-brava-esgotado',
          scope: 'store',
          storeId: 'store-brava-burger',
          code: 'ESGOTADO5',
          title: 'Lote Relâmpago (5 usos)',
          type: 'fixed',
          valueCents: 500,
          usageLimitTotal: 5,
          usedCount: 0,
          funding: 'store',
          restoreUsageOnCancel: true,
          active: true,
          createdByUid: actorUid,
        },
      ];

      storeCoupons.forEach((cp) => {
        setupBatch.set(doc(db, 'coupons', cp.id), {
          ...cp,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });

      // 3. 2 Auto Promotions
      setupBatch.set(doc(db, 'promotions', 'promo-brava-frete80'), {
        id: 'promo-brava-frete80',
        storeId: 'store-brava-burger',
        title: 'Frete Grátis acima de R$ 80',
        description: 'Aplicado automaticamente no carrinho para entregas.',
        type: 'free_shipping_over',
        minOrderCents: 8000,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setupBatch.set(doc(db, 'promotions', 'promo-brava-bogo'), {
        id: 'promo-brava-bogo',
        storeId: 'store-brava-burger',
        title: 'Leve 2 Bebidas/Acomp., Pague 1',
        description: 'O item de menor valor sai grátis na categoria Acompanhamentos & Shakes.',
        type: 'bogo',
        bogoCategoryId: 'cat-bebidas-brava',
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 4. Expense Categories & Financial Entries
      const expCats = [
        { id: 'cat-exp-insumos', name: 'Insumos & Carnes', type: 'payable' as const },
        { id: 'cat-exp-aluguel', name: 'Aluguel & Utilidades', type: 'payable' as const },
        { id: 'cat-exp-embalagem', name: 'Embalagens & Descartáveis', type: 'payable' as const },
        { id: 'cat-rec-balcao', name: 'Vendas Avulsas Balcão', type: 'receivable' as const },
      ];
      expCats.forEach((c) => {
        setupBatch.set(doc(db, 'expenseCategories', c.id), {
          ...c,
          storeId: 'store-brava-burger',
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });

      const dayIso = (daysAgo: number) =>
        new Date(nowMs - daysAgo * 86_400_000).toISOString().slice(0, 10);

      const sampleEntries = [
        {
          id: 'fe-brava-1',
          storeId: 'store-brava-burger',
          type: 'payable' as const,
          source: 'manual' as const,
          categoryId: 'cat-exp-insumos',
          categoryName: 'Insumos & Carnes',
          description: 'Compra semanal blend Angus e cheddar inglês',
          amountCents: 185000,
          dueDate: dayIso(12),
          paidAt: nowMs - 12 * 86_400_000,
          status: 'paid' as const,
          paymentMethod: 'PIX',
          createdByUid: actorUid,
        },
        {
          id: 'fe-brava-2',
          storeId: 'store-brava-burger',
          type: 'payable' as const,
          source: 'manual' as const,
          categoryId: 'cat-exp-aluguel',
          categoryName: 'Aluguel & Utilidades',
          description: 'Aluguel ponto comercial Rua Augusta',
          amountCents: 320000,
          dueDate: dayIso(5),
          paidAt: nowMs - 5 * 86_400_000,
          status: 'paid' as const,
          recurrence: 'monthly' as const,
          paymentMethod: 'PIX',
          createdByUid: actorUid,
        },
        {
          id: 'fe-brava-3',
          storeId: 'store-brava-burger',
          type: 'payable' as const,
          source: 'manual' as const,
          categoryId: 'cat-exp-embalagem',
          categoryName: 'Embalagens & Descartáveis',
          description: 'Caixas kraft personalizadas (1000 unid.)',
          amountCents: 64000,
          dueDate: dayIso(-2),
          status: 'pending' as const,
          paymentMethod: 'CARTAO',
          createdByUid: actorUid,
        },
        {
          id: 'fe-brava-4',
          storeId: 'store-brava-burger',
          type: 'payable' as const,
          source: 'manual' as const,
          categoryId: 'cat-exp-aluguel',
          categoryName: 'Aluguel & Utilidades',
          description: 'Conta de energia elétrica e gás',
          amountCents: 89000,
          dueDate: dayIso(2),
          status: 'pending' as const,
          createdByUid: actorUid,
        },
        {
          id: 'fe-brava-5',
          storeId: 'store-brava-burger',
          type: 'receivable' as const,
          source: 'manual' as const,
          categoryId: 'cat-rec-balcao',
          categoryName: 'Vendas Avulsas Balcão',
          description: 'Evento corporativo kits smash (30 unid.)',
          amountCents: 120000,
          dueDate: dayIso(7),
          paidAt: nowMs - 7 * 86_400_000,
          status: 'paid' as const,
          paymentMethod: 'PIX',
          createdByUid: actorUid,
        },
        {
          id: 'fe-brava-6',
          storeId: 'store-brava-burger',
          type: 'payable' as const,
          source: 'manual' as const,
          categoryId: 'cat-exp-insumos',
          categoryName: 'Insumos & Carnes',
          description: 'Reposição batatas, bacon artesanal e brioche',
          amountCents: 97500,
          dueDate: dayIso(3),
          paidAt: nowMs - 3 * 86_400_000,
          status: 'paid' as const,
          paymentMethod: 'PIX',
          createdByUid: actorUid,
        },
      ];
      sampleEntries.forEach((fe) => {
        setupBatch.set(doc(db, 'financialEntries', fe.id), {
          ...fe,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });

      // 5. 2 Closed Cash Register Sessions
      setupBatch.set(doc(db, 'cashRegisters', 'cr-brava-1'), {
        id: 'cr-brava-1',
        storeId: 'store-brava-burger',
        operatorUid: actorUid,
        operatorName: 'Gerente Demo',
        status: 'closed',
        openedAt: nowMs - 2 * 86_400_000,
        closedAt: nowMs - 2 * 86_400_000 + 8 * 3600_000,
        openingBalanceCents: 15000,
        movements: [
          {
            id: 'mov-1',
            type: 'suprimento',
            amountCents: 5000,
            reason: 'Reforço de troco moedas/cédulas',
            actorUid,
            actorName: 'Gerente Demo',
            at: nowMs - 2 * 86_400_000 + 3600_000,
          },
          {
            id: 'mov-2',
            type: 'sangria',
            amountCents: 10000,
            reason: 'Pagamento fornecedor gelo',
            actorUid,
            actorName: 'Gerente Demo',
            at: nowMs - 2 * 86_400_000 + 5 * 3600_000,
          },
        ],
        expectedByMethodCents: { PIX_MANUAL: 68000, DINHEIRO: 18500, CARTAO_NA_ENTREGA: 14000 },
        countedByMethodCents: { PIX_MANUAL: 68000, DINHEIRO: 18500, CARTAO_NA_ENTREGA: 14000 },
        expectedTotalCents: 100500,
        countedTotalCents: 100500,
        differenceCents: 0,
        closingNotes: 'Caixa fechado sem divergências.',
        closedByUid: actorUid,
        closedByName: 'Gerente Demo',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setupBatch.set(doc(db, 'cashRegisters', 'cr-brava-2'), {
        id: 'cr-brava-2',
        storeId: 'store-brava-burger',
        operatorUid: actorUid,
        operatorName: 'Gerente Demo',
        status: 'closed',
        openedAt: nowMs - 86_400_000,
        closedAt: nowMs - 86_400_000 + 9 * 3600_000,
        openingBalanceCents: 20000,
        movements: [],
        expectedByMethodCents: { PIX_MANUAL: 82000, DINHEIRO: 16200, CARTAO_NA_ENTREGA: 19800 },
        countedByMethodCents: { PIX_MANUAL: 82000, DINHEIRO: 16000, CARTAO_NA_ENTREGA: 19800 },
        expectedTotalCents: 118000,
        countedTotalCents: 117800,
        differenceCents: -200,
        closingNotes: 'Diferença de R$ 2,00 no troco de moedas.',
        closedByUid: actorUid,
        closedByName: 'Gerente Demo',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await setupBatch.commit();

      // 6. 60 Historical Orders distributed across the last 30 days (chunked in writeBatches)
      const histPayMethods: PaymentMethod[] = ['PIX_MANUAL', 'DINHEIRO', 'CARTAO_NA_ENTREGA'];
      const histNames = [
        'Amanda Silva', 'Bruno Costa', 'Carla Mendes', 'Diego Santos',
        'Eduarda Lima', 'Felipe Alves', 'Gabriela Rocha', 'Henrique Dias',
        'Isabela Souza', 'João Pedro', 'Larissa Martins', 'Mateus Oliveira',
      ];
      const bravaProducts = [
        { id: 'prod-duplo-bacon', name: 'Brava Duplo Cheddar', price: 34.9, cat: 'cat-burgers' },
        { id: 'prod-brava-trufado', name: 'Smash Trufado & Brie', price: 44.9, cat: 'cat-burgers' },
        { id: 'prod-brava-classic', name: 'Classic Salad Smash', price: 28.9, cat: 'cat-burgers' },
        { id: 'prod-brava-crispy-chicken', name: 'Crispy Chicken Honey', price: 33.9, cat: 'cat-burgers' },
        { id: 'prod-brava-shake-nutella', name: 'Milkshake Chocolate Belga', price: 21.9, cat: 'cat-bebidas-brava' },
      ];

      let histBatch = writeBatch(db);
      let opsCount = 0;
      const flushHistBatch = async () => {
        if (opsCount > 0) {
          await histBatch.commit();
          histBatch = writeBatch(db);
          opsCount = 0;
        }
      };

      const settledBatch1Orders: { id: string; payoutCents: number; cashTotalCents: number }[] = [];
      const settledBatch2Orders: { id: string; payoutCents: number; cashTotalCents: number }[] = [];
      const storeTotals: Record<string, { gmv: number; comm: number; sub: number; count: number }> = {
        'store-brava-burger': { gmv: 0, comm: 0, sub: 0, count: 0 },
        'store-forno-massa': { gmv: 0, comm: 0, sub: 0, count: 0 },
        'store-koi-sushi': { gmv: 0, comm: 0, sub: 0, count: 0 },
      };

      for (let i = 0; i < 60; i++) {
        const orderId = `ord-hist-${String(i + 1).padStart(2, '0')}`;
        const idempKey = `idemp_hist_${String(i + 1).padStart(2, '0')}`;
        const daysAgo = Math.floor((i * 30) / 60); // spread 0..29 days
        const hourOffset = (12 + (i % 10)) * 3600_000;
        const baseDay = new Date(nowMs - daysAgo * 86_400_000);
        baseDay.setHours(0, 0, 0, 0);
        const orderAtMs = Math.min(nowMs - 60_000, baseDay.getTime() + hourOffset);

        const targetStore =
          i < 42 ? bravaStore : i < 51 ? fornoStore : koiStore;
        const prodSpec =
          targetStore.id === 'store-brava-burger'
            ? bravaProducts[i % bravaProducts.length]
            : targetStore.id === 'store-forno-massa'
              ? { id: 'prod-margherita-doc', name: 'Margherita D.O.C.', price: 54.0, cat: 'cat-pizzas' }
              : { id: 'prod-poke-salmao', name: 'Poke Salmão Trufado', price: 47.9, cat: 'cat-pokes' };

        const qty = i % 3 === 0 ? 2 : 1;
        const unitPriceCents = reaisToCents(prodSpec.price);
        const deliveryType: DeliveryType = i % 6 === 0 ? 'pickup' : 'delivery';
        const paymentMethod = histPayMethods[i % histPayMethods.length];
        const status: OrderStatus =
          i % 15 === 14
            ? 'CANCELADO'
            : deliveryType === 'pickup'
              ? 'RETIRADO'
              : 'ENTREGUE';

        const applyCoupon =
          status !== 'CANCELADO' && targetStore.id === 'store-brava-burger' && i % 4 === 1;
        const couponUsed = applyCoupon
          ? i % 8 === 1
            ? {
                id: 'cp-brava-bemvindo',
                scope: 'store' as const,
                storeId: 'store-brava-burger',
                code: 'BEMVINDO15',
                title: '15% OFF no 1º pedido',
                type: 'percent' as const,
                percent: 15,
                maxDiscountCents: 2000,
                usedCount: 0,
                funding: 'store' as const,
                active: true,
                createdByUid: actorUid,
              }
            : {
                id: 'cp-brava-fretezero',
                scope: 'store' as const,
                storeId: 'store-brava-burger',
                code: 'FRETEZERO',
                title: 'Frete Grátis acima de R$ 60',
                type: 'free_shipping' as const,
                usedCount: 0,
                funding: 'store' as const,
                active: true,
                createdByUid: actorUid,
              }
          : null;

        const deliveryFeeCents =
          deliveryType === 'delivery'
            ? targetStore.id === 'store-brava-burger'
              ? 790
              : targetStore.id === 'store-forno-massa'
                ? 950
                : 890
            : 0;

        const priced = evaluateOrderPricing({
          store: targetStore,
          items: [
            {
              productId: prodSpec.id,
              categoryId: prodSpec.cat,
              name: prodSpec.name,
              quantity: qty,
              unitPriceCents,
            },
          ],
          deliveryFeeCents,
          deliveryType,
          paymentMethod,
          coupon: couponUsed,
          context: { nowMs: orderAtMs, customerOrderCount: 0 },
        });

        const snap = priced.snapshot;
        const lineTotal = centsToReais(unitPriceCents * qty);
        const courierId =
          deliveryType === 'delivery'
            ? i % 2 === 0
              ? 'demo-courier-1'
              : 'demo-courier-2'
            : undefined;
        const courierName =
          courierId === 'demo-courier-1'
            ? 'Rafael Costa'
            : courierId === 'demo-courier-2'
              ? 'Bruno Almeida'
              : undefined;

        const isSettledBatch1 =
          targetStore.id === 'store-brava-burger' &&
          deliveryType === 'delivery' &&
          status === 'ENTREGUE' &&
          courierId === 'demo-courier-1' &&
          settledBatch1Orders.length < 4;
        const isSettledBatch2 =
          targetStore.id === 'store-brava-burger' &&
          deliveryType === 'delivery' &&
          status === 'ENTREGUE' &&
          courierId === 'demo-courier-2' &&
          settledBatch2Orders.length < 4;

        if (isSettledBatch1) {
          settledBatch1Orders.push({
            id: orderId,
            payoutCents: snap.courierPayoutCents,
            cashTotalCents: paymentMethod === 'DINHEIRO' ? snap.totalCents : 0,
          });
        } else if (isSettledBatch2) {
          settledBatch2Orders.push({
            id: orderId,
            payoutCents: snap.courierPayoutCents,
            cashTotalCents: paymentMethod === 'DINHEIRO' ? snap.totalCents : 0,
          });
        }

        const payoutStatus =
          isSettledBatch1 || isSettledBatch2 ? 'paid' : 'pending';
        const payoutBatchId = isSettledBatch1
          ? 'batch-brava-1'
          : isSettledBatch2
            ? 'batch-brava-2'
            : undefined;

        const custName = histNames[i % histNames.length];
        const custPhone = `(11) 98${String(100 + i).padStart(3, '0')}-${String(4000 + i)}`;

        const orderPayload: Record<string, unknown> = {
          id: orderId,
          orderNumber: String(100 + i),
          storeId: targetStore.id,
          storeName: targetStore.name,
          storeSlug: targetStore.slug,
          storeWhatsapp: targetStore.whatsapp,
          customerId: `manual_hist_${i + 1}`,
          customerDisplayName: custName,
          status,
          statusHistory: [
            { status: 'RECEBIDO', at: orderAtMs, byUid: actorUid, byName: 'Histórico Demo' },
            { status, at: orderAtMs + 25 * 60_000, byUid: actorUid, byName: 'Histórico Demo' },
          ],
          items: [
            {
              productId: prodSpec.id,
              name: prodSpec.name,
              quantity: qty,
              unitPrice: prodSpec.price,
              addons: [],
              lineTotal,
            },
          ],
          deliveryType,
          source: 'manual',
          subtotal: centsToReais(snap.subtotalCents),
          deliveryFee: centsToReais(snap.deliveryFeeChargedCents),
          discount: centsToReais(snap.totalDiscountCents),
          total: centsToReais(snap.totalCents),
          paymentMethod,
          paymentStatus: status === 'CANCELADO' ? 'nao_pago' : 'pago',
          idempotencyKey: idempKey,
          deliverySummary:
            deliveryType === 'pickup' ? 'Retirada no balcão' : 'Consolação · São Paulo/SP',
          financialSnapshot: snap,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        if (status === 'CANCELADO') {
          orderPayload.cancelReason = 'Cancelamento de demonstração no histórico';
        }
        if (couponUsed && priced.couponOutcome?.valid) {
          orderPayload.couponCode = couponUsed.code;
        }
        if (courierId && courierName) {
          orderPayload.courierId = courierId;
          orderPayload.courierName = courierName;
          orderPayload.courierPayout = centsToReais(snap.courierPayoutCents);
          orderPayload.courierPayoutStatus = payoutStatus;
          if (payoutBatchId) orderPayload.courierPayoutBatchId = payoutBatchId;
          if ((isSettledBatch1 || isSettledBatch2) && paymentMethod === 'DINHEIRO') {
            orderPayload.cashCollectedReconciled = true;
          }
        }

        histBatch.set(doc(db, 'orders', orderId), orderPayload);
        histBatch.set(doc(db, 'orders', orderId, 'private', 'customer'), {
          orderId,
          storeId: targetStore.id,
          customerId: `manual_hist_${i + 1}`,
          customerName: custName,
          customerPhone: custPhone,
          createdAt: serverTimestamp(),
        });
        histBatch.set(doc(db, 'orderIdempotency', idempKey), {
          key: idempKey,
          orderId,
          customerId: `manual_hist_${i + 1}`,
          createdAt: serverTimestamp(),
        });
        opsCount += 3;

        if (couponUsed && priced.couponOutcome?.valid) {
          const usageId = `cu_${orderId}`;
          histBatch.set(doc(db, 'couponUsages', usageId), {
            id: usageId,
            couponId: couponUsed.id,
            storeId: targetStore.id,
            code: couponUsed.code,
            orderId,
            customerId: `manual_hist_${i + 1}`,
            customerPhone: custPhone.replace(/\D/g, ''),
            discountCents: priced.couponOutcome.discountCents,
            status: 'applied',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          opsCount += 1;
        }

        if (status !== 'CANCELADO') {
          storeTotals[targetStore.id].gmv += snap.totalCents;
          storeTotals[targetStore.id].comm += snap.platformCommissionCents;
          storeTotals[targetStore.id].sub += snap.platformCouponSubsidyCents;
          storeTotals[targetStore.id].count += 1;
        }

        if (opsCount >= 160) {
          await flushHistBatch();
        }
      }

      await flushHistBatch();

      // 7. Post-create updates: exhausted coupon counter, payout batches & commission closings
      const finalBatch = writeBatch(db);
      finalBatch.update(doc(db, 'coupons', 'cp-brava-esgotado'), {
        usedCount: 5,
        updatedAt: serverTimestamp(),
      });
      finalBatch.update(doc(db, 'coupons', 'cp-brava-bemvindo'), {
        usedCount: 6,
        updatedAt: serverTimestamp(),
      });

      if (settledBatch1Orders.length > 0) {
        const gross1 = settledBatch1Orders.reduce((s, o) => s + o.payoutCents, 0);
        const cash1 = settledBatch1Orders.reduce((s, o) => s + o.cashTotalCents, 0);
        finalBatch.set(doc(db, 'courierPayoutBatches', 'batch-brava-1'), {
          id: 'batch-brava-1',
          storeId: 'store-brava-burger',
          courierId: 'demo-courier-1',
          courierName: 'Rafael Costa',
          orderIds: settledBatch1Orders.map((o) => o.id),
          grossPayoutCents: gross1,
          cashCollectedOffsetCents: Math.min(gross1, cash1),
          netPaidCents: gross1 - Math.min(gross1, cash1),
          paymentMethod: 'PIX',
          receiptNote: 'Repasse quinzenal demonstrativo via Pix',
          paidAt: nowMs - 4 * 86_400_000,
          actorUid,
          actorName: 'Gerente Demo',
          createdAt: serverTimestamp(),
        });
      }

      if (settledBatch2Orders.length > 0) {
        const gross2 = settledBatch2Orders.reduce((s, o) => s + o.payoutCents, 0);
        const cash2 = settledBatch2Orders.reduce((s, o) => s + o.cashTotalCents, 0);
        finalBatch.set(doc(db, 'courierPayoutBatches', 'batch-brava-2'), {
          id: 'batch-brava-2',
          storeId: 'store-brava-burger',
          courierId: 'demo-courier-2',
          courierName: 'Bruno Almeida',
          orderIds: settledBatch2Orders.map((o) => o.id),
          grossPayoutCents: gross2,
          cashCollectedOffsetCents: Math.min(gross2, cash2),
          netPaidCents: gross2 - Math.min(gross2, cash2),
          paymentMethod: 'PIX',
          receiptNote: 'Acerto semanal com abatimento de pedidos em dinheiro',
          paidAt: nowMs - 86_400_000,
          actorUid,
          actorName: 'Gerente Demo',
          createdAt: serverTimestamp(),
        });
      }

      if (isMasterUser) {
        [bravaStore, fornoStore, koiStore].forEach((st) => {
          const stStats = storeTotals[st.id];
          const closingId = `${st.id}_${periodKey}`;
          finalBatch.set(doc(db, 'commissionClosings', closingId), {
            id: closingId,
            storeId: st.id,
            storeName: st.name,
            periodKey,
            grossGmvCents: stStats.gmv,
            commissionCents: stStats.comm,
            platformSubsidyCents: stStats.sub,
            netDueCents: stStats.comm - stStats.sub,
            orderCount: stStats.count,
            status: st.id === 'store-forno-massa' ? 'paid' : 'pending',
            ...(st.id === 'store-forno-massa' ? { paidAt: nowMs - 2 * 86_400_000 } : {}),
            createdByUid: actorUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        });
      }

      await finalBatch.commit();
      fase5Seeded = true;
    }
  } catch (err) {
    console.warn('Seed Fase 5 parcial:', err);
  }

  // Seed Fase 6: platformConfig/global, Pix configs, flat monthly platformInvoices, Pix demo orders & supportTickets
  let fase6Seeded = false;
  try {
    const f6Sentinel = await getDoc(doc(db, 'orders', 'ord-f6-pix-waiting'));
    if (!f6Sentinel.exists()) {
      const nowMs = Date.now();
      const nowDate = new Date(nowMs);
      const periodKey = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}`;
      const prevDate = new Date(nowDate.getFullYear(), nowDate.getMonth() - 1, 1);
      const prevPeriodKey = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
      const f6Batch = writeBatch(db);

      if (isMasterUser) {
        f6Batch.set(
          doc(db, 'platformConfig', 'global'),
          {
            ...DEFAULT_PLATFORM_GLOBAL_CONFIG,
            featuredStoreIds: ['store-brava-burger'],
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );

        // 4 Manual Flat-Monthly Platform Invoices covering paga, aberta (c/ comprovante), vencida e isenta
        f6Batch.set(doc(db, 'platformInvoices', 'inv_brava_demo_paid'), {
          id: 'inv_brava_demo_paid',
          storeId: 'store-brava-burger',
          storeName: 'Brava Burger Artesanal',
          periodKey: prevPeriodKey,
          amountCents: 3990,
          monthlyFeeCents: 3990,
          commissionCents: 0,
          fixedFeesCents: 0,
          platformSubsidyCents: 0,
          totalDueCents: 3990,
          orderCount: 42,
          priceLabel: 'Preço de fundador',
          dueDate: new Date(nowMs - 25 * DAY_MS).toISOString().slice(0, 10),
          dueAt: nowMs - 25 * DAY_MS,
          status: 'paga',
          paidAt: nowMs - 26 * DAY_MS,
          confirmedByUid: actorUid,
          confirmedByName: 'Master Demo',
          confirmationNote: 'Pix recebido extrato Bradesco',
          createdByUid: actorUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        f6Batch.set(doc(db, 'platformInvoices', 'inv_brava_demo_open'), {
          id: 'inv_brava_demo_open',
          storeId: 'store-brava-burger',
          storeName: 'Brava Burger Artesanal',
          periodKey,
          amountCents: 3990,
          monthlyFeeCents: 3990,
          commissionCents: 0,
          fixedFeesCents: 0,
          platformSubsidyCents: 0,
          totalDueCents: 3990,
          orderCount: 18,
          priceLabel: 'Preço de fundador',
          dueDate: new Date(nowMs + 5 * DAY_MS).toISOString().slice(0, 10),
          dueAt: nowMs + 5 * DAY_MS,
          status: 'aberta',
          proofNotifiedAt: nowMs - 20 * 60_000,
          createdByUid: actorUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        f6Batch.set(doc(db, 'platformInvoices', 'inv_forno_demo_trial'), {
          id: 'inv_forno_demo_trial',
          storeId: 'store-forno-massa',
          storeName: 'Forno & Massa Napoletana',
          periodKey,
          amountCents: 0,
          monthlyFeeCents: 0,
          commissionCents: 0,
          fixedFeesCents: 0,
          platformSubsidyCents: 0,
          totalDueCents: 0,
          orderCount: 9,
          priceLabel: 'Período de teste (30 dias)',
          exemptReason: 'Período de teste gratuito de 30 dias',
          dueDate: new Date(nowMs + 18 * DAY_MS).toISOString().slice(0, 10),
          dueAt: nowMs + 18 * DAY_MS,
          status: 'isenta',
          createdByUid: actorUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        f6Batch.set(doc(db, 'platformInvoices', 'inv_koi_demo_overdue'), {
          id: 'inv_koi_demo_overdue',
          storeId: 'store-koi-sushi',
          storeName: 'Koi Sushi & Poke',
          periodKey,
          amountCents: DEFAULT_MENSALIDADE_CENTAVOS,
          monthlyFeeCents: DEFAULT_MENSALIDADE_CENTAVOS,
          commissionCents: 0,
          fixedFeesCents: 0,
          platformSubsidyCents: 0,
          totalDueCents: DEFAULT_MENSALIDADE_CENTAVOS,
          orderCount: 9,
          priceLabel: 'Mensalidade padrão',
          dueDate: new Date(nowMs - 4 * DAY_MS).toISOString().slice(0, 10),
          dueAt: nowMs - 4 * DAY_MS,
          status: 'vencida',
          createdByUid: actorUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        f6Batch.set(doc(db, 'platformInvoices', 'inv_doce_vila_exempt'), {
          id: 'inv_doce_vila_exempt',
          storeId: 'store-doce-vila',
          storeName: 'Doce Vila Confeitaria',
          periodKey,
          amountCents: 0,
          monthlyFeeCents: 0,
          commissionCents: 0,
          fixedFeesCents: 0,
          platformSubsidyCents: 0,
          totalDueCents: 0,
          orderCount: 0,
          priceLabel: 'Isenção / Cortesia',
          exemptReason: 'Parceiro piloto inaugural da plataforma',
          dueDate: new Date(nowMs + 5 * DAY_MS).toISOString().slice(0, 10),
          dueAt: nowMs + 5 * DAY_MS,
          status: 'isenta',
          createdByUid: actorUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      // Ensure existing stores have Pix paymentConfig & subscription fields (no plan field, 0 commission)
      f6Batch.set(
        doc(db, 'stores', 'store-brava-burger'),
        {
          subscriptionStatus: 'active',
          commissionRate: 0,
          orderFixedFeeCents: 0,
          supportAccessConsent: true,
          paymentConfig: {
            pixEnabled: true,
            pixKeyType: 'cpf_cnpj',
            pixKey: '12345678000199',
            pixBeneficiaryName: 'BRAVA BURGER LTDA',
            pixCity: 'SAO PAULO',
            pixInstructions: 'Envie o comprovante no WhatsApp para agilizar a liberação da chapa.',
            pixWhatsappOverride: '5511998765432',
            pixExpirationMinutes: 30,
            pixTimeoutAction: 'auto_cancel',
            pixKitchenPolicy: 'release_after_confirm',
            acceptCash: true,
            acceptCardOnDelivery: true,
          },
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      // 4 Pix Manual demo orders on Brava Burger
      const pixOrdersDemo = [
        {
          id: 'ord-f6-pix-waiting',
          orderNumber: '601',
          customerName: 'Juliana Campos',
          status: 'RECEBIDO',
          paymentStatus: 'aguardando_comprovante',
          pixKitchenReleased: false,
          pixProofNotifiedAt: nowMs - 3 * 60_000,
          pixExpiresAt: nowMs + 25 * 60_000,
          subtotal: 34.9,
          deliveryFee: 7.9,
          total: 42.8,
        },
        {
          id: 'ord-f6-pix-expired',
          orderNumber: '602',
          customerName: 'Pedro Henrique',
          status: 'RECEBIDO',
          paymentStatus: 'aguardando_comprovante',
          pixKitchenReleased: false,
          pixExpiresAt: nowMs - 10 * 60_000,
          subtotal: 44.9,
          deliveryFee: 7.9,
          total: 52.8,
        },
        {
          id: 'ord-f6-pix-paid',
          orderNumber: '603',
          customerName: 'Camila Duarte',
          status: 'EM_PREPARO',
          paymentStatus: 'pago',
          pixKitchenReleased: true,
          paymentConfirmedByUid: actorUid,
          paymentConfirmedByName: 'Gerente Demo',
          paymentConfirmedAt: nowMs - 12 * 60_000,
          paymentConfirmationNote: 'E2E1234567890DEMO',
          subtotal: 69.8,
          deliveryFee: 7.9,
          total: 77.7,
        },
        {
          id: 'ord-f6-pix-unpaid',
          orderNumber: '604',
          customerName: 'Rodrigo Alves',
          status: 'CANCELADO',
          paymentStatus: 'nao_pago',
          pixKitchenReleased: false,
          cancelReason: 'Prazo Pix de 30 minutos expirado sem confirmação.',
          subtotal: 28.9,
          deliveryFee: 7.9,
          total: 36.8,
        },
      ];

      for (const po of pixOrdersDemo) {
        const subCents = reaisToCents(po.subtotal);
        const feeCents = reaisToCents(po.deliveryFee);
        const totCents = reaisToCents(po.total);
        f6Batch.set(doc(db, 'orders', po.id), {
          id: po.id,
          orderNumber: po.orderNumber,
          storeId: 'store-brava-burger',
          storeName: 'Brava Burger Artesanal',
          storeSlug: 'brava-burger',
          storeWhatsapp: '5511998765432',
          customerId: actorUid,
          customerDisplayName: po.customerName,
          status: po.status,
          statusHistory: [
            { status: 'RECEBIDO', at: nowMs - 15 * 60_000, byUid: actorUid, byName: po.customerName },
          ],
          items: [
            {
              productId: 'prod-duplo-bacon',
              name: 'Brava Duplo Cheddar',
              quantity: 1,
              unitPrice: po.subtotal,
              addons: [],
              lineTotal: po.subtotal,
            },
          ],
          deliveryType: 'delivery',
          source: 'public',
          subtotal: po.subtotal,
          deliveryFee: po.deliveryFee,
          discount: 0,
          total: po.total,
          paymentMethod: 'PIX_MANUAL',
          paymentStatus: po.paymentStatus,
          pixKitchenReleased: po.pixKitchenReleased,
          ...(po.pixProofNotifiedAt ? { pixProofNotifiedAt: po.pixProofNotifiedAt } : {}),
          ...(po.pixExpiresAt ? { pixExpiresAt: po.pixExpiresAt } : {}),
          ...(po.paymentConfirmedByUid
            ? {
                paymentConfirmedByUid: po.paymentConfirmedByUid,
                paymentConfirmedByName: po.paymentConfirmedByName,
                paymentConfirmedAt: po.paymentConfirmedAt,
                paymentConfirmationNote: po.paymentConfirmationNote,
              }
            : {}),
          ...(po.cancelReason ? { cancelReason: po.cancelReason } : {}),
          idempotencyKey: `idemp_${po.id}`,
          deliverySummary: 'Consolação · São Paulo/SP',
          financialSnapshot: {
            subtotalCents: subCents,
            discounts: [],
            totalDiscountCents: 0,
            subtotalDiscountCents: 0,
            shippingDiscountCents: 0,
            deliveryFeeOriginalCents: feeCents,
            deliveryFeeChargedCents: feeCents,
            serviceFeeCents: 0,
            totalCents: totCents,
            platformCommissionPercent: 0,
            platformFixedFeeCents: 0,
            platformCommissionCents: 0,
            platformCouponSubsidyCents: 0,
            storeCouponCostCents: 0,
            courierPayoutCents: 750,
            storeNetCents: totCents - 750,
            refundedCents: 0,
            paymentMethod: 'PIX_MANUAL',
            ...(po.paymentConfirmedByUid
              ? {
                  confirmedByUid: po.paymentConfirmedByUid,
                  confirmedByName: po.paymentConfirmedByName,
                  confirmedAt: po.paymentConfirmedAt,
                }
              : {}),
            calculatedAt: nowMs - 15 * 60_000,
          },
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        f6Batch.set(doc(db, 'orders', po.id, 'private', 'customer'), {
          orderId: po.id,
          storeId: 'store-brava-burger',
          customerId: actorUid,
          customerName: po.customerName,
          customerPhone: '(11) 99888-7766',
          createdAt: serverTimestamp(),
        });
      }

      // 2 Support Tickets
      f6Batch.set(doc(db, 'supportTickets', 'tkt-f6-demo-1'), {
        id: 'tkt-f6-demo-1',
        type: 'disputa_pedido',
        status: 'aberto',
        priority: 'alta',
        reporterUid: actorUid,
        reporterName: 'Juliana Campos',
        reporterRole: 'cliente',
        storeId: 'store-brava-burger',
        storeName: 'Brava Burger Artesanal',
        orderId: 'ord-f6-pix-waiting',
        title: 'Enviei comprovante Pix há 5 minutos',
        description: 'Realizei o pagamento via Pix copia e cola e enviei no WhatsApp da loja. Aguardando liberação para a cozinha.',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      f6Batch.set(doc(db, 'supportTickets', 'tkt-f6-demo-2'), {
        id: 'tkt-f6-demo-2',
        type: 'ocorrencia',
        status: 'resolvido',
        priority: 'baixa',
        reporterUid: actorUid,
        reporterName: 'Forno & Massa Napoletana',
        reporterRole: 'loja',
        storeId: 'store-forno-massa',
        storeName: 'Forno & Massa Napoletana',
        title: 'Dúvida sobre vencimento da mensalidade após período de teste',
        description: 'Confirmado que durante os 30 dias grátis todos os módulos ficam liberados sem cobrança.',
        resolutionNotes: 'Orientado via WhatsApp e ajustado em /painel/assinatura.',
        resolvedByUid: actorUid,
        resolvedAt: nowMs - 86_400_000,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await f6Batch.commit();
      fase6Seeded = true;
    }
  } catch (err) {
    console.warn('Seed Fase 6 parcial:', err);
  }

  return {
    storesCreated,
    staffCreated,
    couriersCreated,
    categoriesCreated,
    productsCreated,
    ordersCreated,
    citiesCreated,
    fase5Seeded,
    fase6Seeded,
  };
}

/**
 * Demo tools (seed, simulate order, demo cleanup) are automatically active in DEV/preview
 * and disabled in production builds unless VITE_ENABLE_DEMO_TOOLS="true" is explicitly set.
 */
export function isDemoToolsEnabled(): boolean {
  const env = (import.meta as unknown as { env?: Record<string, unknown> })?.env;
  if (!env) return false;
  if (String(env.VITE_ENABLE_DEMO_TOOLS || '').toLowerCase() === 'true') return true;
  if (String(env.VITE_ENABLE_DEMO_TOOLS || '').toLowerCase() === 'false') return false;
  return Boolean(env.DEV);
}

const DEMO_STORE_IDS = [
  'store-brava-burger',
  'store-forno-massa',
  'store-koi-sushi',
  'store-doce-vila',
  'store-sem-cidade',
];
const DEMO_STORE_SLUGS = [
  'brava-burger',
  'forno-e-massa',
  'koi-sushi-poke',
  'doce-vila-confeitaria',
  'emporio-sem-cidade',
];
const DEMO_TICKET_IDS = ['tkt-f6-demo-1', 'tkt-f6-demo-2'];

export interface ClearDemoResult {
  deletedDocs: number;
  storesRemoved: number;
}

/**
 * Safely deletes only seeded demo records (known demo store IDs, demo slugs, demo orders,
 * demo invoices, demo support tickets) and records an immutable audit log entry.
 */
export async function clearDemoPlatformData(
  actorUid: string,
  actorName: string
): Promise<ClearDemoResult> {
  if (!isDemoToolsEnabled()) {
    throw new Error(
      'A limpeza de dados de demonstração está desativada em produção (VITE_ENABLE_DEMO_TOOLS=false).'
    );
  }

  let deletedDocs = 0;
  let storesRemoved = 0;

  for (const storeId of DEMO_STORE_IDS) {
    const storeRef = doc(db, 'stores', storeId);
    const snap = await getDoc(storeRef);
    if (!snap.exists()) continue;

    // Delete store subcollections (categories, products, staff)
    for (const sub of ['categories', 'products', 'staff'] as const) {
      const subSnap = await getDocs(query(collection(db, 'stores', storeId, sub), limit(100)));
      if (!subSnap.empty) {
        const b = writeBatch(db);
        subSnap.docs.forEach((d) => b.delete(d.ref));
        await b.commit();
        deletedDocs += subSnap.size;
      }
    }

    // Delete demo orders, coupons, invoices linked to this demo store
    for (const colName of ['orders', 'coupons', 'platformInvoices'] as const) {
      const cSnap = await getDocs(
        query(collection(db, colName), where('storeId', '==', storeId), limit(100))
      );
      if (!cSnap.empty) {
        const b = writeBatch(db);
        cSnap.docs.forEach((d) => b.delete(d.ref));
        await b.commit();
        deletedDocs += cSnap.size;
      }
    }

    const batch = writeBatch(db);
    batch.delete(storeRef);
    batch.delete(doc(db, 'users', actorUid, 'memberships', storeId));
    await batch.commit();
    deletedDocs += 2;
    storesRemoved += 1;
  }

  const cleanupBatch = writeBatch(db);
  for (const slug of DEMO_STORE_SLUGS) {
    cleanupBatch.delete(doc(db, 'storeSlugs', slug));
    deletedDocs += 1;
  }
  for (const tid of DEMO_TICKET_IDS) {
    cleanupBatch.delete(doc(db, 'supportTickets', tid));
    deletedDocs += 1;
  }

  const auditRef = doc(collection(db, 'auditLogs'));
  cleanupBatch.set(auditRef, {
    id: auditRef.id,
    actorUid,
    actorName,
    action: 'CLEAR_DEMO_DATA',
    targetCollection: 'stores',
    targetId: DEMO_STORE_IDS.join(','),
    details: `Limpeza controlada de dados de demonstração (${storesRemoved} lojas, ${deletedDocs} registros).`,
    createdAt: serverTimestamp(),
  });
  await cleanupBatch.commit();

  return { deletedDocs, storesRemoved };
}
