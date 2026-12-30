import { describe, expect, it } from "vitest";
import { buildPrompt } from "../src/quiz/prompt.ts";

const promptFor = (count: number, criticalCount: number, multiCount: number, acceptedTexts: string[] = []) =>
  buildPrompt({ markdown: "## Noise\n\n- Be quiet.", count, criticalCount, multiCount, acceptedTexts });

describe("buildPrompt", () => {
  it("asks for the full bank with 2 multi questions and 4 critical ones", () => {
    const { system, user } = promptFor(12, 4, 2);

    expect(system).toContain("Use ONLY the house rules provided");
    expect(user).toContain("- Be quiet.");
    expect(user).toContain("Write 12 questions.");
    expect(user).toContain('At least 2 questions must be "multi"');
    expect(user).toContain("Use each sentence of the rules for only one question.");
    expect(user).toContain('never write an option that refers to other options, such as "Both A and B"');
    expect(user).toContain("At least 4 questions must be about rules");
    expect(user).toContain("Do not repeat these questions: none");
  });

  it("asks for no multi questions when the bank has enough or there is no room for them", () => {
    const { user } = promptFor(1, 1, 0);
    expect(user).toContain("Write 1 question.");
    expect(user).toContain("At least 1 question must be about rules");
    expect(user).not.toContain('must be "multi"');
  });

  it("asks for no critical questions when the bank has enough", () => {
    const { user } = promptFor(3, 0, 1, ["When do quiet hours start?"]);
    expect(user).toContain("Do not write questions about rules");
    expect(user).toContain('At least 1 question must be "multi"');
    expect(user).toContain('["When do quiet hours start?"]');
  });
});
