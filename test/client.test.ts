import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createLlmClient, LlmError } from "../src/llm/client.ts";

const PROMPT = { system: "Return JSON.", user: "Write 12 questions.", role: "writer" as const, temperature: 0.3 };
const never = new AbortController().signal;

let server: Server | undefined;

afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = undefined;
});

/** Client pointed at a local server, so the real `openai` package is tested without the internet. */
async function clientFor(listener: RequestListener, reasoningEffort?: "low") {
  server = createServer(listener);
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const client = createLlmClient({
    provider: "openai-compatible",
    baseUrl: `http://127.0.0.1:${port}/v1`,
    apiKey: "secret-key",
    model: "test-model",
    reviewModel: "review-model",
    reasoningEffort,
    timeoutMs: 1000,
  });
  if (!client) throw new Error("The client should exist");
  return client;
}

const answerStatus = (status: number): RequestListener => (_request, response) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify({ error: { message: "Bad key secret-key" } }));
};

describe("createLlmClient", () => {
  it("returns nothing without a key, so the app uses the generator without LLM", () => {
    const llm = { provider: "openai-compatible" as const, baseUrl: undefined, apiKey: undefined, model: undefined, reviewModel: undefined, reasoningEffort: undefined, timeoutMs: 1000 };
    expect(createLlmClient(llm)).toBeUndefined();
  });

  it.each([
    { effort: "low" as const, sent: { reasoning_effort: "low" } },
    { effort: undefined, sent: {} },
  ])("sends the reasoning effort only when it is set: $effort", async ({ effort, sent }) => {
    let body = "";
    const client = await clientFor((request, response) => {
      request.on("data", (chunk) => (body += chunk));
      request.on("end", () => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content: "{}" } }] }));
      });
    }, effort);

    await client.complete(PROMPT, never);

    const { reasoning_effort } = JSON.parse(body);
    expect({ reasoning_effort }).toEqual(sent);
  });

  it("sends the prompt and returns the text with its tokens", async () => {
    let body = "";
    const client = await clientFor((request, response) => {
      request.on("data", (chunk) => (body += chunk));
      request.on("end", () => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({
          choices: [{ index: 0, message: { role: "assistant", content: '{"questions":[]}' } }],
          usage: { prompt_tokens: 900, completion_tokens: 1200, total_tokens: 2100 },
        }));
      });
    });

    const reply = await client.complete(PROMPT, never);

    expect(reply).toEqual({ text: '{"questions":[]}', tokensIn: 900, tokensOut: 1200 });
    expect(JSON.parse(body)).toMatchObject({
      model: "test-model",
      temperature: 0.3,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: PROMPT.system },
        { role: "user", content: PROMPT.user },
      ],
    });
  });

  it("sends the model and temperature of the prompt, a seed only when there is one, and never top_p", async () => {
    const bodies: string[] = [];
    const client = await clientFor((request, response) => {
      request.on("data", (chunk) => bodies.push(String(chunk)));
      request.on("end", () => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content: "{}" } }] }));
      });
    });

    await client.complete({ ...PROMPT, role: "reviewer", temperature: 0, seed: 1 }, never);
    await client.complete(PROMPT, never);

    const [fixed, normal] = bodies.map((body) => JSON.parse(body));
    expect(fixed).toMatchObject({ model: "review-model", temperature: 0, seed: 1 });
    expect(normal).toMatchObject({ model: "test-model", temperature: 0.3 });
    expect(normal).not.toHaveProperty("seed");
    expect(fixed).not.toHaveProperty("top_p");
  });

  it.each([
    { status: 500, kind: "unavailable" },
    { status: 503, kind: "unavailable" },
    { status: 429, kind: "rate_limit" },
    { status: 400, kind: "rejected" },
    { status: 401, kind: "rejected" },
  ])("turns a $status into $kind, without retrying and without the key in the message", async ({ status, kind }) => {
    let requests = 0;
    const client = await clientFor((request, response) => {
      requests += 1;
      answerStatus(status)(request, response);
    });

    const error = await client.complete(PROMPT, never).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(LlmError);
    expect(error).toMatchObject({ kind });
    expect(String(error)).not.toContain("secret-key");
    expect(requests).toBe(1);
  });

  it("reports a connection that is cut in the middle of the answer as unavailable", async () => {
    const client = await clientFor((_request, response) => {
      response.writeHead(200, { "content-type": "application/json", "content-length": "1000" });
      response.write('{"choices":');
      setTimeout(() => response.destroy(), 10);
    });
    await expect(client.complete(PROMPT, never)).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("reports a cancelled call as a timeout", async () => {
    const client = await clientFor(() => {});
    await expect(client.complete(PROMPT, AbortSignal.timeout(30))).rejects.toMatchObject({ kind: "timeout" });
  });
});
