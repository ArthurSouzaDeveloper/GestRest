export type Role = 'SUPERADMIN' | 'ADMIN' | 'MANAGER' | 'WAITER' | 'JUICER' | 'COOK' | 'CASHIER' | 'MOTOBOY';

export interface RestaurantRef {
  id: string;
  slug: string;
  name: string;
}
export type Station = 'KITCHEN' | 'JUICE_BAR' | 'NONE';
export type TableStatus =
  | 'FREE'
  | 'OCCUPIED'
  | 'IN_PRODUCTION'
  | 'READY_FOR_PAYMENT'
  | 'CLOSED';
export type OrderStatus =
  | 'PENDING'
  | 'OPEN'
  | 'IN_PRODUCTION'
  | 'READY_FOR_PAYMENT'
  | 'PAID'
  | 'CANCELLED';
// DINE_IN = comanda de mesa (garçom). DELIVERY/PICKUP vêm do site público de pedidos.
export type OrderType = 'DINE_IN' | 'DELIVERY' | 'PICKUP';
export type ProductionStatus = 'WAITING' | 'PREPARING' | 'DONE' | 'CANCELLED';
export type PaymentMethod = 'PIX' | 'CASH' | 'CREDIT' | 'DEBIT' | 'MEAL_VOUCHER';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  active?: boolean;
  restaurant?: RestaurantRef | null;
}

export interface RestaurantSummary {
  id: string;
  name: string;
  slug: string;
  active: boolean;
  financePasswordSet: boolean;
  createdAt: string;
  counts: { users: number; orders: number; products: number };
}

export interface Category {
  id: string;
  name: string;
  station: Station;
  sortOrder: number;
}

export interface Product {
  id: string;
  name: string;
  description?: string;
  price: number;
  avgPrepMin: number;
  available: boolean;
  categoryId: string;
  category?: Category;
  /** Montável (Monte o Seu): exige escolher 1 adicional BASE, que carrega o preço. */
  isCustom?: boolean;
  /** Destaque ligado pelo dono: aparece no topo da própria categoria, com selo "Destaque". */
  featured?: boolean;
  /** Insumos em falta que deixam o produto fora do cardápio (ex.: ["Laranja"]). */
  soldOutIngredients?: string[];
  /** Insumos "dá pra tirar" em falta: o produto sai sem eles (ex.: ["Milho"]). */
  missingIngredients?: string[];
}

export interface Additional {
  id: string;
  name: string;
  price: number;
  active: boolean;
  categoryId?: string;
  kind?: 'ADDON' | 'BASE';
  soldOutIngredients?: string[];
}

/** Insumo (ex.: Laranja) que vários produtos/sabores levam. Em falta, todos saem do cardápio. */
export interface Ingredient {
  id: string;
  name: string;
  inStock: boolean;
  /** Essenciais: em falta, o produto sai do cardápio. */
  productIds: string[];
  /** "Dá pra tirar": em falta, o produto continua, só que sem o insumo. */
  optionalProductIds: string[];
  additionalIds: string[];
}

export interface TableComandaSummary {
  id: string;
  number: number;
  status: OrderStatus;
  openedAt: string;
  peopleCount: number;
  customer: { name: string } | null;
}

export interface RestaurantTable {
  id: string;
  number: number;
  status: TableStatus;
  seats: number;
  orders?: TableComandaSummary[];
}

export interface DeliveryZone {
  id: string;
  name: string;
  fee: number;
  active: boolean;
}

export type DeliveryPricingMode = 'ZONE' | 'DISTANCE_BANDS';

export interface DeliveryDistanceBand {
  id: string;
  maxDistanceKm: number;
  fee: number;
  active: boolean;
}

export interface DeliveryPricingSettings {
  mode: DeliveryPricingMode;
  originAddress: string | null;
  originLat: number | null;
  originLng: number | null;
}

export interface DeliveryQuote {
  fee: number;
  distanceKm: number;
}

export interface BrandingSettings {
  brandColor: string | null;
  logoUrl: string | null;
}

export interface PlaceSuggestion {
  placeId: string;
  description: string;
}

export interface PlaceDetails {
  lat: number;
  lng: number;
  formattedAddress: string;
}

export interface OrderItemAdditional {
  id: string;
  name: string;
  price: number;
}

export interface OrderItem {
  id: string;
  productId: string;
  quantity: number;
  unitPrice: number;
  notes?: string;
  /** Combo de frutas do "Monte o Seu" (ex.: "Abacaxi + Morango") — presente só quando o item combina mais de 1 fruta. */
  comboLabel?: string | null;
  /** Insumos que estavam em falta quando foi pedido (o item sai sem eles). */
  removedIngredients?: string[];
  station: Station;
  status: ProductionStatus;
  product: Product;
  additionals: OrderItemAdditional[];
}

export interface OrderTotals {
  subtotal: number;
  serviceFee: number;
  discount: number;
  deliveryFee: number;
  total: number;
  paid: number;
  remaining: number;
}

export interface Order {
  id: string;
  number: number;
  orderType: OrderType;
  // Pedido online (DELIVERY/PICKUP) não tem mesa nem garçom.
  tableId?: string;
  table?: RestaurantTable;
  waiter?: { id: string; name: string };
  status: OrderStatus;
  peopleCount: number;
  notes?: string;
  discount: number;
  serviceRate: number;
  version: number;
  openedAt: string;
  customer?: { id: string; name: string; phone?: string };
  items: OrderItem[];
  totals: OrderTotals;
  // Campos de delivery/retirada — só preenchidos quando orderType != 'DINE_IN'.
  deliveryZoneId?: string;
  deliveryZone?: DeliveryZone | null;
  deliveryFee: number;
  /** Pedido dividido: número do pedido anterior que já pagou a taxa de entrega (este saiu isento). */
  deliveryFeeWaivedByOrderNumber?: number | null;
  deliveryStreet?: string;
  deliveryNumber?: string;
  deliveryCep?: string;
  deliveryComplement?: string;
  declaredPaymentMethod?: PaymentMethod;
  changeFor?: number | null;
  acceptedAt?: string | null;
  /** Previsão travada no momento da confirmação (site público) — cálculo em eta.service.ts. */
  estimatedReadyAt?: string | null;
  /** Preenchido pela rotina noturna (2h da manhã) pra pedidos online esquecidos de um dia pro
   * outro — some das telas normais, só aparece na aba "Histórico". */
  archivedAt?: string | null;
}

export type EtaMode = 'AUTO' | 'MANUAL';

export interface EtaEstimate {
  minutes: number;
  activeOrders: number;
  mode: EtaMode;
}

export interface EtaSettings {
  mode: EtaMode;
  pickupMinutes: number | null;
  deliveryMinutes: number | null;
}

/** null = desligado; N = fecha sozinho uma retirada "Pronto" depois de N minutos sem clique. */
export interface AutoDeliverPickupSettings {
  minutes: number | null;
}

export interface AutoCompleteSettings {
  marginMinutes: number | null;
}

export interface ProductionTicket {
  id: string;
  orderId: string;
  tableNumber: number | null;
  orderType: OrderType;
  orderNumber: number;
  customerName: string | null;
  productName: string;
  category: string;
  avgPrepMin: number;
  quantity: number;
  notes?: string;
  additionals: string[];
  removedIngredients?: string[];
  status: ProductionStatus;
  createdAt: string;
  waitingMin: number;
  critical: boolean;
}

export interface DashboardSummary {
  tables: { free: number; occupied: number; inProduction: number; readyForPayment: number };
  orders: { waitingItems: number; producingItems: number; finishedToday: number; cancelledToday: number };
  revenue: { daily: number; weekly: number; monthly: number };
  /** Janela (em dias) dos rankings e do tempo médio de produção. */
  rankingDays: number;
  avgPrepMin: number;
  topProducts: { name: string; quantity: number }[];
  topWaiters: { name: string; orders: number }[];
}
