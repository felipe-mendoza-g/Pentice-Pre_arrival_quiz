import { readFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";

const HTML = "text/html; charset=utf-8";
const SCRIPT = "text/javascript; charset=utf-8";

/** Every file of the web screen has its own route, so no other file can be asked for. */
const FILES = [
  { route: "/", file: "guest.html", type: HTML },
  { route: "/staff", file: "staff.html", type: HTML },
  { route: "/web/page.js", file: "page.js", type: SCRIPT },
  { route: "/web/guest.js", file: "guest.js", type: SCRIPT },
  { route: "/web/staff.js", file: "staff.js", type: SCRIPT },
  { route: "/web/style.css", file: "style.css", type: "text/css; charset=utf-8" },
];

const HEADERS = {
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; " +
    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "cache-control": "no-cache",
};

/** The two pages use the same API as any other client. They get no data and no key from here. */
export function registerWebRoutes(app: FastifyInstance): void {
  for (const { route, file, type } of FILES) {
    const content = readFileSync(new URL(`../web/${file}`, import.meta.url), "utf8");
    app.get(route, async (_request, reply) => reply.headers(HEADERS).type(type).send(content));
  }
}
