import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client.ts";
import { BROKEN, buildTestApp, HARBOR, OPS, PINE, SHORT } from "./helpers/app.ts";
import { openTestDb } from "./helpers/db.ts";

let db: Db;
let app: ReturnType<typeof buildTestApp>;
beforeAll(async () => {
  db = await openTestDb();
  app = buildTestApp(db);
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe("web screen", () => {
  it.each([
    ["/", "text/html", "Pre-arrival quiz"],
    ["/?quiz=00000000-0000-4000-8000-000000000000", "text/html", "Pre-arrival quiz"],
    ["/staff", "text/html", "Hotel staff"],
    ["/web/page.js", "text/javascript", "export"],
    ["/web/guest.js", "text/javascript", "/attempts"],
    ["/web/staff.js", "text/javascript", "/quizzes"],
    ["/web/style.css", "text/css", "body"],
  ])("serves %s without a key", async (url, type, text) => {
    const response = await app.inject(url);
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe(`${type}; charset=utf-8`);
    expect(response.body).toContain(text);
  });

  it.each(["/", "/staff"])("only lets %s load files and data from this server", async (url) => {
    const { headers, body } = await app.inject(url);
    expect(headers["content-security-policy"]).toContain("default-src 'none'; script-src 'self'");
    expect(headers["content-security-policy"]).not.toContain("unsafe");
    // The address has the quiz id, so it is not sent to other sites.
    expect(headers["referrer-policy"]).toBe("no-referrer");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    // That policy blocks code and styles written inside the page.
    expect(body).not.toMatch(/<script(?![^>]* src=)|<style| style=| on\w+=/);
  });

  it("never has the operations key", async () => {
    for (const url of ["/", "/staff", "/web/page.js", "/web/guest.js", "/web/staff.js"]) {
      expect((await app.inject(url)).body).not.toContain(OPS["x-ops-token"]);
    }
  });

  it("does not serve other files", async () => {
    for (const url of ["/web/", "/web/other.js", "/web/../config.ts", "/web/%2e%2e%2fconfig.ts", "/.env"]) {
      expect((await app.inject(url)).statusCode).toBe(404);
    }
  });
});

describe("GET /buildings", () => {
  it("needs the operations key", async () => {
    expect((await app.inject("/buildings")).statusCode).toBe(401);
  });

  it("lists the id and the name of each building, in the order of the configuration", async () => {
    const response = await app.inject({ url: "/buildings", headers: OPS });
    expect(response.json()).toEqual([
      { id: HARBOR, name: "Harbor Lofts" },
      { id: PINE, name: "Pine Court" },
      { id: BROKEN, name: "Broken" },
      { id: SHORT, name: "Short" },
    ]);
  });
});
