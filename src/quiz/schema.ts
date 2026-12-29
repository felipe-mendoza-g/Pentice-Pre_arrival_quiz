import { z } from "zod";

const filledText = z.string().refine((text) => text.trim() !== "", "must not be blank");

const optionIndex = z.int().min(0).max(3);

/** One question as the LLM sends it. "correct" holds 0-based indexes into "options". */
export const draftQuestionSchema = z.object({
  text: filledText,
  kind: z.enum(["single", "multi"]),
  section: filledText,
  quote: filledText,
  options: z.array(filledText).length(4),
  correct: z.array(optionIndex).refine((indexes) => new Set(indexes).size === indexes.length, "must not repeat"),
});

/** Questions stay unknown here so that one bad question does not discard the others. */
export const llmAnswerSchema = z.object({ questions: z.array(z.unknown()) });

export type DraftQuestion = z.infer<typeof draftQuestionSchema>;
