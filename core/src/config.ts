import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fail } from "./util.js";

export interface Config {
  port: number;
  host: string;
  databaseUrl: string;
  dataDir: string;
  secret: string;
  cookieSecure: boolean;
  sessionTtlSec: number;
  pairTtlSec: number;
  statementDay: number;
  resendApiKey?: string;
  emailFrom?: string;
  webUrl?: string;
  adminHandle?: string;
  adminPassword?: string;
}

const LOCAL_SECRET = "euc-local-dev-secret-change-before-production-0123456789";

export function loadEnvFile(file = ".env"): void {
  const path = resolve(file);
  if (!existsSync(path)) return;
  try {
    process.loadEnvFile(path);
  } catch (err) {
    fail("config", `Cannot read ${path}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === "production";
  const databaseUrl = env.DATABASE_URL?.trim() || (production ? "" : "pglite");
  if (!databaseUrl) fail("config", "DATABASE_URL is required");
  const secret = env.EUC_SECRET?.trim() || (production ? "" : LOCAL_SECRET);
  if (!secret || secret.length < 32) fail("config", "EUC_SECRET must be at least 32 characters");
  return {
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? "0.0.0.0",
    databaseUrl,
    dataDir: env.EUC_DATA_DIR?.trim() || "data/euc-db",
    secret,
    cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === "true" : production,
    sessionTtlSec: Number(env.SESSION_TTL_SEC ?? 12 * 3600),
    pairTtlSec: Number(env.PAIR_TTL_SEC ?? 600),
    statementDay: Number(env.STATEMENT_DAY ?? 1),
    resendApiKey: env.RESEND_API_KEY?.trim() || undefined,
    emailFrom: env.EMAIL_FROM?.trim() || undefined,
    webUrl: env.WEB_URL?.trim() || undefined,
    adminHandle: env.EUC_ADMIN_HANDLE?.trim().toLowerCase() || undefined,
    adminPassword: env.EUC_ADMIN_PASSWORD || undefined,
  };
}
