import type { Queryable } from "./db.js";
import { randomToken, sha256Hex } from "./util.js";

export interface MemberRow {
  id: string;
  handle: string;
  email: string | null;
  name: string | null;
  discord: string | null;
  mc_name: string | null;
  password_hash: string;
  tier_id: string;
  tier_override: string | null;
  status: string;
  totp_secret: string | null;
  totp_activated: boolean;
  credit_score: number;
  created_at: string;
}

export interface StaffRow {
  id: string;
  handle: string;
  password_hash: string;
  role: string;
  totp_secret: string;
  totp_activated: boolean;
  status: string;
  created_at: string;
}

export type SessionSubject = { type: "member"; member: MemberRow } | { type: "staff"; staff: StaffRow };

export async function createSession(
  q: Queryable,
  subjectType: "member" | "staff",
  subjectId: string,
  ttlSec: number,
  now = new Date(),
): Promise<{ token: string; expiresAt: string }> {
  const token = `euc_sess_${randomToken(32)}`;
  const expires = new Date(now.getTime() + ttlSec * 1000);
  await q.query("INSERT INTO sessions (token_hash, subject_type, subject_id, expires_at, created_at, last_seen_at) VALUES ($1,$2,$3,$4,$5,$5)", [
    sha256Hex(token),
    subjectType,
    subjectId,
    expires,
    now,
  ]);
  return { token, expiresAt: expires.toISOString() };
}

export async function deleteSession(q: Queryable, token: string): Promise<void> {
  await q.query("DELETE FROM sessions WHERE token_hash = $1", [sha256Hex(token)]);
}

export async function resolveSession(q: Queryable, token: string, now = new Date()): Promise<SessionSubject | null> {
  const hash = sha256Hex(token);
  const rows = await q.query<{ subject_type: string; subject_id: string; expires_at: string }>("SELECT subject_type, subject_id, expires_at FROM sessions WHERE token_hash = $1", [hash]);
  const session = rows.rows[0];
  if (!session) return null;
  if (new Date(session.expires_at).getTime() <= now.getTime()) {
    await q.query("DELETE FROM sessions WHERE token_hash = $1", [hash]);
    return null;
  }
  if (session.subject_type === "member") {
    const member = await q.query<MemberRow>("SELECT * FROM members WHERE id = $1", [session.subject_id]);
    if (!member.rows[0] || member.rows[0].status === "closed") return null;
    await q.query("UPDATE sessions SET last_seen_at = $2 WHERE token_hash = $1", [hash, now]);
    return { type: "member", member: member.rows[0] };
  }
  const staff = await q.query<StaffRow>("SELECT * FROM staff WHERE id = $1 AND status = 'active'", [session.subject_id]);
  if (!staff.rows[0]) return null;
  await q.query("UPDATE sessions SET last_seen_at = $2 WHERE token_hash = $1", [hash, now]);
  return { type: "staff", staff: staff.rows[0] };
}
