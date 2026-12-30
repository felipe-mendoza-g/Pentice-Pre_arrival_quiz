import { createHash } from "node:crypto";

export interface FetchedRules {
  url: string;
  contentHash: string;
  markdown: string;
  /** When the download started. */
  fetchedAt: Date;
}

/** The rules could not be read. The message is safe to show to operations. */
export class RulesFetchError extends Error {
  override name = "RulesFetchError";
}

type FetchFn = (url: string, options: { signal: AbortSignal; redirect: "manual" }) => Promise<Response>;

const MAX_KILOBYTES = 200;
const DEFAULT_TIMEOUT_MS = 10_000;

/** Downloads a rules file. Tests replace fetchFn, so they do not depend on the internet. */
export async function fetchRules(
  url: string,
  { fetchFn = fetch, timeoutMs = DEFAULT_TIMEOUT_MS }: { fetchFn?: FetchFn; timeoutMs?: number } = {},
): Promise<FetchedRules> {
  if (new URL(url).protocol !== "https:") throw new RulesFetchError("The rules URL must use https");
  const fetchedAt = new Date();
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    // Redirects are not followed: they could lead to a URL that is not in the configured list.
    const response = await fetchFn(url, { signal, redirect: "manual" });
    const problem = findProblem(response);
    if (problem) {
      await response.body?.cancel();
      throw new RulesFetchError(problem);
    }
    const markdown = await readLimited(response);
    if (!markdown.trim()) throw new RulesFetchError("The rules file is empty");
    if (markdown.includes("\0")) throw new RulesFetchError("The rules file is not a text file");
    return { url, markdown, contentHash: hashRules(markdown), fetchedAt };
  } catch (error) {
    if (error instanceof RulesFetchError) throw error;
    if (signal.aborted) throw new RulesFetchError(`The rules file took longer than ${timeoutMs} ms`);
    throw new RulesFetchError(`The rules file could not be downloaded${networkCode(error)}`, { cause: error });
  }
}

/** fetch hides the real reason, such as ENOTFOUND, in the cause of its error. */
function networkCode(error: unknown): string {
  const cause = error instanceof Error ? error.cause : undefined;
  return cause instanceof Error && "code" in cause ? ` (${cause.code})` : "";
}

/** Blank space at the end is ignored: some editors and sites remove the final newline. */
function hashRules(markdown: string): string {
  return createHash("sha256").update(markdown.trimEnd()).digest("hex");
}

function findProblem(response: Response): string | undefined {
  if (!response.ok) return `The rules URL answered with status ${response.status}`;
  const type = response.headers.get("content-type") ?? "text/plain";
  const isRawText = type.startsWith("text/") && !type.startsWith("text/html");
  return isRawText ? undefined : `The rules URL must point to the raw text file, not to ${type}`;
}

/** Counts bytes while reading, so a huge file is not loaded in full. */
async function readLimited(response: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for await (const chunk of response.body ?? []) {
    bytes += chunk.byteLength;
    if (bytes > MAX_KILOBYTES * 1024) throw new RulesFetchError(`The rules file is larger than ${MAX_KILOBYTES} KB`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
