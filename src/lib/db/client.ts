import fs from "node:fs";
import path from "node:path";
import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { getEnv } from "@/lib/env";

export interface QueryResult<T extends QueryResultRow = QueryResultRow> {
  rows: T[];
  rowCount: number;
}

export interface DbExecutor {
  query<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params?: unknown[]
  ): Promise<QueryResult<T>>;
}

export interface DbClient extends DbExecutor {
  driver: "pg" | "pglite";
  transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const globalForDb = globalThis as unknown as {
  __agentnetDbPromise?: Promise<DbClient>;
};

function readMigrationSql(): string {
  const migrationPath = path.join(
    process.cwd(),
    "db",
    "migrations",
    "001_initial_schema.sql"
  );
  return fs.readFileSync(migrationPath, "utf8");
}

async function applyMigrations(
  execSql: (sql: string) => Promise<void>,
  queryFn: <T extends QueryResultRow>(
    sql: string,
    params?: unknown[]
  ) => Promise<QueryResult<T>>
): Promise<void> {
  await execSql(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const existing = await queryFn<{ version: string }>(
    `SELECT version FROM schema_migrations WHERE version = $1`,
    ["001_initial_schema"]
  );
  if (existing.rows.length > 0) {
    return;
  }

  const sql = readMigrationSql();
  await execSql(sql);
  await queryFn(
    `INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING`,
    ["001_initial_schema"]
  );
}

async function createPgClient(connectionString: string): Promise<DbClient> {
  const isLocal =
    connectionString.includes("localhost") ||
    connectionString.includes("127.0.0.1");
  const pool = new Pool({
    connectionString,
    ssl: isLocal ? undefined : { rejectUnauthorized: false },
    max: 10,
  });

  const queryFn = async <T extends QueryResultRow>(
    sql: string,
    params?: unknown[]
  ): Promise<QueryResult<T>> => {
    const res = await pool.query<T>(sql, params);
    return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
  };

  await applyMigrations(
    async (sql) => {
      await pool.query(sql);
    },
    queryFn
  );

  return {
    driver: "pg",
    query: queryFn,
    async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      const client: PoolClient = await pool.connect();
      try {
        await client.query("BEGIN");
        const tx: DbExecutor = {
          async query<R extends QueryResultRow>(
            sql: string,
            params?: unknown[]
          ): Promise<QueryResult<R>> {
            const res = await client.query<R>(sql, params);
            return {
              rows: res.rows,
              rowCount: res.rowCount ?? res.rows.length,
            };
          },
        };
        const result = await fn(tx);
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
}

async function createPgliteClient(dataDir: string): Promise<DbClient> {
  const effectiveDir =
    process.env.VERCEL === "1" && dataDir !== "memory://" ? "memory://" : dataDir;
  const targetDir =
    effectiveDir === "memory://"
      ? "memory://"
      : path.isAbsolute(effectiveDir)
        ? effectiveDir
        : path.join(/*turbopackIgnore: true*/ process.cwd(), effectiveDir);

  if (targetDir !== "memory://") {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  const pglite = await PGlite.create(targetDir, {
    extensions: { vector },
  });

  const queryFn = async <T extends QueryResultRow>(
    sql: string,
    params?: unknown[]
  ): Promise<QueryResult<T>> => {
    const res = await pglite.query<T>(sql, params);
    return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
  };

  await applyMigrations(
    async (sql) => {
      await pglite.exec(sql);
    },
    queryFn
  );

  return {
    driver: "pglite",
    query: queryFn,
    async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      return pglite.transaction(async (txClient) => {
        const tx: DbExecutor = {
          async query<R extends QueryResultRow>(
            sql: string,
            params?: unknown[]
          ): Promise<QueryResult<R>> {
            const res = await txClient.query<R>(sql, params);
            return {
              rows: res.rows,
              rowCount: res.affectedRows ?? res.rows.length,
            };
          },
        };
        return fn(tx);
      });
    },
    async close(): Promise<void> {
      await pglite.close();
    },
  };
}

export async function getDb(): Promise<DbClient> {
  if (!globalForDb.__agentnetDbPromise) {
    const env = getEnv();
    globalForDb.__agentnetDbPromise = env.DATABASE_URL
      ? createPgClient(env.DATABASE_URL)
      : createPgliteClient(env.PGLITE_DATA_DIR);
  }
  return globalForDb.__agentnetDbPromise;
}

export async function resetDbForTests(): Promise<void> {
  if (globalForDb.__agentnetDbPromise) {
    const db = await globalForDb.__agentnetDbPromise;
    await db.close();
    globalForDb.__agentnetDbPromise = undefined;
  }
}

export function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.map((n) => (Number.isFinite(n) ? n.toFixed(6) : "0")).join(",")}]`;
}
