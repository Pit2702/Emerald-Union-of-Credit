import type { Db, Queryable } from "./db.js";
import { fail } from "./util.js";
import { getSetting, setSetting } from "./tiers.js";

export interface EventInput {
  kind: string;
  title: string;
  body?: string;
  memberId?: string | null;
  staff?: boolean;
  deviceKind?: string | null;
  deviceId?: string | null;
  source?: string;
  payload?: unknown;
}

export interface AlertInput {
  kind: string;
  severity?: string;
  title: string;
  body?: string;
  memberId?: string | null;
  cardId?: string | null;
  accountId?: string | null;
  deviceId?: string | null;
}

export async function addEvent(q: Queryable, input: EventInput): Promise<number> {
  const rows = await q.query<{ id: string }>(
    "INSERT INTO events (kind, title, body, member_id, staff, device_kind, device_id, source, payload) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) RETURNING id",
    [
      input.kind,
      input.title.slice(0, 160),
      (input.body ?? "").slice(0, 500),
      input.memberId ?? null,
      Boolean(input.staff),
      input.deviceKind ?? null,
      input.deviceId ?? null,
      input.source ?? "web",
      input.payload === undefined ? null : JSON.stringify(input.payload),
    ],
  );
  return Number(rows.rows[0].id);
}

export async function addAlert(q: Queryable, input: AlertInput): Promise<number> {
  const rows = await q.query<{ id: string }>(
    "INSERT INTO alerts (kind, severity, title, body, member_id, card_id, account_id, device_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
    [input.kind, input.severity ?? "warn", input.title.slice(0, 160), (input.body ?? "").slice(0, 500), input.memberId ?? null, input.cardId ?? null, input.accountId ?? null, input.deviceId ?? null],
  );
  return Number(rows.rows[0].id);
}

function eventView(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    kind: String(row.kind),
    title: String(row.title),
    body: String(row.body ?? ""),
    source: String(row.source ?? "web"),
    created_at: row.created_at,
  };
}

async function maxEventId(q: Queryable): Promise<number> {
  const rows = await q.query<{ max: string | null }>("SELECT MAX(id) AS max FROM events");
  return Number(rows.rows[0]?.max ?? 0);
}

export async function memberEvents(q: Queryable, memberId: string, sinceInput: unknown, limit = 50) {
  const since = Math.max(0, Math.floor(Number(sinceInput ?? 0) || 0));
  const cursor = Math.max(since, await maxEventId(q));
  const rows = await q.query(
    "SELECT id, kind, title, body, source, created_at FROM events WHERE id > $1 AND id <= $2 AND (member_id = $3 OR (member_id IS NULL AND staff = false AND device_id IS NULL AND device_kind IS NULL)) ORDER BY id ASC LIMIT $4",
    [since, cursor, memberId, limit],
  );
  return { cursor, events: rows.rows.map(eventView) };
}

export async function deviceEvents(q: Queryable, device: { id: string; kind: string }, sinceInput: unknown, limit = 50) {
  const since = Math.max(0, Math.floor(Number(sinceInput ?? 0) || 0));
  const cursor = Math.max(since, await maxEventId(q));
  const rows = await q.query(
    "SELECT id, kind, title, body, source, created_at FROM events WHERE id > $1 AND id <= $2 AND (device_id = $3 OR (device_id IS NULL AND (device_kind = $4 OR device_kind = 'bank'))) ORDER BY id ASC LIMIT $5",
    [since, cursor, device.id, device.kind, limit],
  );
  return { cursor, events: rows.rows.map(eventView) };
}

export async function auditEvents(q: Queryable, source: string | null, limit = 100) {
  const params: unknown[] = [limit];
  let where = " WHERE staff = false AND device_id IS NULL AND (member_id IS NOT NULL OR payload IS NOT NULL OR kind = 'staff_message')";
  if (source === "game" || source === "web") {
    params.push(source);
    where += ` AND source = $${params.length}`;
  }
  const rows = await q.query(`SELECT id, kind, title, body, source, created_at, payload FROM events${where} ORDER BY id DESC LIMIT $1`, params);
  return rows.rows.map((row) => ({ ...eventView(row), payload: row.payload ?? null }));
}

export async function listOpenAlerts(q: Queryable, status: string | null = "open") {
  const params: unknown[] = [];
  let where = "";
  if (status) {
    params.push(status);
    where = " WHERE a.status = $1";
  }
  const rows = await q.query(
    `SELECT a.*, m.handle FROM alerts a LEFT JOIN members m ON m.id = a.member_id${where} ORDER BY a.id DESC LIMIT 100`,
    params,
  );
  return rows.rows.map((r) => ({
    id: Number(r.id),
    kind: String(r.kind),
    severity: String(r.severity),
    title: String(r.title),
    body: String(r.body ?? ""),
    member_id: r.member_id ?? null,
    handle: r.handle ?? null,
    card_id: r.card_id ?? null,
    account_id: r.account_id ?? null,
    device_id: r.device_id ?? null,
    status: String(r.status),
    created_at: r.created_at,
    resolved_at: r.resolved_at ?? null,
  }));
}

export async function resolveAlert(db: Db, id: number, staffId: string) {
  if (!Number.isSafeInteger(id) || id <= 0) fail("invalid", "Invalid alert");
  const res = await db.query("UPDATE alerts SET status = 'resolved', resolved_at = now(), resolved_by = $2 WHERE id = $1 AND status = 'open'", [id, staffId]);
  if (res.rowCount === 0) fail("alert_not_found", "Alert not found", 404);
  return { alert_id: id, status: "resolved" };
}

export async function getNotice(q: Queryable): Promise<string> {
  return String(await getSetting<string>(q, "notice_of_day", ""));
}

export async function setNotice(db: Db, textInput: unknown, staffId: string) {
  const text = String(textInput ?? "").trim();
  if (text.length > 200) fail("invalid", "The notice can be up to 200 characters");
  await db.tx(async (q) => {
    await setSetting(q, "notice_of_day", text);
    if (text) {
      await addEvent(q, { kind: "notice", title: "Notice of the day", body: text, source: "web", payload: { by: staffId } });
    }
  });
  return { notice_of_day: text, updated_at: new Date().toISOString() };
}

export async function sendStaffMessage(db: Db, input: { deviceId?: unknown; kind?: unknown; message?: unknown; staffId: string }) {
  const message = String(input.message ?? "").trim();
  if (message.length < 1 || message.length > 200) fail("invalid", "Message must be 1 to 200 characters");
  const deviceId = input.deviceId ? String(input.deviceId) : null;
  const kindInput = input.kind ? String(input.kind) : null;
  const allowed = ["atm", "carddesk", "mint", "pocket", "vending", "viewer", "branch", "bank"];
  if (!deviceId && !kindInput) fail("invalid", "Pick a computer or a computer type");
  if (kindInput && !allowed.includes(kindInput)) fail("invalid", "Unknown computer type");
  await db.tx(async (q) => {
    let deviceKind = kindInput;
    if (deviceId) {
      const rows = await q.query<{ kind: string }>("SELECT kind FROM devices WHERE id = $1", [deviceId]);
      if (!rows.rows[0]) fail("device_not_found", "Computer not found", 404);
      deviceKind = rows.rows[0].kind;
    }
    await addEvent(q, {
      kind: "staff_message",
      title: "Message from staff",
      body: message,
      deviceKind,
      deviceId,
      source: "web",
      payload: { by: input.staffId },
    });
  });
  return { sent: true, device_id: deviceId, kind: kindInput };
}
