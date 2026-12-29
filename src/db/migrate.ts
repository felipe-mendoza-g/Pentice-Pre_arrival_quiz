import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../config.ts";
import { type Db, openDb } from "./client.ts";

const MIGRATION = new URL("./migrations/001_init.sql", import.meta.url);

/** Creates the tables that are missing. It can run at every start. */
export async function migrate(db: Db): Promise<void> {
  await db.runScript(await readFile(MIGRATION, "utf8"));
}

// Only when it runs as a command (npm run db:migrate), not when it is imported.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const db = await openDb(loadConfig().databaseUrl);
  await migrate(db);
  console.log(`Database ready (${db.mode})`);
  await db.close();
}
