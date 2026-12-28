import type { Db, Queryable } from "./db.js";
import { fail, randomToken, sha256Hex, newId } from "./util.js";
import { safeEqual } from "./crypto.js";
import { addAlert } from "./events.js";

export interface DeviceRow {
  id: string;
  kind: string;
  label: string;
  owner_type: string | null;
  owner_id: string | null;
  status: string;
  pair_code: string;
  pair_code_expires: string;
  approved_by_type: string | null;
  approved_by_id: string | null;
  created_at: string;
  approved_at: string | null;
  last_seen_at: string | null;
  location: string;
  app_version: string;
  self_test: { ok?: boolean; printer?: boolean; drive?: boolean; monitor?: boolean; note?: string } | null;
  self_test_at: string | null;
  rekey_requested: boolean;
  corporation_id: string | null;
  suspended: boolean;
  suspended_at: string | null;
  suspended_by: string | null;
  update_requested: boolean;
  update_version: string | null;
  corporation_name?: string | null;
}

const PAIR_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const MEMBER_DEVICE_KINDS = new Set(["pocket"]);
export const BANK_DEVICE_KINDS = new Set(["branch", "atm", "carddesk", "kiosk", "mint", "viewer", "scoreboard"]);

function newPairCode(): string {
  const bytes = Buffer.from(randomToken(8).replace(/[^A-Za-z0-9]/g, "").padEnd(8, "A")).subarray(0, 8);
  let code = "";
  for (let i = 0; i < 6; i++) code += PAIR_ALPHABET[bytes[i] % PAIR_ALPHABET.length];
  return `${code.slice(0, 3)}-${code.slice(3)}`;
}

export function normalizePairCode(input: string): string {
  const clean = String(input ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return clean.length === 6 ? `${clean.slice(0, 3)}-${clean.slice(3)}` : clean;
}

function deviceView(d: DeviceRow) {
  return {
    id: d.id,
    kind: d.kind,
    label: d.label,
    owner_type: d.owner_type,
    owner_id: d.owner_id,
    status: d.status,
    created_at: d.created_at,
    approved_at: d.approved_at,
    last_seen_at: d.last_seen_at,
    location: d.location ?? "",
    app_version: d.app_version ?? "",
    self_test: d.self_test ?? null,
    self_test_at: d.self_test_at ?? null,
    rekey_requested: Boolean(d.rekey_requested),
    corporation_id: d.corporation_id ?? null,
    corporation_name: d.corporation_name ?? null,
    suspended: Boolean(d.suspended),
    suspended_at: d.suspended_at ?? null,
    update_requested: Boolean(d.update_requested),
    update_version: d.update_version ?? null,
  };
}

export async function pairStart(db: Db, input: { kind: unknown; label: unknown }, ttlSec: number, now = new Date()) {
  const kind = String(input.kind ?? "");
  if (!MEMBER_DEVICE_KINDS.has(kind) && !BANK_DEVICE_KINDS.has(kind)) fail("invalid", "Unknown device kind");
  const label = String(input.label ?? "").trim();
  if (label.length < 1 || label.length > 60) fail("invalid", "Invalid label");
  const expires = new Date(now.getTime() + ttlSec * 1000);
  const claimToken = `euc_claim_${randomToken(24)}`;
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = newPairCode();
    const existing = await db.query("SELECT 1 FROM devices WHERE pair_code = $1 AND status IN ('pending','approved') AND pair_code_expires > $2", [code, now]);
    if (existing.rows[0]) continue;
    const id = newId("DEV", 8);
    await db.query(
      "INSERT INTO devices (id, kind, label, status, pair_code, pair_code_expires, claim_hash, created_at) VALUES ($1,$2,$3,'pending',$4,$5,$6,$7)",
      [id, kind, label, code, expires, sha256Hex(claimToken), now],
    );
    return { device_id: id, claim_token: claimToken, code, expires_at: expires.toISOString() };
  }
  fail("pairing_busy", "Could not make a pairing code. Try again.", 503);
}

export async function pairApprove(db: Db, codeInput: unknown, approver: { type: "member" | "staff"; id: string }, corporationIdInput?: unknown, now = new Date()) {
  const code = normalizePairCode(String(codeInput ?? ""));
  if (code.length !== 7) fail("invalid", "Invalid pairing code");
  const rows = await db.query<DeviceRow>("SELECT * FROM devices WHERE pair_code = $1 AND status = 'pending' ORDER BY created_at DESC LIMIT 1", [code]);
  const device = rows.rows[0];
  if (!device) fail("code_invalid", "That pairing code is not valid", 404);
  if (new Date(device.pair_code_expires).getTime() <= now.getTime()) fail("code_expired", "That pairing code expired. Start pairing again.", 410);
  const isMemberDevice = MEMBER_DEVICE_KINDS.has(device.kind);
  let corporationName: string | null = null;
  if (approver.type === "member") {
    if (!isMemberDevice) fail("forbidden", "Staff must approve this kind of computer", 403);
    const corporationId = String(corporationIdInput ?? "").trim();
    if (!corporationId) fail("invalid", "Pick the corporation business account for this Point of Sale");
    const corp = await db.query<{ id: string; name: string; status: string; role: string }>(
      "SELECT c.id, c.name, c.status, o.role FROM corporations c JOIN corporation_officers o ON o.corporation_id = c.id WHERE c.id = $1 AND o.member_id = $2",
      [corporationId, approver.id],
    );
    const found = corp.rows[0];
    if (!found) fail("forbidden", "You are not an officer of that corporation", 403);
    if (found.role !== "director" && found.role !== "treasurer") fail("forbidden", "Only a director or treasurer can link a Point of Sale", 403);
    if (found.status !== "active") fail("forbidden", "That corporation is not active", 403);
    corporationName = found.name;
    await db.query("UPDATE devices SET status = 'approved', owner_type = 'corporation', owner_id = $2, corporation_id = $2, approved_by_type = 'member', approved_by_id = $3, approved_at = $4 WHERE id = $1", [device.id, found.id, approver.id, now]);
  } else {
    if (isMemberDevice) fail("forbidden", "The member must approve a pocket computer in their own account", 403);
    await db.query("UPDATE devices SET status = 'approved', owner_type = 'bank', owner_id = $2, approved_by_type = 'staff', approved_by_id = $2, approved_at = $3 WHERE id = $1", [device.id, approver.id, now]);
  }
  return { device_id: device.id, kind: device.kind, label: device.label, status: "approved", corporation_id: approver.type === "member" ? String(corporationIdInput ?? "").trim() : null, corporation_name: corporationName };
}

export async function pairClaim(db: Db, input: { device_id: unknown; claim_token: unknown }, now = new Date()) {
  const deviceId = String(input.device_id ?? "");
  const claimToken = String(input.claim_token ?? "");
  const rows = await db.query<DeviceRow & { claim_hash: string; token_hash: string | null }>("SELECT * FROM devices WHERE id = $1", [deviceId]);
  const device = rows.rows[0];
  if (!device) fail("device_not_found", "Unknown device", 404);
  if (!safeEqual(sha256Hex(claimToken), device.claim_hash)) fail("forbidden", "Invalid claim token", 403);
  if (device.status === "pending") {
    if (new Date(device.pair_code_expires).getTime() <= now.getTime()) fail("code_expired", "Pairing expired. Start again.", 410);
    return { status: "pending" };
  }
  if (device.status === "approved") {
    const key = `euc_dev_${randomToken(32)}`;
    const updated = await db.query("UPDATE devices SET status = 'active', token_hash = $2 WHERE id = $1 AND status = 'approved'", [device.id, sha256Hex(key)]);
    if (updated.rowCount === 0) fail("already_claimed", "This pairing was already claimed", 409);
    return { status: "active", device_id: device.id, device_key: key };
  }
  if (device.status === "revoked") fail("revoked", "This device was revoked", 403);
  fail("already_claimed", "This pairing was already claimed", 409);
}

export async function resolveDevice(q: Queryable, key: string, now = new Date()): Promise<DeviceRow | null> {
  if (!key.startsWith("euc_dev_")) return null;
  const rows = await q.query<DeviceRow>("SELECT * FROM devices WHERE token_hash = $1 AND status = 'active'", [sha256Hex(key)]);
  const device = rows.rows[0];
  if (!device) return null;
  await q.query("UPDATE devices SET last_seen_at = $2 WHERE id = $1", [device.id, now]);
  return device;
}

export async function listDevices(q: Queryable) {
  const rows = await q.query<DeviceRow>("SELECT d.*, c.name AS corporation_name FROM devices d LEFT JOIN corporations c ON c.id = d.corporation_id ORDER BY d.created_at DESC");
  return rows.rows.map(deviceView);
}

export async function setDeviceSuspended(db: Db, id: string, suspended: boolean, staffId: string) {
  const res = await db.query<DeviceRow>(
    "UPDATE devices SET suspended = $2, suspended_at = CASE WHEN $2 THEN now() ELSE NULL END, suspended_by = CASE WHEN $2 THEN $3 ELSE NULL END WHERE id = $1 AND status <> 'revoked' RETURNING *",
    [id, suspended, staffId],
  );
  if (!res.rows[0]) fail("device_not_found", "Active computer not found", 404);
  await addAlert(db, { kind: suspended ? "device_suspended" : "device_unsuspended", severity: "info", title: suspended ? "Computer suspended" : "Computer on again", body: `${res.rows[0].kind} "${res.rows[0].label}" was ${suspended ? "suspended" : "turned on"} by staff.`, deviceId: id });
  return { device: deviceView(res.rows[0]) };
}

export async function requestDeviceUpdate(db: Db, id: string, action: unknown, coreVersion: string) {
  const rows = await db.query<DeviceRow>("SELECT * FROM devices WHERE id = $1", [id]);
  const device = rows.rows[0];
  if (!device || device.status === "revoked") fail("device_not_found", "Active computer not found", 404);
  const mode = action === "install" ? "install" : "check";
  const upToDate = (device.app_version ?? "") === coreVersion;
  if (mode === "check") {
    return { device_id: device.id, action: "check", up_to_date: upToDate, device_version: device.app_version ?? "", core_version: coreVersion, update_queued: Boolean(device.update_requested) };
  }
  if (device.suspended) fail("device_suspended", "Turn the computer on again before you update it", 409);
  if (device.status !== "active") fail("invalid", "Only a paired computer can update itself", 409);
  if (upToDate) {
    await db.query("UPDATE devices SET update_requested = false, update_version = NULL WHERE id = $1", [device.id]);
    return { device_id: device.id, action: "install", up_to_date: true, queued: false, core_version: coreVersion };
  }
  const updated = await db.query<DeviceRow>("UPDATE devices SET update_requested = true, update_version = $2 WHERE id = $1 RETURNING *", [device.id, coreVersion]);
  return { device_id: device.id, action: "install", up_to_date: false, queued: true, core_version: coreVersion, device: deviceView(updated.rows[0]) };
}

export async function queueUpdateAll(db: Db, coreVersion: string) {
  const res = await db.query<{ id: string }>(
    "UPDATE devices SET update_requested = true, update_version = $1 WHERE status = 'active' AND suspended = false AND app_version <> $1 RETURNING id",
    [coreVersion],
  );
  return { queued: res.rowCount ?? 0, device_ids: res.rows.map((r) => r.id), core_version: coreVersion };
}

export async function revokeDevice(db: Db, id: string) {
  const res = await db.query("UPDATE devices SET status = 'revoked', token_hash = NULL, rekey_requested = false, update_requested = false, update_version = NULL WHERE id = $1 AND status <> 'revoked'", [id]);
  if (res.rowCount === 0) fail("device_not_found", "Device not found", 404);
  return { device_id: id, status: "revoked" };
}

export async function rekeyDevice(db: Db, id: string) {
  const res = await db.query<DeviceRow>("UPDATE devices SET rekey_requested = true WHERE id = $1 AND status = 'active' RETURNING *", [id]);
  if (!res.rows[0]) fail("device_not_found", "Active device not found", 404);
  return { device: deviceView(res.rows[0]) };
}

export interface SelfTest {
  ok: boolean;
  printer: boolean;
  drive: boolean;
  monitor: boolean;
  note: string;
}

export async function syncDevice(db: Db, device: DeviceRow, input: { location?: unknown; name?: unknown; version?: unknown; self_test?: unknown }) {
  const sets: string[] = [];
  const params: unknown[] = [];
  if (typeof input.location === "string") {
    params.push(input.location.trim().slice(0, 60));
    sets.push(`location = $${params.length + 1}`);
  }
  if (typeof input.name === "string" && input.name.trim() !== "") {
    params.push(input.name.trim().slice(0, 60));
    sets.push(`label = $${params.length + 1}`);
  }
  if (typeof input.version === "string") {
    params.push(input.version.trim().slice(0, 20));
    sets.push(`app_version = $${params.length + 1}`);
  }
  let selfTest: SelfTest | null = null;
  if (input.self_test && typeof input.self_test === "object") {
    const st = input.self_test as Record<string, unknown>;
    selfTest = { ok: st.ok !== false, printer: Boolean(st.printer), drive: Boolean(st.drive), monitor: Boolean(st.monitor), note: String(st.note ?? "").slice(0, 120) };
    params.push(JSON.stringify(selfTest));
    sets.push(`self_test = $${params.length + 1}::jsonb`);
    sets.push("self_test_at = now()");
  }
  let newKey: string | null = null;
  if (device.rekey_requested) {
    newKey = `euc_dev_${randomToken(32)}`;
    params.push(sha256Hex(newKey));
    sets.push(`token_hash = $${params.length + 1}`);
    sets.push("rekey_requested = false");
  }
  if (typeof input.version === "string" && device.update_requested && device.update_version && input.version.trim() === device.update_version) {
    sets.push("update_requested = false");
    sets.push("update_version = NULL");
  }
  if (sets.length) await db.query(`UPDATE devices SET ${sets.join(", ")}, last_seen_at = now() WHERE id = $1`, [device.id, ...params]);
  const updated = (await db.query<DeviceRow>("SELECT d.*, c.name AS corporation_name FROM devices d LEFT JOIN corporations c ON c.id = d.corporation_id WHERE d.id = $1", [device.id])).rows[0];
  const wasBad = Boolean(device.self_test && device.self_test.ok === false);
  if (selfTest && !selfTest.ok && !wasBad) {
    await addAlert(db, { kind: "device_defect", title: "Computer self-test failed", body: `${device.kind} "${device.label}" reported: ${selfTest.note || "a hardware check failed"}`, deviceId: device.id });
  }
  return { device: updated, newKey, selfTest };
}
