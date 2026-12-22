export type UserRole =
  | 'MASTER'
  | 'DONO'
  | 'GERENTE'
  | 'ATENDENTE'
  | 'COZINHA'
  | 'ENTREGADOR'
  | 'CLIENTE';

export type StaffRole = 'DONO' | 'GERENTE' | 'ATENDENTE' | 'COZINHA';

export type StorePermissionKey =
  | 'viewOrders'
  | 'updateOrderStatus'
  | 'confirmPayments'
  | 'editMenu'
  | 'viewFinancial'
  | 'viewRevenue'
  | 'viewCosts'
  | 'manageExpenses'
  | 'closeCashRegister'
  | 'managePayouts'
  | 'exportFinancial'
  | 'manageCoupons'
  | 'manageCouriers'
  | 'editStoreTheme'
  | 'editDeliveryArea'
  | 'viewReports'
  | 'cancelOrders';

export type StorePermissions = Record<StorePermissionKey, boolean>;

export const PERMISSION_LABELS: { key: StorePermissionKey; label: string; description: string }[] = [
  { key: 'viewOrders', label: 'Ver pedidos', description: 'Visualizar fila e detalhes de pedidos da loja' },
  { key: 'updateOrderStatus', label: 'Alterar status', description: 'Aceitar, preparar e avançar pedidos' },
  { key: 'confirmPayments', label: 'Confirmar pagamentos', description: 'Confirmar Pix recebido, conciliar extrato e marcar não pago' },
  { key: 'editMenu', label: 'Editar cardápio', description: 'Criar/pausar categorias, produtos e complementos' },
  { key: 'viewFinancial', label: 'Acesso financeiro geral', description: 'Abrir o módulo financeiro e visão consolidada' },
  { key: 'viewRevenue', label: 'Ver faturamento', description: 'Visualizar vendas brutas, ticket médio e gráficos' },
  { key: 'viewCosts', label: 'Ver custos e comissões', description: 'Visualizar despesas, comissões e lucro estimado' },
  { key: 'manageExpenses', label: 'Lançar despesas/receitas', description: 'Criar, editar e baixar contas a pagar e receber' },
  { key: 'closeCashRegister', label: 'Abrir/fechar caixa', description: 'Operar abertura, sangria, suprimento e fechamento' },
  { key: 'managePayouts', label: 'Pagar entregadores', description: 'Registrar repasses e acerto de dinheiro coletado' },
  { key: 'exportFinancial', label: 'Exportar financeiro', description: 'Gerar planilhas CSV e relatórios para impressão' },
  { key: 'manageCoupons', label: 'Gerenciar cupons', description: 'Criar e desativar cupons e promoções automáticas' },
  { key: 'manageCouriers', label: 'Gerenciar entregadores', description: 'Atribuir entregadores e alternar despacho' },
  { key: 'editStoreTheme', label: 'Editar visual da loja', description: 'Personalizar cores, logo, capa e layout' },
  { key: 'editDeliveryArea', label: 'Editar área de entrega', description: 'Definir cidade sede, ponto no mapa, raio de cobertura e cidades vizinhas' },
  { key: 'viewReports', label: 'Ver relatórios', description: 'Consultar rankings, horários de pico e auditoria' },
  { key: 'cancelOrders', label: 'Cancelar / estornar pedido', description: 'Cancelar pedidos ativos e registrar estorno' },
];

export const DEFAULT_ROLE_PERMISSIONS: Record<StaffRole, StorePermissions> = {
  DONO: {
    viewOrders: true,
    updateOrderStatus: true,
    confirmPayments: true,
    editMenu: true,
    viewFinancial: true,
    viewRevenue: true,
    viewCosts: true,
    manageExpenses: true,
    closeCashRegister: true,
    managePayouts: true,
    exportFinancial: true,
    manageCoupons: true,
    manageCouriers: true,
    editStoreTheme: true,
    editDeliveryArea: true,
    viewReports: true,
    cancelOrders: true,
  },
  GERENTE: {
    viewOrders: true,
    updateOrderStatus: true,
    confirmPayments: true,
    editMenu: true,
    viewFinancial: true,
    viewRevenue: true,
    viewCosts: true,
    manageExpenses: true,
    closeCashRegister: true,
    managePayouts: true,
    exportFinancial: true,
    manageCoupons: true,
    manageCouriers: true,
    editStoreTheme: false,
    editDeliveryArea: true,
    viewReports: true,
    cancelOrders: true,
  },
  ATENDENTE: {
    viewOrders: true,
    updateOrderStatus: true,
    confirmPayments: false,
    editMenu: false,
    viewFinancial: false,
    viewRevenue: false,
    viewCosts: false,
    manageExpenses: false,
    closeCashRegister: false,
    managePayouts: false,
    exportFinancial: false,
    manageCoupons: false,
    manageCouriers: true,
    editStoreTheme: false,
    editDeliveryArea: false,
    viewReports: false,
    cancelOrders: false,
  },
  COZINHA: {
    viewOrders: true,
    updateOrderStatus: true,
    confirmPayments: false,
    editMenu: false,
    viewFinancial: false,
    viewRevenue: false,
    viewCosts: false,
    manageExpenses: false,
    closeCashRegister: false,
    managePayouts: false,
    exportFinancial: false,
    manageCoupons: false,
    manageCouriers: false,
    editStoreTheme: false,
    editDeliveryArea: false,
    viewReports: false,
    cancelOrders: false,
  },
};

// Synchronized verbatim with firebase-blueprint.json
export const VALIDATION_LIMITS = {
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  SLUG_PATTERN: /^[a-z0-9-]+$/,
  ID_MAX: 128,
  SLUG_MIN: 2,
  SLUG_MAX: 80,
  DISPLAY_NAME_MAX: 100,
  STORE_NAME_MAX: 120,
  DESCRIPTION_MAX: 400,
  PRODUCT_DESC_MAX: 500,
  CATEGORY_MAX: 60,
  CATEGORY_NAME_MAX: 80,
  PRODUCT_NAME_MAX: 120,
  PHONE_MAX: 24,
  EMAIL_MAX: 160,
  CPF_MAX: 14,
  WHATSAPP_MAX: 20,
  IMAGE_URL_MAX: 150000,
  NOTES_MAX: 400,
  ITEM_NOTES_MAX: 200,
} as const;

export type StoreThemeFont =
  | 'Plus Jakarta Sans'
  | 'DM Sans'
  | 'Manrope'
  | 'Playfair Display'
  | 'Fraunces'
  | 'Inter'
  | 'Space Grotesk';

export type StoreSectionKey =
  | 'banners'
  | 'highlights'
  | 'bestsellers'
  | 'promotions'
  | 'menu'
  | 'reviews';

export type StoreThemePresetId =
  | 'hamburgueria'
  | 'acai'
  | 'pizzaria'
  | 'minimalista'
  | 'premium_escuro'
  | 'custom';

export interface StoreTheme {
  version?: number;
  presetId?: StoreThemePresetId;
  primaryColor: string;
  secondaryColor: string;
  accentColor?: string;
  backgroundColor?: string;
  surfaceColor?: string;
  textColor?: string;
  buttonTextColor?: string;
  fontFamily: StoreThemeFont;
  headingFont?: StoreThemeFont;
  bodyFont?: StoreThemeFont;
  baseFontSize?: 'sm' | 'md' | 'lg';
  borderRadius?: 'none' | 'sm' | 'md' | 'lg' | 'full';
  shadowStyle?: 'none' | 'soft' | 'strong';
  buttonStyle: 'rounded' | 'pill' | 'sharp';
  cardStyle: 'elevated' | 'bordered' | 'minimal';
  density?: 'compact' | 'normal' | 'comfortable';
  colorMode?: 'light' | 'dark' | 'auto';
  menuLayout: 'grid' | 'list' | 'large_cards';
  showProductPhotos?: boolean;
  categoryNavStyle?: 'sticky_tabs' | 'sections';
  sectionOrder?: StoreSectionKey[];
  darkMode: boolean;
  displayName?: string;
  slogan?: string;
  welcomeMessage: string;
  aboutText?: string;
  logoUrl: string;
  faviconUrl?: string;
  bannerUrl: string;
  bannerCarousel?: string[];
  bannerCarouselUrls?: string[];
  instagramUrl?: string;
  facebookUrl?: string;
  websiteUrl?: string;
  socialLinks?: {
    instagram?: string;
    facebook?: string;
    website?: string;
  };
  badges?: string[];
  customCss?: string;
  updatedAt?: number;
}

export type PixKeyType = 'cpf_cnpj' | 'telefone' | 'email' | 'aleatoria';
export type PixKitchenReleasePolicy = 'after_payment' | 'immediate_pending';
export type PixTimeoutAction = 'auto_cancel' | 'flag_only';

export interface StorePaymentConfig {
  pixEnabled: boolean;
  pixKeyType?: PixKeyType;
  pixKey?: string;
  pixBeneficiaryName?: string;
  pixCity?: string;
  pixExpirationMinutes: number;
  pixTimeoutAction: PixTimeoutAction;
  pixKitchenPolicy: PixKitchenReleasePolicy;
  acceptCash: boolean;
  acceptCardOnDelivery: boolean;
}

export type StoreSubscriptionStatus =
  | 'active'
  | 'trial'
  | 'grace_period'
  | 'blocked'
  | 'exempt';

export interface StoreSubscriptionConditions {
  trialDays?: number;
  trialEndsAt?: number;
  billingStartDate?: string; // YYYY-MM-DD
  billingDay?: number; // 1..28
  customPriceCents?: number; // ex.: 3990 (preço de fundador)
  customPriceLabel?: string; // ex.: "Preço de fundador"
  customPriceMonths?: number; // quantidade de meses (opcional; vazio/0 = permanente)
  customPriceEndsAt?: number; // timestamp ms de término do preço personalizado
  isExempt?: boolean;
  exemptReason?: string;
  exemptUntil?: number;
  churnedAt?: number;
}

export interface KitchenConfig {
  hidePrices: boolean;
  hideCustomerInfo: boolean;
  showOrderType?: boolean;
  stationFilter: string;
  stationMap?: Record<string, string>; // categoryId -> station name
  kdsWarnMinutes?: number;
  kdsDangerMinutes?: number;
  kdsSoundEnabled?: boolean;
  kdsSoundVolume?: number;
}

export type DeliveryMode = 'neighborhood' | 'radius' | 'distance_tiers';
export type DistanceCalculationMode = 'straight_line' | 'route';
export type PlatformCityStatus = 'ATIVA' | 'EM_BREVE' | 'INATIVA';

export interface PlatformCity {
  /** Official 7-digit IBGE municipality code (same as document ID in `cities/{cityId}`) */
  id: string;
  cityId: string;
  name: string;
  state: string;
  status: PlatformCityStatus;
  lat: number;
  lng: number;
  /** Maximum delivery radius (km) allowed for stores operating in this city */
  maxRadiusKm: number;
  timezone: string;
  launchDate?: string; // YYYY-MM-DD
  comingSoonMessage?: string;
  comingSoonImageUrl?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  updatedByUid?: string;
}

export interface NeighborhoodRule {
  id: string;
  neighborhood: string;
  fee: number;
  active: boolean;
}

export interface DistanceTierRule {
  id: string;
  upToKm: number;
  fee: number;
}

export interface DeliveryConfig {
  mode: DeliveryMode;
  maxRadiusKm: number;
  neighborhoods: NeighborhoodRule[];
  distanceTiers: DistanceTierRule[];
  pickupEnabled: boolean;
}

export type DayKey = 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat';

export interface OperatingHourSlot {
  open: string;
  close: string;
  closed?: boolean;
}

export type CourierMode = 'own_only' | 'platform_only' | 'both_own_first';
export type DeliveryConfirmMode = 'code' | 'photo' | 'none';
export type CourierPayoutMode = 'fixed' | 'per_km' | 'tiers';

export interface Store {
  id: string;
  slug: string;
  name: string;
  description?: string;
  category: string;
  status: 'active' | 'pending' | 'suspended' | 'blocked';
  isOpen: boolean;
  subscriptionStatus?: StoreSubscriptionStatus;
  subscription?: StoreSubscriptionConditions;
  trialEndsAt?: number;
  delinquentSince?: number;
  overdueDays?: number;
  billingDay?: number;
  supportAccessConsent?: boolean;
  /** Mantido como 0 para compatibilidade com snapshot financeiro da Fase 5; não cobrado nem exibido ao lojista. */
  commissionRate?: number;
  ownerId: string;
  whatsapp: string;
  whatsappMessageTemplate?: string;
  dispatchMode: 'auto' | 'manual';
  dispatchTriggerStatus?: 'confirmed' | 'ready';
  courierMode?: CourierMode;
  offerTimeoutSeconds?: number;
  maxDispatchLoops?: number;
  requireCourierAccept?: boolean;
  deliveryConfirmMode?: DeliveryConfirmMode;
  courierPayoutMode?: CourierPayoutMode;
  courierFixedFee?: number;
  courierBaseFee?: number;
  courierPerKmFee?: number;
  courierPayoutTiers?: DistanceTierRule[];
  courierWhatsappTemplate?: string;
  autoOpenCourierWhatsapp?: boolean;
  deliveryFeeBase?: number;
  minOrderValue?: number;
  estimatedTimeMin?: number;
  estimatedTimeMax?: number;
  allowScheduledOrders?: boolean;
  nextOrderNumber?: number;
  rating?: number;
  reviewCount?: number;
  city?: string;
  state?: string;
  cityId?: string;
  servedCityIds?: string[];
  address?: string;
  lat?: number;
  lng?: number;
  /** Explicit store delivery radius in km (synced with deliveryConfig.maxRadiusKm) */
  radiusKm?: number;
  /** Distance calculation mode: straight-line Haversine (default) or route when available */
  distanceMode?: DistanceCalculationMode;
  /** Cached ceiling enforced by Master city/global config (0.5..50 km) */
  maxAllowedRadiusKm?: number;
  /** Timestamp (ms) when legacy store was migrated to explicit radiusKm */
  radiusMigratedAt?: number;
  deliveryConfig?: DeliveryConfig;
  kitchenConfig?: KitchenConfig;
  paymentConfig?: StorePaymentConfig;
  theme?: StoreTheme;
  themeDraft?: StoreTheme;
  operatingHours?: Record<string, OperatingHourSlot>;
  whatsappStatusTemplates?: Partial<Record<'CONFIRMADO' | 'PRONTO' | 'SAIU_PARA_ENTREGA', string>>;
  scheduledWakeMinutes?: number;
  autoPrintOnAccept?: boolean;
  customAlertSoundUrl?: string;
  allowCustomerCancel?: boolean;
  serviceFeeCents?: number;
  orderFixedFeeCents?: number;
  rainModeActive?: boolean;
  courierRainBonusCents?: number;
  courierPeakBonusCents?: number;
  peakHoursStart?: string;
  peakHoursEnd?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlatformDispatchConfig {
  id: 'dispatch';
  keepQueueOnRefusal: boolean;
  defaultOfferTimeoutSeconds: number;
  maxDispatchLoops: number;
  heartbeatTimeoutSeconds: number;
  updatedAt?: unknown;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  photoURL?: string;
  role: UserRole;
  activeStoreId?: string;
  preferredCityId?: string;
  preferredCity?: string;
  preferredState?: string;
  lgpdConsentAt?: unknown;
  termsAcceptedVersion?: string;
  privacyAcceptedVersion?: string;
  cookiesAnalyticsAccepted?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserPrivateInfo {
  uid: string;
  email?: string;
  phone?: string;
  cpf?: string;
  lgpdAccepted: boolean;
  termsAcceptedVersion?: string;
  privacyAcceptedVersion?: string;
  cookiesAnalyticsAccepted?: boolean;
  updatedAt?: unknown;
}

export interface CustomerAddress {
  id: string;
  uid: string;
  label: string;
  cep: string;
  street: string;
  number: string;
  complement?: string;
  neighborhood: string;
  city: string;
  state: string;
  cityId?: string;
  reference?: string;
  lat?: number;
  lng?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserMembership {
  storeId: string;
  storeName: string;
  storeSlug: string;
  role: StaffRole;
  active: boolean;
  updatedAt?: unknown;
}

export interface StoreStaff {
  uid: string;
  storeId: string;
  name: string;
  phone: string;
  email?: string;
  role: StaffRole;
  permissions: StorePermissions;
  inviteId?: string;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StaffInvite {
  id: string;
  storeId: string;
  storeName: string;
  storeSlug: string;
  name: string;
  phone: string;
  email?: string;
  role: StaffRole;
  permissions: StorePermissions;
  status: 'pending' | 'claimed' | 'revoked';
  claimedByUid?: string;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type CourierRegistrationStatus = 'PENDENTE' | 'APROVADO' | 'REPROVADO' | 'BLOQUEADO';
export type CourierOperationalStatus = 'OFFLINE' | 'ONLINE_LIVRE' | 'OFERTA_PENDENTE' | 'EM_ENTREGA';

export interface Courier {
  uid: string;
  name: string;
  phone: string;
  vehicleType: 'moto' | 'bicicleta' | 'carro';
  vehiclePlate?: string;
  photoUrl?: string;
  affiliationType: 'platform' | 'store';
  storeId?: string;
  storeName?: string;
  status: CourierOperationalStatus;
  onlineSince?: number;
  queueSince?: number;
  lastHeartbeatAt?: number;
  currentOrderId?: string;
  currentOfferId?: string;
  lat?: number;
  lng?: number;
  lastGpsAt?: number;
  approved: boolean;
  registrationStatus?: CourierRegistrationStatus;
  rejectionReason?: string;
  ratingAvg?: number;
  ratingCount?: number;
  completedDeliveries?: number;
  totalRefusals?: number;
  totalExpirations?: number;
  lgpdAccepted?: boolean;
  lgpdAcceptedAt?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CourierPrivateInfo {
  uid: string;
  pixKey?: string;
  documentNumber?: string;
  lgpdAccepted: boolean;
  lgpdAcceptedAt?: number;
  updatedAt?: unknown;
}

export interface CourierQueueEntry {
  uid: string;
  affiliationType: 'platform' | 'store';
  storeId?: string;
  registrationStatus: CourierRegistrationStatus;
  status: CourierOperationalStatus;
  queueSince: number;
  lastHeartbeatAt: number;
  updatedAt?: unknown;
}

export type DeliveryStage =
  | 'A_CAMINHO_LOJA'
  | 'CHEGUEI_LOJA'
  | 'COLETEI'
  | 'A_CAMINHO_CLIENTE'
  | 'CHEGUEI_CLIENTE'
  | 'ENTREGUE';

export type DispatchStatus =
  | 'AGUARDANDO'
  | 'BUSCANDO'
  | 'OFERTA_ENVIADA'
  | 'ATRIBUIDO'
  | 'SEM_ENTREGADOR'
  | 'MANUAL';

export type DispatchOfferStatus = 'PENDENTE' | 'ACEITA' | 'RECUSADA' | 'EXPIRADA' | 'CANCELADA';

export interface DispatchOffer {
  id: string;
  orderId: string;
  orderNumber: string;
  storeId: string;
  storeName: string;
  storeNeighborhood?: string;
  courierId: string;
  courierName: string;
  affiliationMode: 'store' | 'platform';
  status: DispatchOfferStatus;
  round: number;
  payoutAmount: number;
  distanceKm?: number;
  deliveryNeighborhood: string;
  paymentMethod: PaymentMethod;
  amountToCollect: number;
  expiresAt: number;
  respondedAt?: number;
  reason?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type DispatchLogEvent =
  | 'DISPATCH_STARTED'
  | 'OFFER_SENT'
  | 'OFFER_ACCEPTED'
  | 'OFFER_REFUSED'
  | 'OFFER_EXPIRED'
  | 'MANUAL_ASSIGN'
  | 'MANUAL_REASSIGN'
  | 'NO_COURIER_FOUND'
  | 'COURIER_OFFLINE_DURING_DELIVERY'
  | 'INCIDENT_REPORTED'
  | 'DELIVERY_STAGE'
  | 'ORDER_WAITING_QUEUE';

export interface DispatchLog {
  id: string;
  orderId: string;
  orderNumber: string;
  storeId: string;
  courierId?: string;
  courierName?: string;
  offerId?: string;
  event: DispatchLogEvent;
  actorUid?: string;
  actorName?: string;
  reason?: string;
  details?: string;
  createdAt?: unknown;
}

export interface CourierRating {
  id: string;
  orderId: string;
  storeId: string;
  courierId: string;
  customerId: string;
  stars: number;
  comment?: string;
  createdAt?: unknown;
}

export interface CategorySchedule {
  enabled: boolean;
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  days?: DayKey[];
}

export interface Category {
  id: string;
  storeId: string;
  name: string;
  sortOrder: number;
  active: boolean;
  schedule?: CategorySchedule;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProductVariation {
  id: string;
  name: string;
  price: number;
}

export interface ProductAddonOption {
  id: string;
  name: string;
  price: number;
}

export interface ProductAddonGroup {
  id: string;
  name: string;
  required: boolean;
  min: number;
  max: number;
  options: ProductAddonOption[];
}

export interface Product {
  id: string;
  storeId: string;
  categoryId: string;
  name: string;
  description?: string;
  price: number;
  promoPrice?: number;
  prepTimeMinutes?: number;
  imageUrl?: string;
  available: boolean;
  stockEnabled?: boolean;
  stockCount?: number;
  variations?: ProductVariation[];
  addonGroups?: ProductAddonGroup[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CartItemAddonSelection {
  groupId: string;
  groupName: string;
  optionId: string;
  optionName: string;
  price: number;
}

export interface CartItem {
  cartItemId: string;
  productId: string;
  name: string;
  imageUrl?: string;
  basePrice: number;
  variationId?: string;
  variationName?: string;
  addons: CartItemAddonSelection[];
  quantity: number;
  unitPrice: number;
  notes?: string;
}

export type OrderStatus =
  | 'RECEBIDO'
  | 'CONFIRMADO'
  | 'EM_PREPARO'
  | 'PRONTO'
  | 'SAIU_PARA_ENTREGA'
  | 'ENTREGUE'
  | 'RETIRADO'
  | 'CANCELADO';

export type DeliveryType = 'delivery' | 'pickup';
export type PaymentMethod = 'PIX_MANUAL' | 'DINHEIRO' | 'CARTAO_NA_ENTREGA';
export type PaymentStatus = 'pending' | 'aguardando_comprovante' | 'pago' | 'nao_pago' | 'estornado';

export interface OrderItemAddon {
  groupName: string;
  optionName: string;
  price: number;
}

export interface OrderItem {
  productId: string;
  categoryId?: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  variationName?: string;
  addons: OrderItemAddon[];
  notes?: string;
}

export interface OrderStatusHistoryEntry {
  status: OrderStatus;
  at: number;
  by?: string;
  byUid?: string;
  byName?: string;
  reason?: string;
}

export interface OrderAddressSnapshot {
  cep: string;
  street: string;
  number: string;
  complement?: string;
  neighborhood: string;
  city: string;
  state: string;
  cityId?: string;
  reference?: string;
  lat?: number;
  lng?: number;
}

export interface CourierIncident {
  type: string;
  notes?: string;
  at: number;
  courierId: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  storeId: string;
  storeName: string;
  storeSlug: string;
  storeWhatsapp: string;
  customerId: string;
  customerDisplayName: string;
  customerPhoneHash?: string;
  status: OrderStatus;
  statusHistory: OrderStatusHistoryEntry[];
  items: OrderItem[];
  deliveryType: DeliveryType;
  scheduledFor?: string;
  estimatedMinutes?: number;
  estimatedReadyAt?: number;
  cancelReason?: string;
  kdsItemDone?: Record<string, boolean>;
  source?: 'web' | 'manual';
  subtotal: number;
  deliveryFee: number;
  discount: number;
  total: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  pixExpiresAt?: number;
  pixProofNotifiedAt?: number;
  pixKitchenReleased?: boolean;
  paymentConfirmedByUid?: string;
  paymentConfirmedByName?: string;
  paymentConfirmedAt?: number;
  paymentConfirmationNote?: string;
  paymentReconciled?: boolean;
  paymentReconciledAt?: number;
  paymentReconciledByUid?: string;
  changeFor?: number;
  couponCode?: string;
  idempotencyKey: string;
  courierId?: string;
  courierName?: string;
  courierPhone?: string;
  courierVehicle?: string;
  courierPlate?: string;
  courierPhotoUrl?: string;
  courierLat?: number;
  courierLng?: number;
  courierLocationUpdatedAt?: number;
  courierPayout?: number;
  courierPayoutStatus?: 'pending' | 'paid';
  dispatchStatus?: DispatchStatus;
  deliveryStage?: DeliveryStage;
  currentOfferId?: string;
  triedCourierIds?: string[];
  dispatchRound?: number;
  confirmationCode?: string;
  proofPhotoUrl?: string;
  courierIncident?: CourierIncident;
  courierOfflineAlert?: boolean;
  deliverySummary?: string;
  notes?: string;
  financialSnapshot?: OrderFinancialSnapshot;
  refunds?: OrderRefund[];
  cashCollectedReconciled?: boolean;
  courierPayoutBatchId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrderPrivateCustomer {
  orderId: string;
  storeId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  address?: OrderAddressSnapshot;
  createdAt?: unknown;
}

export interface GuestSession {
  name: string;
  phone: string;
  lgpdAccepted: boolean;
}

export interface AuditLog {
  id: string;
  actorUid: string;
  actorName?: string;
  action: string;
  targetCollection: string;
  targetId: string;
  storeId?: string;
  details?: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  reason?: string;
  createdAt?: unknown;
}

// =========================================================================
// FASE 5: CUPONS, PROMOÇÕES AUTOMÁTICAS, FINANCEIRO E PLANOS
// =========================================================================

export type CouponScope = 'store' | 'platform';
export type CouponType = 'percent' | 'fixed' | 'free_shipping' | 'shipping_discount';
export type CouponFunding = 'store' | 'platform' | 'split';

export interface Coupon {
  id: string;
  scope: CouponScope;
  storeId: string; // 'platform' when scope === 'platform', or specific storeId
  participatingStoreIds?: string[];
  code: string;
  title: string;
  description?: string;
  type: CouponType;
  valueCents?: number;
  percent?: number;
  maxDiscountCents?: number;
  minOrderCents?: number;
  startsAt?: number;
  endsAt?: number;
  daysOfWeek?: DayKey[];
  timeWindowStart?: string; // HH:mm
  timeWindowEnd?: string; // HH:mm
  usageLimitTotal?: number;
  usageLimitPerCustomer?: number;
  usedCount: number;
  firstOrderOnly?: boolean;
  newCustomersOnly?: boolean;
  allowedPhones?: string[];
  deliveryTypes?: DeliveryType[];
  allowedPaymentMethods?: PaymentMethod[];
  eligibleCategoryIds?: string[];
  eligibleProductIds?: string[];
  excludePromoItems?: boolean;
  funding: CouponFunding;
  platformSplitPercent?: number; // 0..100 share paid by platform when funding === 'split'
  restoreUsageOnCancel?: boolean;
  active: boolean;
  deletedAt?: number;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type AutoPromotionType =
  | 'day_time_percent'
  | 'min_cart_percent'
  | 'bogo'
  | 'free_shipping_over'
  | 'first_order_percent';

export interface AutoPromotion {
  id: string;
  storeId: string;
  title: string;
  description?: string;
  type: AutoPromotionType;
  percent?: number;
  minOrderCents?: number;
  bogoProductId?: string;
  bogoCategoryId?: string;
  daysOfWeek?: DayKey[];
  timeWindowStart?: string;
  timeWindowEnd?: string;
  startsAt?: number;
  endsAt?: number;
  active: boolean;
  deletedAt?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CouponUsageRecord {
  id: string;
  couponId: string;
  storeId: string;
  code: string;
  orderId: string;
  customerId: string;
  customerPhone: string;
  discountCents: number;
  status: 'applied' | 'restored';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DiscountBreakdownItem {
  origin: 'coupon' | 'auto_promo';
  id: string;
  label: string;
  code?: string;
  amountCents: number;
  target: 'subtotal' | 'shipping';
  fundedBy: CouponFunding;
  storeCostCents: number;
  platformCostCents: number;
}

export interface OrderFinancialSnapshot {
  subtotalCents: number;
  discounts: DiscountBreakdownItem[];
  totalDiscountCents: number;
  subtotalDiscountCents: number;
  shippingDiscountCents: number;
  deliveryFeeOriginalCents: number;
  deliveryFeeChargedCents: number;
  serviceFeeCents: number;
  totalCents: number;
  platformCommissionPercent: number;
  platformFixedFeeCents: number;
  platformCommissionCents: number;
  platformCouponSubsidyCents: number;
  storeCouponCostCents: number;
  courierPayoutCents: number;
  storeNetCents: number;
  refundedCents: number;
  paymentMethod?: PaymentMethod;
  confirmedByUid?: string;
  confirmedByName?: string;
  confirmedAt?: number;
  transactionNote?: string;
  calculatedAt: number;
}

export interface OrderRefund {
  id: string;
  orderId: string;
  type: 'total' | 'partial';
  amountCents: number;
  reason: string;
  restoreCouponUsage: boolean;
  actorUid: string;
  actorName: string;
  createdAt: number;
}

export type FinancialEntryType = 'receivable' | 'payable';
export type FinancialEntrySource =
  | 'order_online'
  | 'order_cod'
  | 'manual'
  | 'refund'
  | 'courier_payout'
  | 'commission';
export type FinancialEntryStatus = 'pending' | 'reconcile' | 'paid' | 'cancelled';

export interface FinancialEntry {
  id: string;
  storeId: string;
  type: FinancialEntryType;
  source: FinancialEntrySource;
  categoryId: string;
  categoryName: string;
  description: string;
  amountCents: number;
  dueDate: string; // YYYY-MM-DD
  paidAt?: number;
  status: FinancialEntryStatus;
  recurrence?: 'none' | 'weekly' | 'monthly';
  paymentMethod?: string;
  orderId?: string;
  courierId?: string;
  attachmentUrl?: string;
  notes?: string;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ExpenseCategory {
  id: string;
  storeId: string;
  name: string;
  type: FinancialEntryType;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CashMovement {
  id: string;
  type: 'sangria' | 'suprimento';
  amountCents: number;
  reason: string;
  actorUid: string;
  actorName: string;
  at: number;
}

export interface CashRegisterSession {
  id: string;
  storeId: string;
  operatorUid: string;
  operatorName: string;
  status: 'open' | 'closed';
  openedAt: number;
  closedAt?: number;
  openingBalanceCents: number;
  movements: CashMovement[];
  expectedByMethodCents?: Record<string, number>;
  countedByMethodCents?: Record<string, number>;
  expectedTotalCents?: number;
  countedTotalCents?: number;
  differenceCents?: number;
  closingNotes?: string;
  closedByUid?: string;
  closedByName?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CourierPayoutBatch {
  id: string;
  storeId: string;
  courierId: string;
  courierName: string;
  orderIds: string[];
  grossPayoutCents: number;
  cashCollectedOffsetCents: number;
  netPaidCents: number;
  paymentMethod: string;
  receiptNote?: string;
  paidAt: number;
  actorUid: string;
  actorName: string;
  createdAt?: unknown;
}

export interface CommissionClosing {
  id: string;
  storeId: string;
  storeName: string;
  periodKey: string; // YYYY-MM
  grossGmvCents: number;
  commissionCents: number;
  platformSubsidyCents: number;
  netDueCents: number;
  orderCount: number;
  status: 'pending' | 'paid';
  paidAt?: number;
  notes?: string;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

// =========================================================================
// COBRANÇA ÚNICA MENSAL, FATURAS PIX MANUAL, CONFIG GLOBAL MASTER E SUPORTE
// =========================================================================

export type PlatformInvoiceStatus = 'aberta' | 'paga' | 'vencida' | 'isenta';

export interface PlatformInvoice {
  id: string;
  storeId: string;
  storeName: string;
  periodKey: string; // YYYY-MM
  amountCents: number;
  monthlyFeeCents: number;
  /** Mantidos em 0 para compatibilidade retroativa com relatórios/snapshots anteriores. */
  commissionCents: number;
  fixedFeesCents: number;
  platformSubsidyCents: number;
  totalDueCents: number;
  orderCount: number;
  priceLabel?: string;
  exemptReason?: string;
  dueDate: string; // YYYY-MM-DD
  dueAt: number;
  status: PlatformInvoiceStatus;
  proofNotifiedAt?: number;
  paidAt?: number;
  confirmedByUid?: string;
  confirmedByName?: string;
  confirmationNote?: string;
  notes?: string;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MarketplaceBanner {
  id: string;
  title: string;
  subtitle?: string;
  imageUrl: string;
  linkUrl?: string;
  cityId?: string;
  active: boolean;
  sortOrder: number;
}

export interface PlatformGlobalConfig {
  id: 'global';
  /** Mensalidade única padrão em centavos (padrão: 5990 = R$ 59,90). */
  mensalidadeCentavos: number;
  /** Período de teste gratuito padrão para novas lojas (padrão: 30 dias). */
  defaultTrialDays: number;
  platformPixKeyType: PixKeyType;
  platformPixKey: string;
  platformPixBeneficiary: string;
  platformPixCity: string;
  platformWhatsapp: string;
  /** Mantidos como 0 para compatibilidade (sem comissão por pedido). */
  defaultCommissionPercent: number;
  defaultOrderFixedFeeCents: number;
  defaultOfferTimeoutSeconds: number;
  maxDispatchLoops: number;
  heartbeatTimeoutSeconds: number;
  delinquencyNotifyBeforeDays: number;
  delinquencyGraceDays: number;
  delinquencyBlockDays: number;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  featureFlags: {
    enableMarketplaceBanners: boolean;
    enableAutoPromotions: boolean;
    enableCustomerWallet: boolean;
    enableSupportDisputes: boolean;
    enableAppCheckEnforcement: boolean;
  };
  legalTermsVersion: string;
  termsOfUseText: string;
  privacyPolicyText: string;
  marketplaceBanners: MarketplaceBanner[];
  featuredStoreIds: string[];
  marketplaceCategories: string[];
  marketplaceDefaultSort: 'featured' | 'rating' | 'fastest' | 'lowest_fee';
  servedCities: string[];
  /** Official 7-digit IBGE codes for cities officially active/released in the marketplace. */
  activeCityIds?: string[];
  /** Default maximum radius (km) suggested/applied to new cities (default: 15 km). */
  defaultStoreRadiusKm?: number;
  /** Hard global ceiling for any store delivery radius (default: 30 km, max 50 km). */
  absoluteMaxRadiusKm?: number;
  /** Whether a store's radius may extend into adjacent active cities beyond its base city limits. */
  allowRadiusBeyondCityLimits?: boolean;
  updatedAt?: unknown;
}

export interface CityInterestLead {
  id: string;
  cityId: string;
  city: string;
  state: string;
  name: string;
  contact: string;
  lgpdConsent: boolean;
  uid?: string;
  optedOut?: boolean;
  notifiedAt?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type SupportTicketType =
  | 'ocorrencia'
  | 'denuncia'
  | 'avaliacao_suspeita'
  | 'disputa'
  | 'suporte_loja';

export type SupportTicketStatus = 'aberto' | 'em_analise' | 'resolvido' | 'arquivado';

export interface SupportTicket {
  id: string;
  type: SupportTicketType;
  status: SupportTicketStatus;
  priority: 'baixa' | 'media' | 'alta';
  reporterUid: string;
  reporterName: string;
  reporterRole: string;
  storeId?: string;
  storeName?: string;
  orderId?: string;
  courierId?: string;
  title: string;
  description: string;
  resolutionNotes?: string;
  assignedToUid?: string;
  resolvedByUid?: string;
  resolvedAt?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type MasterAdminRole = 'administrador' | 'financeiro' | 'suporte';

export interface MasterAdminPermissions {
  manageStores: boolean;
  managePlansAndBilling: boolean;
  manageMarketplace: boolean;
  manageSupport: boolean;
  manageGlobalConfig: boolean;
  manageMasterTeam: boolean;
  viewAudit: boolean;
}

export interface MasterAdminMember {
  uid: string;
  name: string;
  email: string;
  role: MasterAdminRole;
  permissions: MasterAdminPermissions;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SupportAccessLog {
  id: string;
  masterUid: string;
  masterName: string;
  storeId: string;
  storeName: string;
  reason: string;
  consentGranted: boolean;
  startedAt: number;
  createdAt?: unknown;
}


