import type { Db, Queryable } from "./db.js";
import { fail, newId } from "./util.js";
import { notify } from "./notifications.js";
import { addEvent } from "./events.js";

interface TicketRow {
  id: string;
  member_id: string;
  subject: string;
  category: string;
  priority: boolean;
  status: string;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  handle?: string | null;
  message_count?: string;
  last_message_at?: string | null;
}

interface MessageRow {
  id: string;
  ticket_id: string;
  author_type: string;
  author_id: string;
  body: string;
  created_at: string;
  author_handle?: string | null;
}

const CATEGORIES = ["general", "accounts", "cards", "credit", "payments", "cheques", "technical"];

function ticketView(row: TicketRow) {
  return {
    id: row.id,
    member_id: row.member_id,
    handle: row.handle ?? null,
    subject: row.subject,
    category: row.category,
    priority: Boolean(row.priority),
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
    closed_at: row.closed_at,
    message_count: row.message_count === undefined ? undefined : Number(row.message_count),
    last_message_at: row.last_message_at ?? undefined,
  };
}

function messageView(row: MessageRow) {
  return {
    id: Number(row.id),
    ticket_id: row.ticket_id,
    author_type: row.author_type,
    author_handle: row.author_handle ?? null,
    body: row.body,
    created_at: row.created_at,
  };
}

async function hasPriority(q: Queryable, memberId: string): Promise<boolean> {
  const rows = await q.query("SELECT 1 FROM credit_accounts WHERE member_id = $1 AND product = 'credit_plus' AND status = 'active' LIMIT 1", [memberId]);
  return Boolean(rows.rows[0]);
}

const SELECT_TICKETS =
  "SELECT t.*, m.handle, (SELECT COUNT(*) FROM support_messages x WHERE x.ticket_id = t.id) AS message_count, (SELECT MAX(x.created_at) FROM support_messages x WHERE x.ticket_id = t.id) AS last_message_at FROM support_tickets t JOIN members m ON m.id = t.member_id";

const SELECT_MESSAGES =
  "SELECT x.id, x.ticket_id, x.author_type, x.author_id, x.body, x.created_at, CASE WHEN x.author_type = 'staff' THEN 'HelpDesk' ELSE m.handle END AS author_handle FROM support_messages x JOIN support_tickets t ON t.id = x.ticket_id JOIN members m ON m.id = t.member_id";

async function messagesOf(q: Queryable, ticketId: string) {
  const rows = await q.query<MessageRow>(`${SELECT_MESSAGES} WHERE x.ticket_id = $1 ORDER BY x.id ASC`, [ticketId]);
  return rows.rows.map(messageView);
}

export async function createTicket(db: Db, input: { memberId: string; subject?: unknown; category?: unknown; message?: unknown; now?: Date }) {
  const subject = String(input.subject ?? "").trim();
  if (subject.length < 3 || subject.length > 120) fail("invalid", "Subject must be 3 to 120 characters");
  const body = String(input.message ?? "").trim();
  if (body.length < 5 || body.length > 4000) fail("invalid", "Message must be 5 to 4000 characters");
  const category = CATEGORIES.includes(String(input.category ?? "")) ? String(input.category) : "general";
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    const member = await q.query<{ status: string; handle: string }>("SELECT status, handle FROM members WHERE id = $1", [input.memberId]);
    if (!member.rows[0] || member.rows[0].status !== "active") fail("forbidden", "This membership is not active", 403);
    const priority = await hasPriority(q, input.memberId);
    const id = newId("TKT", 4);
    await q.query("INSERT INTO support_tickets (id, member_id, subject, category, priority, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$6)", [id, input.memberId, subject, category, priority, now]);
    await q.query("INSERT INTO support_messages (ticket_id, author_type, author_id, body, created_at) VALUES ($1,'member',$2,$3,$4)", [id, input.memberId, body, now]);
    await addEvent(q, {
      kind: priority ? "ticket_priority" : "ticket_new",
      title: priority ? "New priority HelpDesk ticket" : "New HelpDesk ticket",
      body: `@${member.rows[0].handle} / ${subject}`,
      deviceKind: "mint",
      payload: { ticket_id: id, subject, handle: member.rows[0].handle },
    });
    const rows = await q.query<TicketRow>(`${SELECT_TICKETS} WHERE t.id = $1`, [id]);
    return { ticket: ticketView(rows.rows[0]), messages: await messagesOf(q, id) };
  });
}

export async function listMyTickets(q: Queryable, memberId: string, limit = 50) {
  const rows = await q.query<TicketRow>(`${SELECT_TICKETS} WHERE t.member_id = $1 ORDER BY t.updated_at DESC LIMIT $2`, [memberId, limit]);
  return rows.rows.map(ticketView);
}

export async function getMyTicket(q: Queryable, memberId: string, id: string) {
  const rows = await q.query<TicketRow>(`${SELECT_TICKETS} WHERE t.id = $1 AND t.member_id = $2`, [id, memberId]);
  const ticket = rows.rows[0];
  if (!ticket) fail("ticket_not_found", "Ticket not found", 404);
  return { ticket: ticketView(ticket), messages: await messagesOf(q, ticket.id) };
}

export async function addMemberMessage(db: Db, input: { memberId: string; id: string; body?: unknown; now?: Date }) {
  const body = String(input.body ?? "").trim();
  if (body.length < 1 || body.length > 4000) fail("invalid", "Message must be 1 to 4000 characters");
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    const rows = await q.query<TicketRow>("SELECT * FROM support_tickets WHERE id = $1 AND member_id = $2 FOR UPDATE", [input.id, input.memberId]);
    const ticket = rows.rows[0];
    if (!ticket) fail("ticket_not_found", "Ticket not found", 404);
    if (ticket.status === "closed") fail("ticket_closed", "This ticket is closed. Open a new one.", 409);
    await q.query("INSERT INTO support_messages (ticket_id, author_type, author_id, body, created_at) VALUES ($1,'member',$2,$3,$4)", [ticket.id, input.memberId, body, now]);
    await q.query("UPDATE support_tickets SET status = 'open', updated_at = $2 WHERE id = $1", [ticket.id, now]);
    await addEvent(q, { kind: "ticket_reply", title: "Member replied to a HelpDesk ticket", body: `${ticket.id} / ${ticket.subject}: ${body.slice(0, 80)}`, deviceKind: "mint", payload: { ticket_id: ticket.id } });
    return getMyTicket(q, input.memberId, ticket.id);
  });
}

export async function closeMyTicket(db: Db, input: { memberId: string; id: string; now?: Date }) {
  const now = input.now ?? new Date();
  const res = await db.query("UPDATE support_tickets SET status = 'closed', closed_at = $3, updated_at = $3 WHERE id = $1 AND member_id = $2 AND status <> 'closed'", [input.id, input.memberId, now]);
  if (res.rowCount === 0) fail("ticket_not_found", "Ticket not found", 404);
  return { id: input.id, status: "closed" };
}

export async function listAllTickets(q: Queryable, status: string | null, limit = 100) {
  const params: unknown[] = [limit];
  let where = "";
  if (status) {
    params.push(status);
    where = " WHERE t.status = $2";
  }
  const rows = await q.query<TicketRow>(`${SELECT_TICKETS}${where} ORDER BY (t.status = 'closed'), t.priority DESC, t.updated_at DESC LIMIT $1`, params);
  return rows.rows.map(ticketView);
}

export async function getTicketForStaff(q: Queryable, id: string) {
  const rows = await q.query<TicketRow>(`${SELECT_TICKETS} WHERE t.id = $1`, [id]);
  const ticket = rows.rows[0];
  if (!ticket) fail("ticket_not_found", "Ticket not found", 404);
  return { ticket: ticketView(ticket), messages: await messagesOf(q, ticket.id) };
}

export async function addStaffMessage(db: Db, input: { staffId: string; id: string; body?: unknown; close?: unknown; now?: Date }) {
  const body = String(input.body ?? "").trim();
  if (body.length < 1 || body.length > 4000) fail("invalid", "Message must be 1 to 4000 characters");
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    const rows = await q.query<TicketRow>("SELECT * FROM support_tickets WHERE id = $1 FOR UPDATE", [input.id]);
    const ticket = rows.rows[0];
    if (!ticket) fail("ticket_not_found", "Ticket not found", 404);
    if (ticket.status === "closed") fail("ticket_closed", "This ticket is closed", 409);
    await q.query("INSERT INTO support_messages (ticket_id, author_type, author_id, body, created_at) VALUES ($1,'staff',$2,$3,$4)", [ticket.id, input.staffId, body, now]);
    const close = input.close === true;
    await q.query("UPDATE support_tickets SET status = $2, updated_at = $3, closed_at = CASE WHEN $2::text = 'closed' THEN $3::timestamptz ELSE NULL END WHERE id = $1", [ticket.id, close ? "closed" : "answered", now]);
    await notify(q, ticket.member_id, "support_reply", close ? "HelpDesk answered and closed your ticket" : "HelpDesk answered your ticket", `Ticket ${ticket.id} (${ticket.subject}): ${body.slice(0, 240)}`);
    await addEvent(q, { kind: "support_reply", title: close ? "HelpDesk answered and closed your ticket" : "HelpDesk answered your ticket", body: `Ticket ${ticket.id} (${ticket.subject}): ${body.slice(0, 240)}`, memberId: ticket.member_id });
    return getTicketForStaff(q, ticket.id);
  });
}

export async function closeStaffTicket(db: Db, input: { id: string; now?: Date }) {
  const now = input.now ?? new Date();
  const rows = await db.query<TicketRow>("SELECT * FROM support_tickets WHERE id = $1", [input.id]);
  const ticket = rows.rows[0];
  if (!ticket) fail("ticket_not_found", "Ticket not found", 404);
  if (ticket.status !== "closed") {
    await db.query("UPDATE support_tickets SET status = 'closed', closed_at = $2, updated_at = $2 WHERE id = $1", [ticket.id, now]);
    await notify(db, ticket.member_id, "support_reply", "HelpDesk closed your ticket", `Ticket ${ticket.id} (${ticket.subject}) is now closed. You can open a new ticket at any time.`);
  }
  return { id: ticket.id, status: "closed" };
}
