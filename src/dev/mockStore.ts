/** Browser dev only: an online shop of 40 linked tables, to try the diagram at a real size. */
import type { ColumnSpec, TableSpec } from "@/dev/mockSchema";

/** Each table and the tables its foreign keys point at. */
const KEYS: Record<string, string[]> = {
  users: [],
  accounts: ["users"],
  customers: ["users"],
  customer_addresses: ["customers"],
  orders: ["customers", "customer_addresses"],
  order_items: ["orders", "product_variants"],
  order_status_history: ["orders"],
  products: ["suppliers"],
  product_variants: ["products"],
  product_images: ["products"],
  product_categories: ["products", "categories"],
  categories: [],
  suppliers: [],
  purchase_orders: ["suppliers"],
  purchase_order_items: ["purchase_orders", "product_variants"],
  warehouses: [],
  inventory_levels: ["warehouses", "product_variants"],
  inventory_movements: ["inventory_levels"],
  shipments: ["orders", "carriers"],
  shipment_items: ["shipments", "order_items"],
  carriers: [],
  payments: ["orders", "payment_methods"],
  payment_methods: [],
  refunds: ["payments"],
  invoices: ["orders"],
  invoice_lines: ["invoices", "tax_rates"],
  tax_rates: [],
  discounts: [],
  discount_redemptions: ["discounts", "orders"],
  carts: ["customers"],
  cart_items: ["carts", "product_variants"],
  reviews: ["products", "customers"],
  wishlists: ["customers"],
  wishlist_items: ["wishlists"],
  notifications: ["users"],
  audit_log: [],
  sessions: ["users"],
  api_keys: ["accounts"],
  feature_flags: [],
  settings: [],
};

const MORE = ["name", "status", "note", "position", "updated_at", "details", "source", "locale"];

export const STORE_TABLES: Record<string, TableSpec> = Object.fromEntries(
  Object.entries(KEYS).map(([name, targets], i) => {
    const columns: Record<string, ColumnSpec> = { id: { type: "bigint", pk: true, notNull: true } };
    for (const to of targets)
      columns[`${to}_id`] = { type: "bigint", notNull: true, fk: [to, "id"] };
    for (const column of MORE.slice(0, 2 + ((i * 7) % 7))) columns[column] = { type: "text" };
    // One table with more columns than a card lists.
    if (name === "products")
      for (let n = 1; n <= 30; n++) columns[`attribute_${n}`] = { type: "text" };
    columns["created_at"] = { type: "timestamp with time zone", notNull: true, default: "now()" };
    return [name, { kind: "table", columns, identity: { kind: "primaryKey", columns: ["id"] } }];
  }),
);
