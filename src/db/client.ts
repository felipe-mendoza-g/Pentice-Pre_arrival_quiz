import { mkdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

/** What a query needs. Inside a transaction, use only the one that `tx` gives. */
export interface Queryable {
  query<Row>(sql: string, params?: unknown[]): Promise<Row[]>;
}

export interface Db extends Queryable {
  mode: "postgres" | "pglite";
  /** Runs everything or nothing: an error undoes all the changes. */
  tx<Result>(run: (tx: Queryable) => Promise<Result>): Promise<Result>;
  /** Runs a file with several statements. */
  runScript(sql: string): Promise<void>;
  close(): Promise<void>;
}

const LOCAL_FOLDER = ".data/pglite";

/** Postgres when there is a DATABASE_URL, and if not, a Postgres inside this process that saves to a folder. */
export async function openDb(databaseUrl: string | undefined): Promise<Db> {
  if (databaseUrl) return openPostgres(databaseUrl);
  await mkdir(LOCAL_FOLDER, { recursive: true });
  return fromPglite(await PGlite.create(LOCAL_FOLDER));
}

/** Empty database that is lost when it closes, for tests. */
export async function openMemoryDb(): Promise<Db> {
  return fromPglite(await PGlite.create());
}

function fromPglite(pglite: PGlite): Db {
  return {
    mode: "pglite",
    query: async <Row>(sql: string, params?: unknown[]) => (await pglite.query<Row>(sql, params)).rows,
    tx: (run) => pglite.transaction((tx) => run({ query: async <Row>(sql: string, params?: unknown[]) => (await tx.query<Row>(sql, params)).rows })),
    runScript: async (sql) => void (await pglite.exec(sql)),
    close: () => pglite.close(),
  };
}

function openPostgres(databaseUrl: string): Db {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  // Without these two, a connection that drops would stop the server: the first one is for idle connections and
  // the second one for connections in use, whose query also fails with its own error.
  pool.on("error", (error) => console.error(`Database connection lost: ${error.message}`));
  pool.on("connect", (connection) => connection.on("error", () => {}));
  return {
    mode: "postgres",
    query: async <Row>(sql: string, params?: unknown[]) => (await pool.query(sql, params)).rows as Row[],
    tx: (run) => runInTransaction(pool, run),
    runScript: async (sql) => void (await pool.query(sql)),
    close: () => pool.end(),
  };
}

async function runInTransaction<Result>(pool: pg.Pool, run: (tx: Queryable) => Promise<Result>): Promise<Result> {
  const connection = await pool.connect();
  try {
    await connection.query("begin");
    const result = await run({
      query: async <Row>(sql: string, params?: unknown[]) => (await connection.query(sql, params)).rows as Row[],
    });
    await connection.query("commit");
    connection.release();
    return result;
  } catch (error) {
    // If the rollback fails, the connection is broken: closing it also undoes the transaction.
    const rollbackFailed = await connection.query("rollback").then(() => false, () => true);
    connection.release(rollbackFailed);
    throw error;
  }
}
