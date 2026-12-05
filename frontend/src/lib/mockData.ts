// Demo/placeholder data for "Egytronic" — an Egyptian sample menu — used to render the
// screens visually until the corresponding backend read endpoints exist
// (today the API only has GET /api/health and POST /api/orders). Every
// screen in this scaffold reads from this single module so swapping mock
// data for live fetches later only requires changing the imports here.

export type OrderType = 'dine_in' | 'to_go' | 'delivery';

// Which prep station a menu item routes to when ordered — 'none' items
// (e.g. a bottled drink) are tracked in reporting but shown on no display.
export type Station = 'kitchen' | 'bar' | 'none';

export interface MenuItemOption {
  id: number;
  label: string;
}

export interface MockMenuItem {
  id: number;
  name: string;
  // A plain string, not a fixed union — the real menu is admin-editable via
  // /admin/menu, so categories aren't a closed set.
  category: string;
  retail_price: number;
  image_url?: string | null;
  station?: Station;
  options?: MenuItemOption[];
}

export const MENU_ITEMS: MockMenuItem[] = [
  { id: 1, name: 'Koshary Regular', category: 'Mains', retail_price: 45 },
  { id: 2, name: 'Koshary Large', category: 'Mains', retail_price: 60 },
  { id: 3, name: 'Ful Medames', category: 'Mains', retail_price: 35 },
  { id: 4, name: 'Taameya Sandwich', category: 'Sandwiches', retail_price: 30 },
  { id: 5, name: 'Hawawshi', category: 'Sandwiches', retail_price: 55 },
  { id: 6, name: 'Chicken Shawarma Sandwich', category: 'Sandwiches', retail_price: 60 },
  { id: 7, name: 'Fries', category: 'Sides', retail_price: 25 },
  { id: 8, name: 'Baba Ghanoush', category: 'Sides', retail_price: 30 },
  { id: 9, name: 'Tahini Salad', category: 'Sides', retail_price: 20 },
  { id: 10, name: 'Mango Juice', category: 'Drinks', retail_price: 35 },
  { id: 11, name: 'Karkade', category: 'Drinks', retail_price: 25 },
  { id: 12, name: 'Mint Lemonade', category: 'Drinks', retail_price: 30 },
  { id: 13, name: 'Turkish Coffee', category: 'Drinks', retail_price: 20 },
  { id: 14, name: 'Om Ali', category: 'Sweets', retail_price: 60 },
  { id: 15, name: 'Basbousa', category: 'Sweets', retail_price: 35 },
];

export const CATEGORIES = ['Mains', 'Sandwiches', 'Sides', 'Drinks', 'Sweets'] as const;

export interface CartLine {
  menu_item_id: number;
  name: string;
  unit_price: number;
  quantity: number;
  note?: string;
  // Carried from the menu item at add-to-cart time so the cart's "Customize"
  // sheet can render this line's quick-customization chips without needing
  // the full menu list threaded down to it.
  options?: MenuItemOption[];
  // Also carried from the menu item at add-to-cart time so the "Send"
  // button can show a station-aware breakdown without re-fetching the menu.
  station?: Station;
}

// ---- Table management ----

// 'ordered' (kitchen hasn't started) and 'cooking' (in progress) are surfaced
// separately so the floor plan shows kitchen progress at a glance, not just
// an undifferentiated "occupied".
export type TableStatus = 'open' | 'ordered' | 'cooking' | 'ready' | 'needs_bill';

// Deliberately lighter than CartLine (no menu_item_id) — a table's displayed
// order is a read-only combined view across possibly several real backend
// orders, not something added to/removed from by id like an active cart.
export interface TableOrderLine {
  quantity: number;
  name: string;
  unit_price: number;
  note?: string;
}

export interface MockTable {
  id: string;
  seats: number;
  status: TableStatus;
  minutesOpen?: number;
  total?: number;
  shape?: 'square' | 'round';
  order?: TableOrderLine[];
  // false marks a floor landmark (e.g. a service window) rather than a real
  // orderable table — rendered as a plain label pill and excluded from
  // Order Entry's table picker. Absent/true means a normal table.
  orderable?: boolean;
}

// ---- Kitchen Display System ----

export type TicketStatus = 'new' | 'cooking' | 'ready' | 'late';

export interface TicketLine {
  quantity: number;
  name: string;
  note?: string;
}

export interface MockTicket {
  orderId: string;
  type: OrderType;
  table?: string;
  customerName?: string;
  server?: string;
  status: TicketStatus;
  elapsed: string;
  lines: TicketLine[];
  drinks?: TicketLine[];
}
