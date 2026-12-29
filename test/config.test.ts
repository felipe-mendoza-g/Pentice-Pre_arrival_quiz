import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { describe, expect, it } from "vitest";
import { CONFIG_KEYS, parseConfig } from "../src/config.ts";

const RULES_URL = "https://example.com/house-rules.md";

const minimalEnv = {
  HOUSE_RULES_URLS: `harbor-lofts=${RULES_URL}`,
  OPS_TOKEN: "local-ops-token",
};

const llmEnv = {
  LLM_BASE_URL: "https://llm.example.com/v1",
  LLM_API_KEY: "test-key",
  LLM_MODEL: "test-model",
};

describe("parseConfig", () => {
  it("starts with only the buildings and the operations token", () => {
    expect(parseConfig(minimalEnv)).toEqual({
      buildings: [{ id: "harbor-lofts", name: "Harbor Lofts", rulesUrl: RULES_URL }],
      opsToken: "local-ops-token",
      databaseUrl: undefined,
      llm: {
        provider: "openai-compatible",
        baseUrl: undefined,
        apiKey: undefined,
        model: undefined,
        timeoutMs: 20000,
      },
      passThresholdPct: 75,
      port: 3000,
    });
  });

  it("treats blank values as not set, as in a freshly copied .env.example", () => {
    const config = parseConfig({ ...minimalEnv, DATABASE_URL: "", LLM_API_KEY: "  ", PORT: "" });
    expect(config.databaseUrl).toBeUndefined();
    expect(config.llm.apiKey).toBeUndefined();
    expect(config.port).toBe(3000);
  });

  it("reads several buildings separated by commas, with the name taken from the id", () => {
    const second = "https://example.com/other.md?version=2";
    const list = ` harbor-lofts = ${RULES_URL} , tower-7=${second},`;
    expect(parseConfig({ ...minimalEnv, HOUSE_RULES_URLS: list }).buildings).toEqual([
      { id: "harbor-lofts", name: "Harbor Lofts", rulesUrl: RULES_URL },
      { id: "tower-7", name: "Tower 7", rulesUrl: second },
    ]);
  });

  it.each([
    ["a URL without an id", RULES_URL],
    ["an empty id", `=${RULES_URL}`],
    ["an id with capital letters", `Harbor=${RULES_URL}`],
    ["an id with spaces", `harbor lofts=${RULES_URL}`],
    ["an id that ends with a dash", `harbor-=${RULES_URL}`],
    ["an id without a URL", "harbor-lofts="],
    ["a repeated id", `a=${RULES_URL},a=https://example.com/other.md`],
  ])("does not start with %s", (_case, list) => {
    expect(() => parseConfig({ ...minimalEnv, HOUSE_RULES_URLS: list })).toThrow("HOUSE_RULES_URLS must");
  });

  it("reads the LLM settings and the numbers", () => {
    const config = parseConfig({
      ...minimalEnv,
      ...llmEnv,
      LLM_TIMEOUT_MS: "5000",
      PASS_THRESHOLD_PCT: "80",
      PORT: "8080",
    });
    expect(config.llm).toEqual({
      provider: "openai-compatible",
      baseUrl: "https://llm.example.com/v1",
      apiKey: "test-key",
      model: "test-model",
      reviewModel: "test-model",
      timeoutMs: 5000,
    });
    expect(config.passThresholdPct).toBe(80);
    expect(config.port).toBe(8080);
  });

  it.each([
    ["HOUSE_RULES_URLS", { HOUSE_RULES_URLS: "" }],
    ["HOUSE_RULES_URLS", { HOUSE_RULES_URLS: " , " }],
    ["HOUSE_RULES_URLS", { HOUSE_RULES_URLS: "a=http://example.com/rules.md" }],
    ["HOUSE_RULES_URLS", { HOUSE_RULES_URLS: `a=${RULES_URL},b=not-a-url` }],
    ["HOUSE_RULES_URLS", { HOUSE_RULES_URLS: `a=${RULES_URL} b=https://example.com/other.md` }],
    ["HOUSE_RULES_URLS", { HOUSE_RULES_URLS: `a=${RULES_URL};b=https://example.com/other.md` }],
    ["OPS_TOKEN", { OPS_TOKEN: "" }],
    ["LLM_PROVIDER", { LLM_PROVIDER: "other" }],
    ["LLM_REASONING_EFFORT", { LLM_REASONING_EFFORT: "tiny" }],
    ["LLM_TIMEOUT_MS", { LLM_TIMEOUT_MS: "soon" }],
    ["LLM_TIMEOUT_MS", { LLM_TIMEOUT_MS: "0" }],
    ["LLM_TIMEOUT_MS", { LLM_TIMEOUT_MS: "99999999999" }],
    ["PASS_THRESHOLD_PCT", { PASS_THRESHOLD_PCT: "101" }],
    ["PORT", { PORT: "70000" }],
    ["LLM_BASE_URL", { ...llmEnv, LLM_BASE_URL: "" }],
    ["LLM_BASE_URL", { ...llmEnv, LLM_BASE_URL: "llm.example.com/v1" }],
    ["LLM_BASE_URL", { ...llmEnv, LLM_BASE_URL: "http://llm.example.com/v1" }],
    ["LLM_MODEL", { ...llmEnv, LLM_MODEL: "" }],
  ])("fails naming %s when the environment has %j", (key, override) => {
    expect(() => parseConfig({ ...minimalEnv, ...override })).toThrow(key);
  });

  it("accepts plain http only for a model running on this machine", () => {
    const localUrl = "http://localhost:11434/v1";
    const config = parseConfig({ ...minimalEnv, ...llmEnv, LLM_BASE_URL: localUrl });
    expect(config.llm.baseUrl).toBe(localUrl);
  });

  it("does not ask the fake provider for a URL or a model", () => {
    const config = parseConfig({ ...minimalEnv, LLM_PROVIDER: "fake", LLM_API_KEY: "leftover" });
    expect(config.llm.provider).toBe("fake");
  });

  it("reports every missing key at once", () => {
    expect(() => parseConfig({})).toThrow(/HOUSE_RULES_URLS[\s\S]*OPS_TOKEN/);
  });

  it("does not print the values it rejects, because they can be secrets", () => {
    const env = {
      ...minimalEnv,
      HOUSE_RULES_URLS: "secret-value",
      LLM_PROVIDER: "secret-value",
      LLM_BASE_URL: "secret-value",
    };
    expect(() => parseConfig(env)).toThrow(/^(?![\s\S]*secret-value)/);
  });
});

describe("LLM_REVIEW_MODEL", () => {
  it("is optional: without it, the main model reviews its own questions", () => {
    expect(parseConfig({ ...minimalEnv, ...llmEnv }).llm.reviewModel).toBe("test-model");
    expect(parseConfig({ ...minimalEnv, ...llmEnv, LLM_REVIEW_MODEL: "other-model" }).llm.reviewModel).toBe("other-model");
  });
});

describe("LLM_REASONING_EFFORT", () => {
  it("is optional, because not every model accepts it", () => {
    expect(parseConfig(minimalEnv).llm.reasoningEffort).toBeUndefined();
    expect(parseConfig({ ...minimalEnv, LLM_REASONING_EFFORT: "low" }).llm.reasoningEffort).toBe("low");
  });
});

describe(".env.example", () => {
  const file = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
  const example = parseEnv(file);

  it("lists exactly the keys the app reads", () => {
    expect(Object.keys(example).sort()).toEqual([...CONFIG_KEYS].sort());
  });

  it.each(["HOUSE_RULES_URLS", "OPS_TOKEN", "DATABASE_URL", "LLM_API_KEY"])("leaves %s empty", (key) => {
    expect(example[key]).toBe("");
  });
});
