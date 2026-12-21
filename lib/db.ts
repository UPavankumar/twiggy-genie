import { Pool, PoolClient } from 'pg';
import { SCHEMA_SQL } from './schema';

const g = globalThis as unknown as { __twiggyPool?: Pool; __twiggyReady?: Promise<void> };

function makePool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is not set');
  const needsSsl = /sslmode=require|neon\.tech|supabase\.co|render\.com|amazonaws\.com/.test(connectionString);
  return new Pool({
    connectionString,
    max: 4,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000,
    ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  });
}

export function pool(): Pool {
  if (!g.__twiggyPool) g.__twiggyPool = makePool();
  return g.__twiggyPool;
}

export async function q<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  const res = await pool().query(sql, params as never[]);
  return res.rows as T[];
}

export async function one<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
  const rows = await q<T>(sql, params);
  return rows[0] ?? null;
}

export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query('begin');
    const out = await fn(client);
    await client.query('commit');
    return out;
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
}

/** Create tables if missing and seed the catalogue if it is empty. Runs once per process. */
export function ensureReady(): Promise<void> {
  if (!g.__twiggyReady) {
    g.__twiggyReady = (async () => {
      await pool().query(SCHEMA_SQL);
      const [{ count }] = await q<{ count: string }>('select count(*)::text as count from restaurants');
      if (count === '0') {
        const { seed } = await import('./seed');
        await seed();
      }
    })().catch((err) => {
      g.__twiggyReady = undefined;
      throw err;
    });
  }
  return g.__twiggyReady;
}
