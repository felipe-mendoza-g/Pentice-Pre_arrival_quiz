import { buildApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { openDb } from "./db/client.ts";
import { migrate } from "./db/migrate.ts";
import { createLlmClient } from "./llm/client.ts";
import { fetchRules } from "./sources/fetchRules.ts";

const config = loadConfig();
const db = await openDb(config.databaseUrl);
await migrate(db);
const llm = createLlmClient(config.llm);

const app = buildApp({ config, db, llm, fetchRules }, process.stdout);
app.addHook("onClose", () => db.close());
if (!llm) app.log.warn("No LLM_API_KEY: quizzes are built without an LLM");
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => app.close());

await app.listen({ port: config.port });
