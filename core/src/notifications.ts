import type { Db, Queryable } from "./db.js";
import type { Config } from "./config.js";
import { formatMoney, newId } from "./util.js";

export async function notify(q: Queryable, memberId: string | null | undefined, kind: string, title: string, body = ""): Promise<void> {
  if (!memberId) return;
  const member = await q.query<{ email: string | null; status: string }>("SELECT email, status FROM members WHERE id = $1", [memberId]);
  if (!member.rows[0]) return;
  await q.query("INSERT INTO notifications (member_id, kind, title, body) VALUES ($1, $2, $3, $4)", [memberId, kind, title, body.slice(0, 500)]);
  if (member.rows[0].email) {
    await q.query("INSERT INTO email_outbox (to_email, subject, body) VALUES ($1, $2, $3)", [member.rows[0].email, `Emerald Union of Credit: ${title}`.slice(0, 160), `${title}\n\n${body}\n\nEmerald Union of Credit\nThis message was sent from an address that does not accept replies.`]);
  }
}

export async function listNotifications(q: Queryable, memberId: string, limit: number) {
  const rows = await q.query<{ id: string; kind: string; title: string; body: string; created_at: string; read_at: string | null }>(
    "SELECT id, kind, title, body, created_at, read_at FROM notifications WHERE member_id = $1 ORDER BY id DESC LIMIT $2",
    [memberId, limit],
  );
  const unread = await q.query<{ count: string }>("SELECT COUNT(*) AS count FROM notifications WHERE member_id = $1 AND read_at IS NULL", [memberId]);
  return {
    unread: Number(unread.rows[0]?.count ?? 0),
    notifications: rows.rows.map((n) => ({ id: Number(n.id), kind: n.kind, title: n.title, body: n.body, created_at: n.created_at, read: n.read_at !== null })),
  };
}

export async function markNotificationRead(q: Queryable, memberId: string, id: number): Promise<void> {
  await q.query("UPDATE notifications SET read_at = now() WHERE id = $1 AND member_id = $2 AND read_at IS NULL", [id, memberId]);
}

export async function markAllNotificationsRead(q: Queryable, memberId: string): Promise<void> {
  await q.query("UPDATE notifications SET read_at = now() WHERE member_id = $1 AND read_at IS NULL", [memberId]);
}

export async function flushEmails(db: Db, config: Config): Promise<{ sent: number; failed: number; skipped: boolean }> {
  if (!config.resendApiKey || !config.emailFrom) return { sent: 0, failed: 0, skipped: true };
  const pending = await db.query<{ id: string; to_email: string; subject: string; body: string }>("SELECT id, to_email, subject, body FROM email_outbox WHERE status = 'pending' ORDER BY id ASC LIMIT 20");
  let sent = 0;
  let failed = 0;
  for (const mail of pending.rows) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${config.resendApiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ from: config.emailFrom, to: [mail.to_email], subject: mail.subject, text: mail.body }),
      });
      if (!res.ok) throw new Error(`Email provider replied ${res.status}`);
      await db.query("UPDATE email_outbox SET status = 'sent', sent_at = now(), error = NULL WHERE id = $1", [mail.id]);
      sent++;
    } catch (err) {
      await db.query("UPDATE email_outbox SET status = 'failed', error = $2 WHERE id = $1", [mail.id, (err as Error).message.slice(0, 300)]);
      failed++;
    }
  }
  return { sent, failed, skipped: false };
}

export { formatMoney, newId };
