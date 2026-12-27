import crypto from "node:crypto";

export const MAX_CENTS = 1_000_000_000_000;

export class AppError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
    this.name = "AppError";
  }
}

export function fail(code: string, message: string, status = 400): never {
  throw new AppError(code, message, status);
}

export function randomHex(bytes: number): string {
  return crypto.randomBytes(bytes).toString("hex");
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function newId(prefix: string, bytes = 6): string {
  return `${prefix}-${randomHex(bytes).toUpperCase()}`;
}

export function isCents(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && Math.abs(value) <= MAX_CENTS;
}

export function formatMoney(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = String(abs % 100).padStart(2, "0");
  return `${negative ? "-$" : "$"}${whole}.${frac}`;
}

export function nowIso(date = new Date()): string {
  return date.toISOString();
}

export function addSeconds(date: Date, seconds: number): Date {
  return new Date(date.getTime() + seconds * 1000);
}

export function utcDate(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function requireString(value: unknown, field: string, min = 1, max = 200): string {
  if (typeof value !== "string") fail("invalid", `Missing ${field}`);
  const text = value.trim();
  if (text.length < min || text.length > max) fail("invalid", `Invalid ${field}`);
  return text;
}

export function requireCents(value: unknown, field: string, positive = true): number {
  if (!isCents(value)) fail("invalid", `Invalid ${field}`);
  if (positive && value <= 0) fail("invalid", `Invalid ${field}`);
  if (!positive && value === 0) fail("invalid", `Invalid ${field}`);
  return value;
}
