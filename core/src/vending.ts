import type { Db, Queryable } from "./db.js";
import type { Config } from "./config.js";
import { AppError, fail, formatMoney, isCents, newId } from "./util.js";
import { addEvent } from "./events.js";
import { notify } from "./notifications.js";
import { performCardPayment, cardHolderMemberId } from "./cards.js";
import type { DeviceRow } from "./devices.js";

interface ProductRow {
  id: string;
  device_id: string;
  corporation_id: string;
  name: string;
  price_cents: string;
  stock: number;
  active: boolean;
  created_at: string;
  updated_at: string;
}

interface MachineRow {
  id: string;
  label: string;
  location: string;
  status: string;
  suspended: boolean;
  last_seen_at: string | null;
  app_version: string;
  created_at: string;
}

export function productView(row: ProductRow) {
  const cents = Number(row.price_cents);
  return {
    id: row.id,
    device_id: row.device_id,
    corporation_id: row.corporation_id,
    name: row.name,
    price_cents: cents,
    price: formatMoney(cents),
    stock: Number(row.stock),
    active: Boolean(row.active),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

async function requireCorpOfficer(q: Queryable, corpId: string, memberId: string, roles: string[]) {
  const rows = await q.query<{ id: string; name: string; status: string; treasury_account_id: string; role: string }>(
    "SELECT c.id, c.name, c.status, c.treasury_account_id, o.role FROM corporations c JOIN corporation_officers o ON o.corporation_id = c.id WHERE c.id = $1 AND o.member_id = $2",
    [corpId, memberId],
  );
  const found = rows.rows[0];
  if (!found) fail("forbidden", "You are not an officer of that corporation", 403);
  if (!roles.includes(found.role)) fail("forbidden", "Only a director or treasurer of this corporation can do that", 403);
  if (found.status !== "active") fail("forbidden", "That corporation is not active", 403);
  return found;
}

async function vendingMachine(q: Queryable, corpId: string, deviceId: string): Promise<MachineRow> {
  const rows = await q.query<MachineRow>(
    "SELECT id, label, location, status, suspended, last_seen_at, app_version, created_at FROM devices WHERE id = $1 AND kind = 'vending' AND owner_type = 'corporation' AND owner_id = $2 AND status <> 'revoked'",
    [deviceId, corpId],
  );
  if (!rows.rows[0]) fail("device_not_found", "Vending machine not found for this corporation", 404);
  return rows.rows[0];
}

export async function listCorpVending(db: Db, corpId: string, memberId: string) {
  const rows = await db.query<{ role: string }>("SELECT role FROM corporation_officers WHERE corporation_id = $1 AND member_id = $2", [corpId, memberId]);
  if (!rows.rows[0]) fail("forbidden", "You are not an officer of that corporation", 403);
  const machines = await db.query<MachineRow>(
    "SELECT id, label, location, status, suspended, last_seen_at, app_version, created_at FROM devices WHERE kind = 'vending' AND owner_type = 'corporation' AND owner_id = $1 AND status <> 'revoked' ORDER BY created_at, id",
    [corpId],
  );
  const products = await db.query<ProductRow>("SELECT * FROM vending_products WHERE corporation_id = $1 ORDER BY device_id, created_at, id", [corpId]);
  const sales = await db.query<{
    id: string;
    item_name: string;
    amount_cents: string;
    pickup_code: string;
    tx_id: string;
    created_at: string;
    device_id: string;
    handle: string | null;
    card_last4: string | null;
    device_label: string | null;
  }>(
    "SELECT s.id, s.item_name, s.amount_cents, s.pickup_code, s.tx_id, s.created_at, s.device_id, m.handle, c.last4 AS card_last4, d.label AS device_label FROM vending_sales s LEFT JOIN members m ON m.id = s.member_id LEFT JOIN cards c ON c.id = s.card_id LEFT JOIN devices d ON d.id = s.device_id WHERE s.corporation_id = $1 ORDER BY s.created_at DESC, s.id DESC LIMIT 50",
    [corpId],
  );
  return {
    machines: machines.rows.map((m) => ({
      id: m.id,
      label: m.label,
      location: m.location ?? "",
      status: m.status,
      suspended: Boolean(m.suspended),
      last_seen_at: m.last_seen_at,
      app_version: m.app_version ?? "",
      created_at: m.created_at,
      products: products.rows.filter((p) => p.device_id === m.id).map(productView),
    })),
    sales: sales.rows.map((s) => {
      const cents = Number(s.amount_cents);
      return {
        id: s.id,
        item_name: s.item_name,
        amount_cents: cents,
        amount: formatMoney(cents),
        pickup_code: s.pickup_code,
        tx_id: s.tx_id,
        created_at: s.created_at,
        device_id: s.device_id,
        device_label: s.device_label ?? null,
        handle: s.handle ?? null,
        card_last4: s.card_last4 ?? null,
      };
    }),
  };
}

function validProductName(value: unknown): string {
  const name = String(value ?? "").trim();
  if (name.length < 1 || name.length > 40) fail("invalid", "Item name must be 1 to 40 characters");
  return name;
}

function validPrice(value: unknown): number {
  if (!isCents(value) || value <= 0 || value > 10_000_000) fail("invalid", "Price must be whole cents above zero");
  return value;
}

function validStock(value: unknown, fallback?: number): number {
  if (value === undefined && fallback !== undefined) return fallback;
  const stock = Number(value);
  if (!Number.isSafeInteger(stock) || stock < 0 || stock > 100_000) fail("invalid", "Stock must be a whole number from 0 to 100000");
  return stock;
}

export async function addVendingProduct(
  db: Db,
  input: { actorMemberId: string; corpId: string; deviceId: string; name?: unknown; priceCents?: unknown; stock?: unknown },
) {
  const name = validProductName(input.name);
  const price = validPrice(input.priceCents);
  const stock = validStock(input.stock ?? 0);
  return db.tx(async (q) => {
    const corp = await requireCorpOfficer(q, input.corpId, input.actorMemberId, ["director", "treasurer"]);
    await vendingMachine(q, input.corpId, input.deviceId);
    const id = newId("VP", 4);
    const rows = await q.query<ProductRow>(
      "INSERT INTO vending_products (id, device_id, corporation_id, name, price_cents, stock, active) VALUES ($1,$2,$3,$4,$5,$6,true) RETURNING *",
      [id, input.deviceId, corp.id, name, price, stock],
    );
    await addEvent(q, { kind: "vending_product_added", title: "Vending item added", body: `${name} at ${formatMoney(price)} with ${stock} in stock.`, staff: false });
    return { product: productView(rows.rows[0]), machine_id: input.deviceId };
  });
}

export async function updateVendingProduct(
  db: Db,
  input: { actorMemberId: string; corpId: string; productId: string; name?: unknown; priceCents?: unknown; stock?: unknown; active?: unknown },
) {
  return db.tx(async (q) => {
    await requireCorpOfficer(q, input.corpId, input.actorMemberId, ["director", "treasurer"]);
    const rows = await q.query<ProductRow>("SELECT * FROM vending_products WHERE id = $1 AND corporation_id = $2 FOR UPDATE", [input.productId, input.corpId]);
    const product = rows.rows[0];
    if (!product) fail("product_not_found", "Vending item not found", 404);
    const sets: string[] = [];
    const params: unknown[] = [];
    if (input.name !== undefined) {
      params.push(validProductName(input.name));
      sets.push(`name = $${params.length + 1}`);
    }
    if (input.priceCents !== undefined) {
      params.push(validPrice(input.priceCents));
      sets.push(`price_cents = $${params.length + 1}`);
    }
    if (input.stock !== undefined) {
      params.push(validStock(input.stock));
      sets.push(`stock = $${params.length + 1}`);
    }
    if (input.active !== undefined) {
      if (typeof input.active !== "boolean") fail("invalid", "Set active to true or false");
      params.push(input.active);
      sets.push(`active = $${params.length + 1}`);
    }
    if (!sets.length) fail("invalid", "Nothing to change");
    const updated = await q.query<ProductRow>(`UPDATE vending_products SET ${sets.join(", ")}, updated_at = now() WHERE id = $1 RETURNING *`, [product.id, ...params]);
    return { product: productView(updated.rows[0]) };
  });
}

export async function removeVendingProduct(db: Db, input: { actorMemberId: string; corpId: string; productId: string }) {
  return db.tx(async (q) => {
    await requireCorpOfficer(q, input.corpId, input.actorMemberId, ["director", "treasurer"]);
    const rows = await q.query<ProductRow>("SELECT * FROM vending_products WHERE id = $1 AND corporation_id = $2 FOR UPDATE", [input.productId, input.corpId]);
    const product = rows.rows[0];
    if (!product) fail("product_not_found", "Vending item not found", 404);
    const updated = await q.query<ProductRow>("UPDATE vending_products SET active = false, updated_at = now() WHERE id = $1 RETURNING *", [product.id]);
    return { product: productView(updated.rows[0]) };
  });
}

export async function vendingCatalog(db: Db, device: DeviceRow) {
  if (device.kind !== "vending") fail("forbidden", "This device is not a vending machine", 403);
  if (device.owner_type !== "corporation" || !device.owner_id) {
    fail("vending_not_business", "This vending machine is not linked to a business account. Pair it again in online banking under Settings.", 403);
  }
  const corpRows = await db.query<{ id: string; name: string; treasury_account_id: string }>(
    "SELECT c.id, c.name, c.treasury_account_id FROM corporations c JOIN accounts a ON a.id = c.treasury_account_id WHERE c.id = $1 AND c.status = 'active' AND a.status = 'open'",
    [device.owner_id],
  );
  const corp = corpRows.rows[0];
  if (!corp) fail("vending_not_business", "This vending machine has no open business account", 403);
  const products = await db.query<ProductRow>("SELECT * FROM vending_products WHERE device_id = $1 AND corporation_id = $2 AND active = true ORDER BY created_at, id", [device.id, corp.id]);
  return {
    device: { id: device.id, label: device.label, location: device.location ?? "" },
    corporation: { id: corp.id, name: corp.name },
    products: products.rows.map((p) => {
      const view = productView(p);
      return { id: view.id, name: view.name, price_cents: view.price_cents, price: view.price, stock: view.stock };
    }),
  };
}

export async function buyAtVending(
  db: Db,
  config: Config,
  device: DeviceRow,
  input: { productId?: unknown; card_key?: unknown; card_number?: unknown; pin?: unknown; idempotencyKey?: unknown },
) {
  if (device.kind !== "vending") fail("forbidden", "This device is not a vending machine", 403);
  if (device.owner_type !== "corporation" || !device.owner_id) {
    fail("vending_not_business", "This vending machine is not linked to a business account. Pair it again in online banking under Settings.", 403);
  }
  const corpRows = await db.query<{ id: string; name: string; treasury_account_id: string }>(
    "SELECT c.id, c.name, c.treasury_account_id FROM corporations c JOIN accounts a ON a.id = c.treasury_account_id WHERE c.id = $1 AND c.status = 'active' AND a.status = 'open'",
    [device.owner_id],
  );
  const corp = corpRows.rows[0];
  if (!corp) fail("vending_not_business", "This vending machine has no open business account", 403);
  const productId = String(input.productId ?? "");
  const prodRows = await db.query<ProductRow>("SELECT * FROM vending_products WHERE id = $1 AND device_id = $2 AND corporation_id = $3 AND active = true", [productId, device.id, corp.id]);
  const product = prodRows.rows[0];
  if (!product) fail("product_not_found", "That item is not for sale in this machine", 404);
  const amount = Number(product.price_cents);
  if (Number(product.stock) <= 0) fail("sold_out", "That item is sold out", 409);
  const key = typeof input.idempotencyKey === "string" && input.idempotencyKey.length >= 8 ? `vending:${device.id}:${input.idempotencyKey}` : null;
  const cardKey = typeof input.card_key === "string" && input.card_key.trim() ? input.card_key.trim() : undefined;
  try {
    const res = await performCardPayment(db, config, {
      cardKey,
      cardNumber: cardKey ? undefined : String(input.card_number ?? ""),
      pin: String(input.pin ?? ""),
      payeeAccountId: corp.treasury_account_id,
      amountCents: amount,
      memo: `Vending: ${product.name} - ${corp.name}`,
      idempotencyKey: key,
      source: "game",
      expressAllowed: true,
      vending: { deviceId: device.id, productId: product.id, corporationId: corp.id },
    });
    return res;
  } catch (err) {
    if (err instanceof AppError) {
      const holderId = await cardHolderMemberId(db, config, input);
      if (holderId) {
        await notify(db, holderId, "vending_declined", "Vending payment failed", `A card payment of ${isCents(amount) ? formatMoney(amount) : "an amount"} at a vending machine failed: ${err.message}`);
        await addEvent(db, { kind: "vending_declined", title: "Vending payment failed", body: `A card payment of ${isCents(amount) ? formatMoney(amount) : "an amount"} failed: ${err.message}`, memberId: holderId, source: "game" });
      }
    }
    throw err;
  }
}
