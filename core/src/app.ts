import fs from "node:fs";
import path from "node:path";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import type { Db } from "./db.js";
import type { Config } from "./config.js";
import { AppError, fail, formatMoney } from "./util.js";
import { resolveSession, type MemberRow, type StaffRow } from "./auth.js";
import { resolveDevice, pairStart, pairApprove, pairClaim, listDevices, revokeDevice, rekeyDevice, syncDevice, setDeviceSuspended, requestDeviceUpdate, queueUpdateAll, type DeviceRow } from "./devices.js";
import * as events from "./events.js";
import * as atm from "./atm.js";
import * as bank from "./bank.js";
import { listTiers, getSetting } from "./tiers.js";
import { verifyLedger } from "./ledger.js";
import * as cards from "./cards.js";
import * as credit from "./credit.js";
import * as cheques from "./cheques.js";
import * as notes from "./notes.js";
import * as corps from "./corporations.js";
import * as statements from "./statements.js";
import * as recurring from "./recurring.js";
import * as notifications from "./notifications.js";
import * as support from "./support.js";
import * as vending from "./vending.js";
import * as deposits from "./deposits.js";
import * as loans from "./loans.js";
import { BUSINESS_SECTORS } from "./sectors.js";

const CORE_VERSION = "12.9.0";

type Actor =
  | { type: "member"; member: MemberRow; token: string }
  | { type: "staff"; staff: StaffRow; token: string }
  | { type: "device"; device: DeviceRow; token: string };

function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

function tokenOf(request: FastifyRequest): string | null {
  const auth = request.headers.authorization;
  if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim() || null;
  return readCookie(request.headers.cookie, "euc_session");
}

function bodyOf(request: FastifyRequest): Record<string, unknown> {
  return request.body && typeof request.body === "object" ? (request.body as Record<string, unknown>) : {};
}

function queryOf(request: FastifyRequest): Record<string, unknown> {
  return request.query && typeof request.query === "object" ? (request.query as Record<string, unknown>) : {};
}

function asMember(actor: Actor): MemberRow {
  if (actor.type !== "member") fail("forbidden", "Member sign-in required", 403);
  return actor.member;
}

function asStaff(actor: Actor, roles: string[]): StaffRow {
  if (actor.type !== "staff") fail("forbidden", "Staff sign-in required", 403);
  if (!roles.includes(actor.staff.role)) fail("forbidden", "Your staff role cannot do that", 403);
  return actor.staff;
}

function asDevice(actor: Actor): DeviceRow {
  if (actor.type !== "device") fail("forbidden", "Device key required", 403);
  return actor.device;
}

const WEB_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

export function buildApp(options: { db: Db; config: Config }) {
  const { db, config } = options;
  const app = Fastify({ logger: false, trustProxy: true });
  const buckets = new Map<string, { count: number; reset: number }>();
  const webDir = path.resolve(process.env.EUC_WEB_DIR ?? path.join(process.cwd(), "web"));

  const sendWeb = (reply: FastifyReply, file: string) => {
    if (!/^[A-Za-z0-9_.-]+$/.test(file)) fail("not_found", "Page not found", 404);
    const full = path.join(webDir, file);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) fail("not_found", "Page not found", 404);
    reply.type(WEB_TYPES[path.extname(file)] ?? "application/octet-stream").header("cache-control", "no-store");
    return reply.send(fs.readFileSync(full));
  };

  const limit = (key: string, max: number, windowMs: number) => {
    const now = Date.now();
    if (buckets.size > 5000) {
      for (const [k, v] of buckets) if (v.reset <= now) buckets.delete(k);
    }
    const bucket = buckets.get(key);
    if (!bucket || bucket.reset <= now) {
      buckets.set(key, { count: 1, reset: now + windowMs });
      return;
    }
    if (bucket.count >= max) fail("rate_limited", "Too many tries. Wait and try again.", 429);
    bucket.count++;
  };

  app.addHook("onRequest", async (request) => {
    if (request.url.split("?")[0] === "/v1/device/sync") return;
    const header = request.headers["x-euc-device"];
    let key = typeof header === "string" ? header.trim() : "";
    if (!key) {
      const auth = request.headers["authorization"];
      if (typeof auth === "string" && /^Bearer\s+euc_dev_/i.test(auth)) key = auth.replace(/^Bearer\s+/i, "").trim();
    }
    if (!key) return;
    const device = await resolveDevice(db, key);
    if (device && device.suspended) fail("device_suspended", "This machine is suspended by bank staff.", 403);
  });

  const setSessionCookie = (reply: FastifyReply, token: string) => {
    reply.header("set-cookie", `euc_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${config.sessionTtlSec}${config.cookieSecure ? "; Secure" : ""}`);
  };

  const clearSessionCookie = (reply: FastifyReply) => {
    reply.header("set-cookie", `euc_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${config.cookieSecure ? "; Secure" : ""}`);
  };

  const actorOf = async (request: FastifyRequest): Promise<Actor> => {
    const token = tokenOf(request);
    if (!token) fail("unauthorized", "Sign in first", 401);
    if (token.startsWith("euc_dev_")) {
      const device = await resolveDevice(db, token);
      if (!device) fail("unauthorized", "Device key is not valid", 401);
      return { type: "device", device, token };
    }
    const subject = await resolveSession(db, token);
    if (!subject) fail("unauthorized", "Sign in first", 401);
    return subject.type === "member" ? { type: "member", member: subject.member, token } : { type: "staff", staff: subject.staff, token };
  };

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof AppError) {
      void reply.code(err.status).send({ ok: false, code: err.code, error: err.message });
      return;
    }
    const statusCode = (err as { statusCode?: number }).statusCode;
    if (statusCode && statusCode >= 400 && statusCode < 500) {
      void reply.code(statusCode).send({ ok: false, code: "invalid", error: "Bad request" });
      return;
    }
    if ((err as { code?: string }).code === "23505") {
      void reply.code(409).send({ ok: false, code: "conflict", error: "That value is already in use" });
      return;
    }
    console.error(err);
    void reply.code(500).send({ ok: false, code: "server_error", error: "Server error" });
  });

  app.get("/", async (_request, reply) => sendWeb(reply, "index.html"));
  const pages: Record<string, string> = {
    "/personal": "personal.html",
    "/business-banking": "business-banking.html",
    "/rates": "rates.html",
    "/membership": "membership.html",
    "/emerald-card": "emerald-card.html",
    "/borrowing": "borrowing.html",
    "/security": "security.html",
    "/about": "about.html",
    "/contact": "contact.html",
    "/legal": "legal.html",
    "/signin": "signin.html",
    "/open": "open.html",
    "/helpdesk": "help.html",
  };
  for (const [route, file] of Object.entries(pages)) app.get(route, async (_request, reply) => sendWeb(reply, file));
  app.get("/app", async (_request, reply) => sendWeb(reply, "app.html"));
  app.get("/staff", async (_request, reply) => sendWeb(reply, "staff.html"));
  app.get("/cards", async (_request, reply) => reply.redirect("/app#cards"));
  app.get("/services", async (_request, reply) => reply.redirect("/app"));
  app.get("/help", async (_request, reply) => reply.redirect("/helpdesk"));
  app.get("/business", async (_request, reply) => reply.redirect("/app#business"));
  app.get("/mint", async (_request, reply) => sendWeb(reply, "mint.html"));
  app.get("/assets/:file", async (request, reply) => sendWeb(reply, (request.params as { file: string }).file));

  app.get("/health", async () => {
    const state = await db.query<{ seq: string; head_hash: string }>("SELECT seq, head_hash FROM ledger_state WHERE id = 1");
    return {
      ok: true,
      name: "Emerald Union of Credit Core",
      version: CORE_VERSION,
      time: new Date().toISOString(),
      ledger: { seq: Number(state.rows[0]?.seq ?? 0), head: state.rows[0]?.head_hash ?? "" },
    };
  });

  app.get("/v1/tiers", async () => ({ ok: true, tiers: await listTiers(db) }));
  app.get("/v1/account-types", async () => ({ ok: true, account_types: await listTiers(db) }));
  app.get("/v1/business-sectors", async () => ({ ok: true, sectors: BUSINESS_SECTORS }));

  app.post("/v1/members/register", async (request, reply) => {
    limit(`register:${request.ip}`, 20, 600000);
    const res = await bank.registerMember(db, bodyOf(request), config.sessionTtlSec);
    setSessionCookie(reply, res.session.token);
    return reply.code(201).send({
      ok: true,
      member: bank.memberView(res.member),
      accounts: res.accounts.map(bank.accountView),
      session: res.session.token,
      expires_at: res.session.expiresAt,
    });
  });

  app.post("/v1/auth/login", async (request, reply) => {
    limit(`login:${request.ip}`, 30, 600000);
    const res = await bank.loginMember(db, bodyOf(request), config.sessionTtlSec);
    setSessionCookie(reply, res.session.token);
    return { ok: true, member: bank.memberView(res.member), session: res.session.token, expires_at: res.session.expiresAt };
  });

  app.post("/v1/staff/login", async (request, reply) => {
    limit(`stafflogin:${request.ip}`, 30, 600000);
    const res = await bank.loginStaff(db, bodyOf(request), config.sessionTtlSec);
    setSessionCookie(reply, res.session.token);
    return { ok: true, staff: bank.staffView(res.staff), session: res.session.token, expires_at: res.session.expiresAt };
  });

  app.post("/v1/auth/logout", async (request, reply) => {
    const token = tokenOf(request);
    await bank.logoutToken(db, token);
    clearSessionCookie(reply);
    return { ok: true };
  });

  app.get("/v1/me", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await bank.memberProfile(db, member.id)) };
  });

  app.post("/v1/accounts/savings", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return reply.code(201).send({ ok: true, ...(await bank.openSavings(db, member.id)) });
  });

  app.get("/v1/account-type/requests", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, requests: await bank.listAccountTypeApplications(db, { memberId: member.id, limit: 20 }) };
  });

  app.post("/v1/account-type/requests", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return reply.code(201).send({ ok: true, request: await bank.requestAccountType(db, { memberId: member.id, typeId: bodyOf(request).type_id }) });
  });

  app.post("/v1/account-type/requests/:id/withdraw", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await bank.withdrawAccountTypeApplication(db, { memberId: member.id, id: (request.params as { id: string }).id })) };
  });

  app.get("/v1/accounts/:id/history", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const { id } = request.params as { id: string };
    const q = queryOf(request);
    const limitValue = Math.min(200, Math.max(1, Number(q.limit ?? 50) || 50));
    const offsetValue = Math.max(0, Math.floor(Number(q.offset ?? 0) || 0));
    await statements.accountForMember(db, id, member.id);
    return { ok: true, ...(await bank.accountHistory(db, id, limitValue, offsetValue)) };
  });

  app.get("/v1/accounts/:id/game-activity", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const { id } = request.params as { id: string };
    await statements.accountForMember(db, id, member.id);
    return { ok: true, ...(await bank.gameActivity(db, id)) };
  });

  app.get("/v1/accounts/:id/insights", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const { id } = request.params as { id: string };
    await statements.accountForMember(db, id, member.id);
    return { ok: true, ...(await bank.accountInsights(db, id)) };
  });

  app.get("/v1/accounts/:id/history.csv", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const res = await statements.historyCsv(db, (request.params as { id: string }).id.replace(/\.csv$/, ""), member.id);
    return reply.type("text/csv; charset=utf-8").header("content-disposition", `attachment; filename="${res.filename}"`).send(res.csv);
  });

  app.post("/v1/transfers", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const idem = body.idempotency_key ?? request.headers["idempotency-key"];
    const res = await bank.transfer(db, {
      memberId: member.id,
      fromAccount: body.from_account,
      toAccount: body.to_account,
      toHandle: body.to_handle,
      amountCents: body.amount_cents,
      memo: body.memo,
      idempotencyKey: idem,
      channel: body.channel,
    });
    return { ok: true, ...res };
  });

  app.post("/v1/me/totp/enroll", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await bank.enrollMemberTotp(db, member.id)) };
  });

  app.post("/v1/me/totp/activate", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const res = await bank.activateMemberTotp(db, member.id, bodyOf(request).code);
    return { ok: true, ...res };
  });

  app.get("/v1/staff/me", async (request) => {
    const actor = await actorOf(request);
    const staff = asStaff(actor, ["teller", "manager", "auditor", "admin"]);
    return { ok: true, staff: bank.staffView(staff) };
  });

  app.get("/v1/staff/members", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "auditor", "admin"]);
    const q = queryOf(request);
    const search = String(q.q ?? "");
    const limitValue = Math.min(100, Math.max(1, Number(q.limit ?? 40) || 40));
    return { ok: true, members: await bank.staffListMembers(db, search, limitValue) };
  });

  app.get("/v1/staff/members/:id", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "auditor", "admin"]);
    const { id } = request.params as { id: string };
    return { ok: true, ...(await bank.memberProfile(db, id)) };
  });

  app.post("/v1/staff/members/:id/tier", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["manager", "admin"]);
    const { id } = request.params as { id: string };
    const body = bodyOf(request);
    return { ok: true, ...(await bank.setMemberTier(db, { memberId: id, tierId: body.tier_id })) };
  });

  app.post("/v1/staff/members/:id/debt-limit", async (request) => {
    const actor = await actorOf(request);
    const staff = asStaff(actor, ["manager", "admin"]);
    const { id } = request.params as { id: string };
    const body = bodyOf(request);
    return { ok: true, ...(await loans.staffSetDebtLimit(db, { memberId: id, limitCents: body.limit_cents, note: body.note, staffId: staff.id })) };
  });

  app.post("/v1/staff/issue", async (request) => {
    const actor = await actorOf(request);
    const staff = asStaff(actor, ["teller", "manager", "admin"]);
    const body = bodyOf(request);
    const idem = body.idempotency_key ?? request.headers["idempotency-key"];
    const res = await bank.staffIssue(db, { staffId: staff.id, accountId: body.account_id, amountCents: body.amount_cents, reason: body.reason, idempotencyKey: idem });
    return { ok: true, ...res };
  });

  app.post("/v1/staff/accounts/:id/status", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "admin"]);
    const { id } = request.params as { id: string };
    return { ok: true, ...(await bank.setAccountStatus(db, { accountId: id, status: bodyOf(request).status })) };
  });

  app.get("/v1/staff/audit", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["auditor", "manager", "admin"]);
    return bank.staffAudit(db);
  });

  app.get("/v1/staff/ledger/verify", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["auditor", "manager", "admin"]);
    return verifyLedger(db);
  });

  app.put("/v1/staff/tiers/:id", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["manager", "admin"]);
    const { id } = request.params as { id: string };
    return { ok: true, account_type: await bank.updateTierFields(db, id, bodyOf(request)) };
  });
  app.put("/v1/staff/account-types/:id", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["manager", "admin"]);
    const { id } = request.params as { id: string };
    return { ok: true, account_type: await bank.updateTierFields(db, id, bodyOf(request)) };
  });

  app.get("/v1/staff/account-type-requests", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "auditor", "admin"]);
    const q = queryOf(request);
    const status = typeof q.status === "string" && q.status ? q.status : null;
    return { ok: true, requests: await bank.listAccountTypeApplications(db, { status, limit: 200 }) };
  });

  app.post("/v1/staff/account-type-requests/:id/decide", async (request) => {
    const actor = await actorOf(request);
    const staff = asStaff(actor, ["teller", "manager", "admin"]);
    const body = bodyOf(request);
    return { ok: true, ...(await bank.decideAccountTypeApplication(db, { id: (request.params as { id: string }).id, approve: body.approve !== false, note: body.note, staffId: staff.id })) };
  });

  app.get("/v1/staff/credit/applications", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "auditor", "admin"]);
    const q = queryOf(request);
    const status = typeof q.status === "string" && q.status ? q.status : null;
    return { ok: true, applications: await credit.listCreditApplications(db, { status, limit: 200 }) };
  });

  app.post("/v1/staff/credit/applications/:id/decide", async (request) => {
    const actor = await actorOf(request);
    const staff = asStaff(actor, ["teller", "manager", "admin"]);
    const body = bodyOf(request);
    return {
      ok: true,
      ...(await credit.decideCreditApplication(db, {
        id: (request.params as { id: string }).id,
        action: body.action,
        limitCents: body.limit_cents,
        note: body.note,
        staffId: staff.id,
        statementDay: config.statementDay,
      })),
    };
  });

  app.get("/v1/staff/members/:id/cards", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "auditor", "admin"]);
    const { id } = request.params as { id: string };
    return { ok: true, cards: await cards.listCards(db, id) };
  });

  app.post("/v1/staff/cards/:id/disk", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "admin"]);
    const { id } = request.params as { id: string };
    const body = bodyOf(request);
    return { ok: true, ...(await cards.issueCardDisk(db, config, { cardId: id, staff: true, source: body.source === "game" ? "mint" : "web", label: typeof body.label === "string" ? body.label : "" })) };
  });

  app.get("/v1/staff/support/tickets", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "auditor", "admin"]);
    const q = queryOf(request);
    const status = typeof q.status === "string" && q.status ? q.status : null;
    const limitValue = Math.min(200, Math.max(1, Number(q.limit ?? 100) || 100));
    return { ok: true, tickets: await support.listAllTickets(db, status, limitValue) };
  });

  app.get("/v1/staff/support/tickets/:id", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "auditor", "admin"]);
    return { ok: true, ...(await support.getTicketForStaff(db, (request.params as { id: string }).id)) };
  });

  app.post("/v1/staff/support/tickets/:id/messages", async (request) => {
    const actor = await actorOf(request);
    const staff = asStaff(actor, ["teller", "manager", "admin"]);
    const body = bodyOf(request);
    return { ok: true, ...(await support.addStaffMessage(db, { staffId: staff.id, id: (request.params as { id: string }).id, body: body.message, close: body.close })) };
  });

  app.post("/v1/staff/support/tickets/:id/close", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "admin"]);
    return { ok: true, ...(await support.closeStaffTicket(db, { id: (request.params as { id: string }).id })) };
  });

  app.get("/v1/staff/devices", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "auditor", "admin"]);
    return { ok: true, devices: await listDevices(db) };
  });

  app.post("/v1/staff/devices/:id/revoke", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["manager", "admin"]);
    const { id } = request.params as { id: string };
    return { ok: true, ...(await revokeDevice(db, id)) };
  });

  app.get("/v1/staff/network", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "auditor", "admin"]);
    return {
      ok: true,
      core_version: CORE_VERSION,
      devices: await listDevices(db),
      alerts: await events.listOpenAlerts(db, "open"),
      notice_of_day: await events.getNotice(db),
    };
  });

  app.post("/v1/staff/devices/:id/rekey", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["manager", "admin"]);
    const { id } = request.params as { id: string };
    return { ok: true, ...(await rekeyDevice(db, id)) };
  });

  app.post("/v1/staff/devices/:id/suspend", async (request) => {
    const actor = await actorOf(request);
    const staff = asStaff(actor, ["manager", "admin"]);
    const { id } = request.params as { id: string };
    const body = bodyOf(request);
    const res = await setDeviceSuspended(db, id, body.suspended !== false, staff.id);
    await events.addEvent(db, { kind: body.suspended !== false ? "device_suspended" : "device_unsuspended", title: body.suspended !== false ? "Computer suspended" : "Computer turned on", body: `${res.device.kind} "${res.device.label}" was ${body.suspended !== false ? "suspended" : "turned on again"} by staff.`, staff: true });
    return { ok: true, ...res };
  });

  app.post("/v1/staff/devices/:id/update", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["manager", "admin"]);
    const { id } = request.params as { id: string };
    return { ok: true, ...(await requestDeviceUpdate(db, id, bodyOf(request).action, CORE_VERSION)) };
  });

  app.post("/v1/staff/devices/update-all", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["manager", "admin"]);
    return { ok: true, ...(await queueUpdateAll(db, CORE_VERSION)) };
  });

  app.post("/v1/staff/alerts/:id/resolve", async (request) => {
    const actor = await actorOf(request);
    const staff = asStaff(actor, ["manager", "admin"]);
    return { ok: true, ...(await events.resolveAlert(db, Number((request.params as { id: string }).id), staff.id)) };
  });

  app.get("/v1/staff/notice", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "auditor", "admin"]);
    return { ok: true, notice_of_day: await events.getNotice(db) };
  });

  app.post("/v1/staff/notice", async (request) => {
    const actor = await actorOf(request);
    const staff = asStaff(actor, ["manager", "admin"]);
    return { ok: true, ...(await events.setNotice(db, bodyOf(request).text, staff.id)) };
  });

  app.post("/v1/staff/messages", async (request) => {
    const actor = await actorOf(request);
    const staff = asStaff(actor, ["teller", "manager", "admin"]);
    const body = bodyOf(request);
    return { ok: true, ...(await events.sendStaffMessage(db, { deviceId: body.device_id, kind: body.kind, message: body.message, staffId: staff.id })) };
  });

  app.post("/v1/staff/cards/:id/freeze", async (request) => {
    const actor = await actorOf(request);
    const staff = asStaff(actor, ["teller", "manager", "admin"]);
    const card = await cards.freezeCard(db, { memberId: staff.id, cardId: (request.params as { id: string }).id, frozen: bodyOf(request).frozen !== false, staff: true });
    return { ok: true, card };
  });

  app.get("/v1/staff/audit/activity", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["auditor", "manager", "admin"]);
    const q = queryOf(request);
    const source = typeof q.source === "string" && (q.source === "game" || q.source === "web") ? q.source : null;
    const limitValue = Math.min(200, Math.max(1, Number(q.limit ?? 100) || 100));
    return { ok: true, events: await events.auditEvents(db, source, limitValue) };
  });

  app.post("/v1/pair/start", async (request) => {
    limit(`pair:${request.ip}`, 30, 600000);
    return { ok: true, ...(await pairStart(db, { kind: bodyOf(request).kind, label: bodyOf(request).label }, config.pairTtlSec)) };
  });

  app.post("/v1/pair/approve", async (request) => {
    const actor = await actorOf(request);
    if (actor.type === "device") fail("forbidden", "A person must approve a pairing", 403);
    const approver = actor.type === "member" ? { type: "member" as const, id: actor.member.id } : { type: "staff" as const, id: actor.staff.id };
    const body = bodyOf(request);
    return { ok: true, ...(await pairApprove(db, body.code, approver, body.corporation_id)) };
  });

  app.post("/v1/pair/claim", async (request) => {
    const body = bodyOf(request);
    return { ok: true, ...(await pairClaim(db, { device_id: body.device_id, claim_token: body.claim_token })) };
  });

  app.get("/v1/device/me", async (request) => {
    const actor = await actorOf(request);
    const device = asDevice(actor);
    return {
      ok: true,
      notice_of_day: await events.getNotice(db),
      device: {
        id: device.id,
        kind: device.kind,
        label: device.label,
        owner_type: device.owner_type,
        owner_id: device.owner_id,
        status: device.status,
        location: device.location ?? "",
        last_seen_at: device.last_seen_at,
        corporation_id: device.corporation_id ?? null,
        suspended: Boolean(device.suspended),
        update_requested: Boolean(device.update_requested),
        update_version: device.update_version ?? null,
      },
    };
  });

  app.post("/v1/device/sync", async (request) => {
    limit(`devsync:${request.ip}`, 600, 60000);
    const actor = await actorOf(request);
    const device = asDevice(actor);
    const body = bodyOf(request);
    const synced = await syncDevice(db, device, { location: body.location, name: body.name, version: body.version, self_test: body.self_test });
    const ev = await events.deviceEvents(db, device, body.since);
    const updated = synced.device;
    return {
      ok: true,
      cursor: ev.cursor,
      events: ev.events,
      notice_of_day: await events.getNotice(db),
      rekeyed: synced.newKey !== null,
      device_key: synced.newKey ?? undefined,
      location: updated.location,
      label: updated.label,
      suspended: Boolean(updated.suspended),
      update: updated.update_requested && updated.update_version ? { version: updated.update_version } : null,
    };
  });

  const asMintDevice = (actor: Actor) => {
    const device = asDevice(actor);
    if (device.kind !== "mint") fail("forbidden", "Only a mint and cheque desk computer can do that", 403);
    return device;
  };

  app.get("/v1/device/tickets", async (request) => {
    const actor = await actorOf(request);
    asMintDevice(actor);
    const q = queryOf(request);
    const status = q.status === "open" || q.status === "answered" || q.status === "closed" ? q.status : null;
    return { ok: true, tickets: await support.listAllTickets(db, status, 100) };
  });

  app.get("/v1/device/tickets/:id", async (request) => {
    const actor = await actorOf(request);
    asMintDevice(actor);
    return { ok: true, ...(await support.getTicketForStaff(db, (request.params as { id: string }).id)) };
  });

  app.post("/v1/device/tickets/:id/messages", async (request) => {
    const actor = await actorOf(request);
    const device = asMintDevice(actor);
    const body = bodyOf(request);
    return { ok: true, ...(await support.addStaffMessage(db, { staffId: String(device.approved_by_id || device.id), id: (request.params as { id: string }).id, body: body.message, close: body.close })) };
  });

  app.get("/v1/device/pos/summary", async (request) => {
    const actor = await actorOf(request);
    const device = asDevice(actor);
    if (device.kind !== "pocket" || device.owner_type !== "corporation" || !device.owner_id) fail("forbidden", "This Point of Sale is not linked to a business account", 403);
    const corp = await db.query<{ treasury_account_id: string }>("SELECT treasury_account_id FROM corporations WHERE id = $1 AND status = 'active'", [device.owner_id]);
    if (!corp.rows[0]) fail("payee_not_found", "This Point of Sale has no open business account", 404);
    const rows = await db.query<{ today: string; count: string }>(
      "SELECT COALESCE(SUM(ct.amount_cents), 0) AS today, COUNT(*) AS count FROM card_tx ct WHERE ct.kind = 'purchase' AND ct.merchant_account_id = $1 AND ct.created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'",
      [corp.rows[0].treasury_account_id],
    );
    const today = Number(rows.rows[0]?.today ?? 0);
    return { ok: true, today_cents: today, today: formatMoney(today), count: Number(rows.rows[0]?.count ?? 0), notice_of_day: await events.getNotice(db) };
  });

  const memberByHandle = async (handleInput: unknown) => {
    const handle = String(handleInput ?? "").trim().replace(/^@/, "").toLowerCase();
    const rows = await db.query<{ id: string; handle: string }>("SELECT id, handle FROM members WHERE handle = $1 AND status = 'active'", [handle]);
    if (!rows.rows[0]) fail("member_not_found", "No active member with that handle", 404);
    return rows.rows[0];
  };

  app.get("/v1/public/stats", async () => {
    const counts = await db.query<{ members: string; accounts: string; deposits: string }>(
      "SELECT (SELECT COUNT(*) FROM members WHERE status = 'active') AS members, (SELECT COUNT(*) FROM accounts WHERE kind IN ('checking','savings') AND status <> 'closed') AS accounts, (SELECT COALESCE(SUM(balance_cents), 0) FROM accounts WHERE kind IN ('checking','savings')) AS deposits",
    );
    const outstandingNotes = await db.query<{ total: string }>("SELECT COALESCE(SUM(denomination_cents), 0) AS total FROM notes WHERE status = 'outstanding'");
    const outstandingCredit = await db.query<{ total: string }>("SELECT COALESCE(SUM(balance_cents), 0) AS total FROM credit_accounts WHERE status = 'active'");
    const row = counts.rows[0];
    const deposits = Number(row?.deposits ?? 0);
    const notesCents = Number(outstandingNotes.rows[0]?.total ?? 0);
    const creditCents = Number(outstandingCredit.rows[0]?.total ?? 0);
    const accountTypes = await listTiers(db);
    const freedom = accountTypes.find((t) => t.id === "freedom");
    return {
      ok: true,
      stats: {
        updated_at: new Date().toISOString(),
        members: Number(row?.members ?? 0),
        accounts: Number(row?.accounts ?? 0),
        deposits_cents: deposits,
        deposits: formatMoney(deposits),
        notes_outstanding_cents: notesCents,
        notes_outstanding: formatMoney(notesCents),
        credit_outstanding_cents: creditCents,
        credit_outstanding: formatMoney(creditCents),
        rates: {
          savings_apr_bps: freedom ? freedom.savings_apr_bps : 600,
          checking_apr_bps: freedom ? freedom.checking_apr_bps : 36,
          transfer_fee_bps: Number(await getSetting<number>(db, "transfer_fee_bps", 0)),
          note_denominations_cents: await getSetting<number[]>(db, "note_denominations_cents", [100, 500, 1000, 5000, 10000, 50000, 100000]),
          credit_apr_bps: Number(await getSetting<number>(db, "credit_apr_bps", 1899)),
          credit_card_max_cents: Number(await getSetting<number>(db, "credit_card_max_cents", 500000)),
          credit_plus_max_cents: Number(await getSetting<number>(db, "credit_plus_max_cents", 5000000)),
          credit_plus_century_max_cents: credit.CASH_LINE_CENTURY_MAX_CENTS,
          business_cashline_max_cents: credit.BUSINESS_CASHLINE_MAX_CENTS,
          credit_plus_fee_cents: Number(await getSetting<number>(db, "credit_plus_fee_cents", 2999)),
          card_fee_cents: Number(await getSetting<number>(db, "card_fee_cents", 1500)),
          cash_advance_fee_bps: Number(await getSetting<number>(db, "cash_advance_fee_bps", 500)),
          cash_advance_min_fee_cents: Number(await getSetting<number>(db, "cash_advance_min_fee_cents", 1000)),
          credit_late_fee_cents: Number(await getSetting<number>(db, "credit_late_fee_cents", 1500)),
          rush_cheque_fee_cents: Number(await getSetting<number>(db, "rush_cheque_fee_cents", 0)),
          returned_payment_fee_cents: Number(await getSetting<number>(db, "returned_payment_fee_cents", 0)),
        },
        account_types: accountTypes,
        tiers: accountTypes,
      },
    };
  });

  app.get("/v1/public/board", async () => ({ ok: true, ...(await bank.publicBoard(db, CORE_VERSION)) }));

  app.post("/v1/cards/signin", async (request, reply) => {
    limit(`cardsignin:${request.ip}`, 30, 600000);
    const res = await cards.cardSignin(db, config, bodyOf(request), config.sessionTtlSec);
    setSessionCookie(reply, res.session.token);
    return { ok: true, member: bank.memberView(res.member), card: res.card, session: res.session.token, expires_at: res.session.expiresAt };
  });

  app.post("/v1/cards/lookup", async (request) => {
    limit(`cardlookup:${request.ip}`, 180, 600000);
    return { ok: true, ...(await cards.lookupCardForPos(db, config, { card_key: bodyOf(request).card_key })) };
  });

  app.get("/v1/cards", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, cards: await cards.listCards(db, member.id) };
  });

  app.post("/v1/cards", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const card = await cards.issueDebitCard(db, config, { memberId: member.id, accountId: body.account_id, label: body.label, pin: body.pin });
    return reply.code(201).send({ ok: true, card });
  });

  app.get("/v1/cards/:id", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, card: await cards.getCardForMember(db, (request.params as { id: string }).id, member.id, true, config) };
  });

  app.get("/v1/cards/:id/transactions", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, transactions: await cards.listCardTransactions(db, (request.params as { id: string }).id, member.id) };
  });

  app.post("/v1/cards/:id/pin", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const card = await cards.setCardPin(db, config, { memberId: member.id, cardId: (request.params as { id: string }).id, oldPin: body.old_pin, newPin: body.new_pin });
    return { ok: true, card };
  });

  app.post("/v1/cards/:id/freeze", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const card = await cards.freezeCard(db, { memberId: member.id, cardId: (request.params as { id: string }).id, frozen: bodyOf(request).frozen !== false });
    return { ok: true, card };
  });

  app.post("/v1/cards/:id/cancel", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const card = await cards.cancelCard(db, { memberId: member.id, cardId: (request.params as { id: string }).id });
    return { ok: true, card };
  });

  app.post("/v1/cards/:id/disk", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const source = body.source === "carddesk" ? "carddesk" : "web";
    return { ok: true, ...(await cards.issueCardDisk(db, config, { cardId: (request.params as { id: string }).id, memberId: member.id, source, label: typeof body.label === "string" ? body.label : "" })) };
  });

  app.post("/v1/cards/:id/limits", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const card = await cards.setCardLimits(db, { memberId: member.id, cardId: (request.params as { id: string }).id, dailyLimitCents: body.daily_limit_cents, atmLimitCents: body.atm_daily_limit_cents });
    return { ok: true, card };
  });

  app.post("/v1/cards/:id/express", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const card = await cards.setExpressPay(db, { memberId: member.id, cardId: (request.params as { id: string }).id, enabled: body.enabled });
    return { ok: true, card };
  });

  app.post("/v1/cards/:id/unlock", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const card = await cards.unlockCard(db, config, { memberId: member.id, cardId: (request.params as { id: string }).id, pin: body.pin, password: body.password });
    return { ok: true, card };
  });

  app.post("/v1/cards/:id/replace-disk", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    return { ok: true, ...(await cards.replaceCardDisk(db, config, { memberId: member.id, cardId: (request.params as { id: string }).id, pin: body.pin, source: "carddesk", label: typeof body.label === "string" ? body.label : "" })) };
  });

  app.post("/v1/cards/:id/replace", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const card = await cards.replaceCard(db, config, { memberId: member.id, cardId: (request.params as { id: string }).id, pin: body.pin, label: body.label });
    return { ok: true, card };
  });

  app.post("/v1/atm/cash-advance", async (request) => {
    limit(`atmadvance:${request.ip}`, 30, 600000);
    const body = bodyOf(request);
    const res = await credit.cashAdvance(db, config, {
      cardKey: body.card_key,
      pin: body.pin,
      amountCents: body.amount_cents,
      idempotencyKey: body.idempotency_key ?? request.headers["idempotency-key"],
    });
    return { ok: true, ...res };
  });

  app.post("/v1/atm/withdraw", async (request) => {
    limit(`atmwithdraw:${request.ip}`, 30, 600000);
    const body = bodyOf(request);
    const res = await atm.atmWithdraw(db, config, {
      cardKey: body.card_key,
      pin: body.pin,
      amountCents: body.amount_cents,
      idempotencyKey: body.idempotency_key ?? request.headers["idempotency-key"],
    });
    return { ok: true, ...res };
  });

  app.post("/v1/atm/pin", async (request) => {
    limit(`atmpin:${request.ip}`, 20, 600000);
    const body = bodyOf(request);
    const res = await cards.changePinAtAtm(db, config, { cardKey: body.card_key, pin: body.pin, newPin: body.new_pin });
    return { ok: true, ...res };
  });

  app.post("/v1/cards/:id/pay", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const res = await cards.cardPayByMember(db, config, {
      memberId: member.id,
      cardId: (request.params as { id: string }).id,
      pin: body.pin,
      toHandle: body.to_handle,
      amountCents: body.amount_cents,
      memo: body.memo,
      idempotencyKey: body.idempotency_key ?? request.headers["idempotency-key"],
    });
    return { ok: true, ...res };
  });

  app.post("/v1/pos/pay", async (request) => {
    const actor = await actorOf(request);
    const device = asDevice(actor);
    const body = bodyOf(request);
    const res = await cards.payWithCardAtPos(db, config, device, {
      card_number: body.card_number,
      card_key: body.card_key,
      pin: body.pin,
      amountCents: body.amount_cents,
      memo: body.memo,
      idempotencyKey: body.idempotency_key ?? request.headers["idempotency-key"],
    });
    return { ok: true, ...res };
  });

  app.get("/v1/device/vending/catalog", async (request) => {
    const actor = await actorOf(request);
    const device = asDevice(actor);
    return { ok: true, ...(await vending.vendingCatalog(db, device)), notice_of_day: await events.getNotice(db) };
  });

  app.post("/v1/vending/buy", async (request) => {
    const actor = await actorOf(request);
    const device = asDevice(actor);
    const body = bodyOf(request);
    const res = await vending.buyAtVending(db, config, device, {
      productId: body.product_id,
      card_key: body.card_key,
      card_number: body.card_number,
      pin: body.pin,
      idempotencyKey: body.idempotency_key ?? request.headers["idempotency-key"],
    });
    return { ok: true, ...res };
  });

  const csvCell = (value: unknown) => {
    const text = String(value ?? "");
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };

  app.get("/v1/pos/log.csv", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const rows = await db.query<{ created_at: string; amount_cents: string; memo: string; last4: string; tx_id: string }>(
      "SELECT ct.created_at, ct.amount_cents, t.memo, c.last4, ct.tx_id FROM card_tx ct JOIN accounts a ON a.id = ct.merchant_account_id JOIN corporations corp ON corp.treasury_account_id = a.id JOIN corporation_officers o ON o.corporation_id = corp.id JOIN ledger_tx t ON t.id = ct.tx_id JOIN cards c ON c.id = ct.card_id WHERE ct.kind = 'purchase' AND o.member_id = $1 ORDER BY ct.created_at DESC LIMIT 1000",
      [member.id],
    );
    const csv = ["date,amount,amount_cents,memo,card_last4,tx_id", ...rows.rows.map((r) => [r.created_at, formatMoney(Number(r.amount_cents)), r.amount_cents, r.memo, r.last4, r.tx_id].map(csvCell).join(","))].join("\n");
    return reply.type("text/csv; charset=utf-8").header("content-disposition", 'attachment; filename="euc-pos-payments.csv"').send(csv);
  });

  app.get("/v1/events", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const q = queryOf(request);
    return { ok: true, ...(await events.memberEvents(db, member.id, q.since)) };
  });

  app.get("/v1/deposits", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await deposits.listTermDeposits(db, member.id)) };
  });

  app.post("/v1/deposits/quote", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    return { ok: true, ...(await deposits.quoteTermDeposit(db, { memberId: member.id, termDays: body.term_days, amountCents: body.amount_cents })) };
  });

  app.post("/v1/deposits", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    limit(`deposit:${member.id}`, 30, 600000);
    const body = bodyOf(request);
    const res = await deposits.openTermDeposit(db, { memberId: member.id, fromAccount: body.from_account, termDays: body.term_days, amountCents: body.amount_cents });
    return reply.code(201).send({ ok: true, ...res });
  });

  app.post("/v1/deposits/:id/withdraw", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await deposits.withdrawTermDeposit(db, { memberId: member.id, id: (request.params as { id: string }).id })) };
  });

  app.post("/v1/deposits/:id/certificate", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await deposits.requestCertificate(db, { memberId: member.id, id: (request.params as { id: string }).id })) };
  });

  app.get("/v1/deposits/:id/certificate.pdf", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const res = await deposits.certificatePdf(db, (request.params as { id: string }).id.replace(/\.pdf$/, ""), member.id);
    return reply.type("application/pdf").header("content-disposition", `attachment; filename="${res.filename}"`).send(res.pdf);
  });

  app.get("/v1/loans", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await loans.listLoans(db, member.id)) };
  });

  app.post("/v1/loans/quote", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    return { ok: true, ...(await loans.quoteLoan(db, { memberId: member.id, amountCents: body.amount_cents, termMonths: body.term_months })) };
  });

  app.post("/v1/loans/apply", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    limit(`loanapply:${member.id}`, 12, 600000);
    const body = bodyOf(request);
    const res = await loans.applyLoan(db, { memberId: member.id, amountCents: body.amount_cents, purpose: body.purpose, termMonths: body.term_months, payoutMethod: body.payout_method });
    return reply.code(201).send({ ok: true, ...res });
  });

  app.get("/v1/loans/cheque-pending", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, pending_cheques: await loans.listPendingLoanCheques(db, member.id) };
  });

  app.get("/v1/loans/:id", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await loans.getLoan(db, member.id, (request.params as { id: string }).id)) };
  });

  app.post("/v1/loans/:id/withdraw", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await loans.withdrawLoanApplication(db, { memberId: member.id, id: (request.params as { id: string }).id })) };
  });

  app.post("/v1/loans/:id/payments", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const res = await loans.payLoan(db, {
      memberId: member.id,
      loanId: (request.params as { id: string }).id,
      fromAccount: body.from_account,
      amountCents: body.amount_cents,
      idempotencyKey: body.idempotency_key ?? request.headers["idempotency-key"],
    });
    return { ok: true, ...res };
  });

  app.post("/v1/loans/:id/print-cheque", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await loans.printLoanCheque(db, config, { memberId: member.id, loanId: (request.params as { id: string }).id })) };
  });

  app.get("/v1/credit", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await credit.listCredit(db, member.id)) };
  });

  app.post("/v1/credit/apply", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const application = await credit.applyCredit(db, { memberId: member.id, product: body.product, requestedLimitCents: body.requested_limit_cents });
    return reply.code(201).send({ ok: true, application });
  });

  app.post("/v1/credit/applications/:id/accept", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await credit.acceptCreditOffer(db, { memberId: member.id, id: (request.params as { id: string }).id, statementDay: config.statementDay })) };
  });

  app.post("/v1/credit/applications/:id/withdraw", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await credit.withdrawCreditApplication(db, { memberId: member.id, id: (request.params as { id: string }).id })) };
  });

  app.post("/v1/credit/cards", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const card = await cards.issueCreditCard(db, config, { memberId: member.id, creditAccountId: body.credit_account_id, label: body.label, pin: body.pin });
    return reply.code(201).send({ ok: true, card });
  });

  app.post("/v1/credit/pay", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const res = await credit.payCredit(db, {
      memberId: member.id,
      creditAccountId: body.credit_account_id,
      fromAccount: body.from_account,
      amountCents: body.amount_cents,
      idempotencyKey: body.idempotency_key ?? request.headers["idempotency-key"],
    });
    return { ok: true, ...res };
  });

  app.get("/v1/cheques", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await cheques.listCheques(db, member.id)) };
  });

  app.post("/v1/cheques", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const res = await cheques.issueCheque(db, config, { memberId: member.id, accountId: body.account_id, payeeHandle: body.payee_handle, amountCents: body.amount_cents, memo: body.memo, kind: body.kind });
    await events.addEvent(db, { kind: "cheque_issue", title: res.cheque.kind === "personal" ? "Personal cheque written" : "Certified cheque written", body: `Cheque ${res.cheque.id} for ${res.cheque.amount}${res.cheque.payee_handle ? ` to @${res.cheque.payee_handle}` : " to the bearer"}.`, memberId: member.id, source: body.channel === "game" ? "game" : "web" });
    return reply.code(201).send({ ok: true, ...res });
  });

  app.post("/v1/cheques/:id/deposit", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const res = await cheques.depositCheque(db, { memberId: member.id, chequeId: (request.params as { id: string }).id, accountId: body.account_id });
    return { ok: true, ...res };
  });

  app.post("/v1/cheques/:id/cancel", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await cheques.cancelCheque(db, { memberId: member.id, chequeId: (request.params as { id: string }).id })) };
  });

  app.post("/v1/notes/redeem", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const res = await notes.redeemNote(db, config, { memberId: member.id, serial: body.serial, code: body.code, accountId: body.account_id, channel: body.channel });
    return { ok: true, ...res };
  });

  app.get("/v1/accounts/:id/statements", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await statements.accountStatements(db, (request.params as { id: string }).id, member.id)) };
  });

  app.post("/v1/accounts/:id/statements", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const res = await statements.createCustomStatement(db, { accountId: (request.params as { id: string }).id, memberId: member.id, startDate: body.start_date, endDate: body.end_date, title: body.title });
    return reply.code(201).send({ ok: true, ...res });
  });

  app.get("/v1/statements/:id", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await statements.getStatement(db, (request.params as { id: string }).id, member.id)) };
  });

  app.get("/v1/statements/:id.csv", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const res = await statements.statementCsv(db, (request.params as { id: string }).id.replace(/\.csv$/, ""), member.id);
    return reply.type("text/csv; charset=utf-8").header("content-disposition", `attachment; filename="${res.filename}"`).send(res.csv);
  });

  app.get("/v1/statements/:id.pdf", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const res = await statements.statementPdf(db, (request.params as { id: string }).id.replace(/\.pdf$/, ""), member.id);
    return reply.type("application/pdf").header("content-disposition", `attachment; filename="${res.filename}"`).send(res.pdf);
  });

  app.get("/v1/entries/:id/receipt.pdf", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const res = await statements.receiptPdf(db, Number((request.params as { id: string }).id.replace(/\.pdf$/, "")), member.id);
    return reply.type("application/pdf").header("content-disposition", `attachment; filename="${res.filename}"`).send(res.pdf);
  });

  app.get("/v1/support/tickets", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, tickets: await support.listMyTickets(db, member.id) };
  });

  app.post("/v1/support/tickets", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const res = await support.createTicket(db, { memberId: member.id, subject: body.subject, category: body.category, message: body.message });
    return reply.code(201).send({ ok: true, ...res });
  });

  app.get("/v1/support/tickets/:id", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await support.getMyTicket(db, member.id, (request.params as { id: string }).id)) };
  });

  app.post("/v1/support/tickets/:id/messages", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await support.addMemberMessage(db, { memberId: member.id, id: (request.params as { id: string }).id, body: bodyOf(request).message })) };
  });

  app.post("/v1/support/tickets/:id/close", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await support.closeMyTicket(db, { memberId: member.id, id: (request.params as { id: string }).id })) };
  });

  app.get("/v1/notifications", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const q = queryOf(request);
    const limitValue = Math.min(100, Math.max(1, Number(q.limit ?? 30) || 30));
    return { ok: true, ...(await notifications.listNotifications(db, member.id, limitValue)) };
  });

  app.post("/v1/notifications/:id/read", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    await notifications.markNotificationRead(db, member.id, Number((request.params as { id: string }).id));
    return { ok: true };
  });

  app.post("/v1/notifications/read-all", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    await notifications.markAllNotificationsRead(db, member.id);
    return { ok: true };
  });

  app.get("/v1/recurring", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, recurring: await recurring.listRecurring(db, member.id) };
  });

  app.post("/v1/recurring", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const res = await recurring.createRecurring(db, { memberId: member.id, fromAccount: body.from_account, toAccount: body.to_account, toHandle: body.to_handle, amountCents: body.amount_cents, intervalSec: body.interval_sec, remaining: body.remaining, memo: body.memo });
    return reply.code(201).send({ ok: true, recurring: res });
  });

  app.post("/v1/recurring/:id/cancel", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await recurring.cancelRecurring(db, { memberId: member.id, id: (request.params as { id: string }).id })) };
  });

  app.get("/v1/corporations", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, corporations: await corps.listMyCorporations(db, member.id) };
  });

  app.post("/v1/corporations", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const res = await corps.createCorporation(db, { memberId: member.id, name: body.name, sector: body.sector });
    return reply.code(201).send({ ok: true, corporation: res });
  });

  app.get("/v1/corporations/:id", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const res = await corps.getCorporation(db, (request.params as { id: string }).id, member.id);
    return { ok: true, corporation: res };
  });

  app.get("/v1/corporations/:id/analytics", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await corps.corpAnalytics(db, (request.params as { id: string }).id, member.id)) };
  });

  app.get("/v1/corporations/:id/credit", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await credit.listBusinessCredit(db, (request.params as { id: string }).id, member.id)) };
  });

  app.post("/v1/corporations/:id/credit/apply", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const application = await credit.applyBusinessCashLine(db, { memberId: member.id, corpId: (request.params as { id: string }).id, requestedLimitCents: body.requested_limit_cents });
    return reply.code(201).send({ ok: true, application });
  });

  app.post("/v1/corporations/:id/credit/applications/:appId/accept", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const params = request.params as { id: string; appId: string };
    return { ok: true, ...(await credit.acceptBusinessCreditOffer(db, { memberId: member.id, corpId: params.id, id: params.appId, statementDay: config.statementDay })) };
  });

  app.post("/v1/corporations/:id/credit/applications/:appId/withdraw", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const params = request.params as { id: string; appId: string };
    return { ok: true, ...(await credit.withdrawBusinessCreditApplication(db, { memberId: member.id, corpId: params.id, id: params.appId })) };
  });

  app.post("/v1/corporations/:id/credit/pay", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    return { ok: true, ...(await credit.payBusinessCredit(db, { memberId: member.id, corpId: (request.params as { id: string }).id, creditAccountId: body.credit_account_id, fromAccount: body.from_account, amountCents: body.amount_cents, idempotencyKey: body.idempotency_key ?? request.headers["idempotency-key"] })) };
  });

  app.post("/v1/corporations/:id/credit/cards", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const card = await corps.issueCorpCreditCard(db, config, { actorMemberId: member.id, corpId: (request.params as { id: string }).id, creditAccountId: body.credit_account_id, handle: body.handle, label: body.label, pin: body.pin });
    return reply.code(201).send({ ok: true, card });
  });

  app.get("/v1/corporations/:id/loans", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await loans.listBusinessLoans(db, (request.params as { id: string }).id, member.id)) };
  });

  app.post("/v1/corporations/:id/loans/quote", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    return { ok: true, ...(await loans.quoteBusinessLoan(db, { memberId: member.id, corpId: (request.params as { id: string }).id, amountCents: body.amount_cents, termMonths: body.term_months })) };
  });

  app.post("/v1/corporations/:id/loans/apply", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    limit(`bizloanapply:${member.id}`, 12, 600000);
    const body = bodyOf(request);
    const res = await loans.applyBusinessLoan(db, { memberId: member.id, corpId: (request.params as { id: string }).id, amountCents: body.amount_cents, purpose: body.purpose, termMonths: body.term_months, payoutMethod: body.payout_method });
    return reply.code(201).send({ ok: true, ...res });
  });

  app.post("/v1/corporations/:id/loans/:loanId/withdraw", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const params = request.params as { id: string; loanId: string };
    return { ok: true, ...(await loans.withdrawBusinessLoan(db, { memberId: member.id, corpId: params.id, id: params.loanId })) };
  });

  app.post("/v1/corporations/:id/loans/:loanId/payments", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const params = request.params as { id: string; loanId: string };
    const body = bodyOf(request);
    const res = await loans.payBusinessLoan(db, {
      memberId: member.id,
      corpId: params.id,
      loanId: params.loanId,
      fromAccount: body.from_account,
      amountCents: body.amount_cents,
      idempotencyKey: body.idempotency_key ?? request.headers["idempotency-key"],
    });
    return { ok: true, ...res };
  });

  app.post("/v1/corporations/:id/officers", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const res = await corps.addOfficer(db, { actorMemberId: member.id, corpId: (request.params as { id: string }).id, handle: body.handle, role: body.role, title: body.title });
    return { ok: true, corporation: res };
  });

  app.delete("/v1/corporations/:id/officers/:memberId", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const params = request.params as { id: string; memberId: string };
    const res = await corps.removeOfficer(db, { actorMemberId: member.id, corpId: params.id, memberId: params.memberId });
    return { ok: true, corporation: res };
  });

  app.get("/v1/corporations/:id/overview", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await corps.corpOverview(db, (request.params as { id: string }).id, member.id)) };
  });

  app.post("/v1/corporations/:id/leaderboard", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const corporation = await corps.setCorpLeaderboard(db, { actorMemberId: member.id, corpId: (request.params as { id: string }).id, isPublic: bodyOf(request).is_public === true });
    return { ok: true, corporation };
  });

  app.post("/v1/corporations/:id/transfers", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const res = await corps.corpTransfer(db, {
      actorMemberId: member.id,
      corpId: (request.params as { id: string }).id,
      fromAccount: body.from_account,
      toAccount: body.to_account,
      toHandle: body.to_handle,
      amountCents: body.amount_cents,
      memo: body.memo,
      idempotencyKey: body.idempotency_key ?? request.headers["idempotency-key"],
    });
    return { ok: true, ...res };
  });

  app.post("/v1/corporations/:id/cards", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const card = await corps.issueCorpCard(db, config, { actorMemberId: member.id, corpId: (request.params as { id: string }).id, handle: body.handle, pin: body.pin, label: body.label, dailyLimitCents: body.daily_limit_cents });
    return reply.code(201).send({ ok: true, card });
  });

  app.get("/v1/corporations/:id/invoices", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const corpId = (request.params as { id: string }).id;
    await corps.getCorporation(db, corpId, member.id);
    return { ok: true, invoices: await corps.listCorpInvoices(db, corpId) };
  });

  app.post("/v1/corporations/:id/invoices", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const invoice = await corps.createInvoice(db, { actorMemberId: member.id, corpId: (request.params as { id: string }).id, customerHandle: body.customer_handle, amountCents: body.amount_cents, memo: body.memo, dueDays: body.due_days });
    return reply.code(201).send({ ok: true, invoice });
  });

  app.post("/v1/corporations/:id/invoices/:invoiceId/void", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const params = request.params as { id: string; invoiceId: string };
    const invoice = await corps.voidInvoice(db, { actorMemberId: member.id, corpId: params.id, invoiceId: params.invoiceId });
    return { ok: true, invoice };
  });

  app.post("/v1/corporations/:id/payroll", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const res = await corps.runPayroll(db, { actorMemberId: member.id, corpId: (request.params as { id: string }).id, items: body.items, idempotencyKey: body.idempotency_key ?? request.headers["idempotency-key"] });
    return { ok: true, ...res };
  });

  app.get("/v1/corporations/:id/vending", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, ...(await vending.listCorpVending(db, (request.params as { id: string }).id, member.id)) };
  });

  app.post("/v1/corporations/:id/vending/:deviceId/products", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const params = request.params as { id: string; deviceId: string };
    const body = bodyOf(request);
    const res = await vending.addVendingProduct(db, { actorMemberId: member.id, corpId: params.id, deviceId: params.deviceId, name: body.name, priceCents: body.price_cents, stock: body.stock });
    return reply.code(201).send({ ok: true, ...res });
  });

  app.post("/v1/corporations/:id/vending/products/:productId", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const params = request.params as { id: string; productId: string };
    const body = bodyOf(request);
    const res = await vending.updateVendingProduct(db, { actorMemberId: member.id, corpId: params.id, productId: params.productId, name: body.name, priceCents: body.price_cents, stock: body.stock, active: body.active });
    return { ok: true, ...res };
  });

  app.delete("/v1/corporations/:id/vending/products/:productId", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const params = request.params as { id: string; productId: string };
    return { ok: true, ...(await vending.removeVendingProduct(db, { actorMemberId: member.id, corpId: params.id, productId: params.productId })) };
  });

  app.get("/v1/invoices", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    return { ok: true, invoices: await corps.listMyInvoices(db, member.id) };
  });

  app.get("/v1/invoices/:id/pdf", async (request, reply) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const res = await statements.invoicePdf(db, (request.params as { id: string }).id.replace(/\.pdf$/, ""), member.id);
    return reply.type("application/pdf").header("content-disposition", `attachment; filename="${res.filename}"`).send(res.pdf);
  });

  app.post("/v1/invoices/:id/pay", async (request) => {
    const actor = await actorOf(request);
    const member = asMember(actor);
    const body = bodyOf(request);
    const res = await corps.payInvoice(db, {
      memberId: member.id,
      invoiceId: (request.params as { id: string }).id,
      fromAccount: body.from_account,
      idempotencyKey: body.idempotency_key ?? request.headers["idempotency-key"],
    });
    return { ok: true, ...res };
  });

  app.get("/v1/staff/deposits", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "auditor", "admin"]);
    const q = queryOf(request);
    const status = q.status === "active" || q.status === "closed" ? q.status : null;
    return { ok: true, deposits: await deposits.staffListDeposits(db, status) };
  });

  app.get("/v1/staff/deposits/:id/certificate.pdf", async (request, reply) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "auditor", "admin"]);
    const res = await deposits.certificatePdf(db, (request.params as { id: string }).id.replace(/\.pdf$/, ""), null);
    return reply.type("application/pdf").header("content-disposition", `attachment; filename="${res.filename}"`).send(res.pdf);
  });

  app.get("/v1/staff/loans", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "auditor", "admin"]);
    const q = queryOf(request);
    const status = typeof q.status === "string" && q.status ? q.status : null;
    return { ok: true, loans: await loans.listStaffLoans(db, status) };
  });

  app.get("/v1/staff/loans/:id", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "auditor", "admin"]);
    return { ok: true, ...(await loans.getStaffLoan(db, (request.params as { id: string }).id)) };
  });

  app.post("/v1/staff/loans/:id/decide", async (request) => {
    const actor = await actorOf(request);
    const staff = asStaff(actor, ["teller", "manager", "admin"]);
    const body = bodyOf(request);
    return { ok: true, ...(await loans.staffDecideLoan(db, { id: (request.params as { id: string }).id, action: body.action, amountCents: body.amount_cents, note: body.note, staffId: staff.id })) };
  });

  app.post("/v1/staff/loans/:id/note", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "admin"]);
    const body = bodyOf(request);
    return { ok: true, ...(await loans.staffLoanNote(db, { id: (request.params as { id: string }).id, note: body.note })) };
  });

  app.post("/v1/staff/loans/:id/payments", async (request) => {
    const actor = await actorOf(request);
    const staff = asStaff(actor, ["teller", "manager", "admin"]);
    const body = bodyOf(request);
    return { ok: true, ...(await loans.staffTakeLoanPayment(db, { id: (request.params as { id: string }).id, fromAccount: body.from_account, amountCents: body.amount_cents, staffId: staff.id })) };
  });

  app.post("/v1/staff/loans/:id/payment-plan", async (request) => {
    const actor = await actorOf(request);
    const staff = asStaff(actor, ["teller", "manager", "admin"]);
    const body = bodyOf(request);
    return { ok: true, ...(await loans.staffSetPaymentPlan(db, { id: (request.params as { id: string }).id, paymentCents: body.payment_cents, note: body.note, staffId: staff.id })) };
  });

  app.post("/v1/staff/loans/:id/clear-default", async (request) => {
    const actor = await actorOf(request);
    const staff = asStaff(actor, ["teller", "manager", "admin"]);
    const body = bodyOf(request);
    return { ok: true, ...(await loans.staffClearLoanDefault(db, { id: (request.params as { id: string }).id, note: body.note, staffId: staff.id })) };
  });

  app.post("/v1/staff/loans/:id/pause", async (request) => {
    const actor = await actorOf(request);
    const staff = asStaff(actor, ["teller", "manager", "admin"]);
    const body = bodyOf(request);
    return { ok: true, ...(await loans.staffPauseLoan(db, { id: (request.params as { id: string }).id, months: body.months, note: body.note, staffId: staff.id })) };
  });

  app.post("/v1/staff/notes", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "admin"]);
    fail("minting_disabled", "Emerald bills are paid out only by ATMs. Mint desks cannot print bills.", 403);
  });

  app.get("/v1/staff/notes", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "auditor", "admin"]);
    const q = queryOf(request);
    const status = typeof q.status === "string" && q.status ? q.status : null;
    const limitValue = Math.min(200, Math.max(1, Number(q.limit ?? 50) || 50));
    return { ok: true, notes: await notes.listNotes(db, status, limitValue), denominations: await notes.noteDenominations(db) };
  });

  app.post("/v1/staff/cheques", async (request, reply) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "admin"]);
    const body = bodyOf(request);
    const target = await memberByHandle(body.handle);
    const res = await cheques.issueCheque(db, config, { memberId: target.id, accountId: body.account_id, payeeHandle: body.payee_handle, amountCents: body.amount_cents, memo: body.memo, kind: body.kind });
    await events.addEvent(db, { kind: "cheque_issue", title: res.cheque.kind === "personal" ? "Personal cheque written" : "Certified cheque written", body: `Cheque ${res.cheque.id} for ${res.cheque.amount}${res.cheque.payee_handle ? ` to @${res.cheque.payee_handle}` : " to the bearer"}.`, memberId: target.id, source: body.channel === "game" ? "game" : "web" });
    return reply.code(201).send({ ok: true, ...res });
  });

  app.get("/v1/staff/cheques", async (request) => {
    const actor = await actorOf(request);
    asStaff(actor, ["teller", "manager", "auditor", "admin"]);
    const q = queryOf(request);
    const status = typeof q.status === "string" && q.status ? q.status : null;
    const limitValue = Math.min(200, Math.max(1, Number(q.limit ?? 50) || 50));
    return { ok: true, cheques: await cheques.listAllCheques(db, status, limitValue) };
  });

  return app;
}
