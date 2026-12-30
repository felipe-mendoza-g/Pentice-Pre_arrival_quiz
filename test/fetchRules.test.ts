import { describe, expect, it } from "vitest";
import { fetchRules, RulesFetchError } from "../src/sources/fetchRules.ts";

const RULES_URL = "https://example.com/rules.md";
const MARKDOWN = "## Noise\n\n- Quiet hours start at **10:00 PM**.\n";

const textResponse = (body: string, contentType = "text/plain; charset=utf-8", status = 200) =>
  new Response(body, { status, headers: { "content-type": contentType } });

const answerWith = (response: Response) => async () => response;

describe("fetchRules", () => {
  it("returns the text with its hash", async () => {
    const rules = await fetchRules(RULES_URL, { fetchFn: answerWith(textResponse(MARKDOWN)) });

    expect(rules).toEqual({
      url: RULES_URL,
      fetchedAt: expect.any(Date),
      markdown: MARKDOWN,
      contentHash: "653ab697bc90d24b491c48b5d0838377e20d1a05b890580acc544761cf02ac49",
    });
  });

  it("says when the download started, not when it ended", async () => {
    const before = Date.now();
    const slowFetch = async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return textResponse(MARKDOWN);
    };
    const { fetchedAt } = await fetchRules(RULES_URL, { fetchFn: slowFetch });

    expect(fetchedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(fetchedAt.getTime()).toBeLessThan(before + 40);
  });

  it("gives the same hash with or without the final newline", async () => {
    const hashOf = async (body: string) =>
      (await fetchRules(RULES_URL, { fetchFn: answerWith(textResponse(body)) })).contentHash;

    expect(await hashOf(MARKDOWN.trimEnd())).toBe(await hashOf(MARKDOWN));
    expect(await hashOf(`${MARKDOWN}- One more rule.`)).not.toBe(await hashOf(MARKDOWN));
  });

  it("says why the connection failed", async () => {
    const cause = Object.assign(new Error("not found"), { code: "ENOTFOUND" });
    const fetchFn = () => Promise.reject(new TypeError("fetch failed", { cause }));
    await expect(fetchRules(RULES_URL, { fetchFn })).rejects.toThrow("could not be downloaded (ENOTFOUND)");
  });

  it("does not request a URL that is not https", async () => {
    let requests = 0;
    const fetchFn = async () => {
      requests += 1;
      return textResponse(MARKDOWN);
    };

    await expect(fetchRules("http://example.com/rules.md", { fetchFn })).rejects.toThrow(RulesFetchError);
    expect(requests).toBe(0);
  });

  it.each([
    ["the server answers with an error", textResponse("Not found", "text/plain", 404), "404"],
    ["the file is not text", textResponse("## Noise\0"), "not a text file"],
    ["the server sends to another URL", textResponse("", "text/plain", 302), "302"],
    ["the link is a web page and not the raw file", textResponse("<html>", "text/html"), "text/html"],
    ["the file is not text", textResponse("PNG", "image/png"), "image/png"],
    ["the file is empty", textResponse("  \n"), "empty"],
    ["the file is larger than 200 KB", textResponse("a".repeat(200 * 1024 + 1)), "200 KB"],
  ])("fails when %s", async (_case, response, message) => {
    const result = fetchRules(RULES_URL, { fetchFn: answerWith(response) });
    await expect(result).rejects.toThrow(RulesFetchError);
    await expect(result).rejects.toThrow(message);
  });

  it("asks fetch not to follow redirects, because only configured URLs are allowed", async () => {
    let redirect: string | undefined;
    const fetchFn = async (_url: string, options: { redirect: "manual" }) => {
      redirect = options.redirect;
      return textResponse(MARKDOWN);
    };
    await fetchRules(RULES_URL, { fetchFn });
    expect(redirect).toBe("manual");
  });

  it("closes the connection of an answer it does not use", async () => {
    let closed = false;
    const body = new ReadableStream({ cancel: () => void (closed = true) });
    const response = new Response(body, { status: 404 });
    await expect(fetchRules(RULES_URL, { fetchFn: answerWith(response) })).rejects.toThrow("404");
    expect(closed).toBe(true);
  });

  it("accepts a file of exactly 200 KB", async () => {
    const body = "a".repeat(200 * 1024);
    await expect(fetchRules(RULES_URL, { fetchFn: answerWith(textResponse(body)) })).resolves.toMatchObject({ markdown: body });
  });

  it("fails when the server cannot be reached", async () => {
    const fetchFn = async () => {
      throw new TypeError("fetch failed");
    };
    await expect(fetchRules(RULES_URL, { fetchFn })).rejects.toThrow(RulesFetchError);
  });

  it("stops waiting for a slow server", async () => {
    const fetchFn = (_url: string, { signal }: { signal: AbortSignal }) =>
      new Promise<Response>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
      });
    await expect(fetchRules(RULES_URL, { fetchFn, timeoutMs: 20 })).rejects.toThrow("20 ms");
  });
});
