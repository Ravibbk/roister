import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolConfig } from "pg";
import * as schema from "./schema";
import { createResilientPgSocket } from "./socket";

declare global {
  var __roisterPool: Pool | undefined;
}

export function buildPgPoolConfig(connectionString: string, max = 10): PoolConfig {
  const useResilientSocket = !process.env.RENDER;
  const config: PoolConfig = {
    connectionString,
    max,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000,
    keepAlive: true,
  };
  if (useResilientSocket) {
    (config as PoolConfig & { stream?: () => ReturnType<typeof createResilientPgSocket> }).stream =
      () => createResilientPgSocket();
  }
  return config;
}

const TRANSIENT_DB_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EPIPE",
  "57P01",
  "57P02",
  "57P03",
  "08006",
  "08003",
]);

export function isTransientDbError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const record = err as { code?: unknown; message?: unknown; cause?: unknown };
  if (typeof record.code === "string" && TRANSIENT_DB_CODES.has(record.code)) {
    return true;
  }
  if (typeof record.message === "string") {
    const msg = record.message.toLowerCase();
    if (
      msg.includes("econnreset") ||
      msg.includes("etimedout") ||
      msg.includes("epipe") ||
      msg.includes("connection terminated") ||
      msg.includes("client has encountered a connection error")
    ) {
      return true;
    }
  }
  if (record.cause && record.cause !== err) {
    return isTransientDbError(record.cause);
  }
  return false;
}

export async function withDbRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (!isTransientDbError(err) || attempt >= maxAttempts) {
        throw err;
      }
      const delayMs = 250 * 2 ** (attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL environment variable is not set");
  }
  const pool = new Pool(buildPgPoolConfig(connectionString));
  pool.on("error", (err) => {
    // Broken idle sockets are evicted automatically by pg-pool; log without crashing Node.
    console.warn("[db-pool] idle client error:", err.message);
  });
  return pool;
}

export function getPool(): Pool {
  if (!globalThis.__roisterPool) {
    globalThis.__roisterPool = createPool();
  }
  return globalThis.__roisterPool;
}

export function getDb(): NodePgDatabase<typeof schema> {
  return drizzle(getPool(), { schema });
}

export type Db = NodePgDatabase<typeof schema>;
export { schema };
