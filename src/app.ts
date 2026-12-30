import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { ZodError } from "zod";
import { ApiError } from "./api/errors.ts";
import { registerRoutes, type Services } from "./api/routes.ts";
import { AttemptError, type AttemptErrorKind } from "./attempts.ts";
import { RulesFetchError } from "./sources/fetchRules.ts";

const ATTEMPT_STATUS: Record<AttemptErrorKind, number> = {
  not_found: 404,
  quiz_unavailable: 503,
  already_submitted: 409,
  invalid_answer: 422,
  unanswered: 422,
  not_submitted: 409,
  already_passed: 409,
  already_retaken: 409,
};

/** Builds the API without opening a port, so that tests can use it directly. It logs only when logTo is given. */
export function buildApp(services: Services, logTo?: { write(line: string): void }): FastifyInstance {
  const logger = logTo ? { stream: logTo, serializers: { req: describeRequest } } : false;
  // A URL that Fastify cannot read fails before the error handler, so it needs the function here too.
  const app = Fastify({ logger, frameworkErrors: sendError });
  app.setNotFoundHandler(() => {
    throw new ApiError(404, "not_found", "This route does not exist");
  });
  app.setErrorHandler(sendError);
  registerRoutes(app, services);
  return app;
}

function sendError(error: unknown, request: FastifyRequest, reply: FastifyReply) {
  const known = toApiError(error);
  if (!known) request.log.error({ err: describeError(error) });
  const { status, code, message, details } = known ?? new ApiError(500, "internal", "Something went wrong");
  return reply.status(status).send({ error: code, message, ...details });
}

/** Without the query string, which can have a reservation code. */
function describeRequest({ method, url }: { method: string; url: string }) {
  return { method, url: url.split("?")[0] };
}

/** Only these fields: database errors also carry the values of the row, such as the guest's last name. */
function describeError(error: unknown) {
  const { name, code, message, stack } = error as Error & { code?: string };
  return { name, code, message, stack };
}

/** Errors with a message that is safe to show. Any other error is only logged. */
function toApiError(error: unknown): ApiError | undefined {
  if (error instanceof ApiError) return error;
  if (error instanceof AttemptError) {
    const { kind, message, attemptId } = error;
    return new ApiError(ATTEMPT_STATUS[kind], kind, message, attemptId ? { attemptId } : undefined);
  }
  if (error instanceof RulesFetchError) return new ApiError(502, "rules_unavailable", error.message);
  if (error instanceof ZodError) {
    const problems = error.issues.map((issue) => [issue.path.join("."), issue.message].filter(Boolean).join(": "));
    return new ApiError(400, "invalid_request", problems.join("; "));
  }
  // Fastify's own errors, such as a body that is not JSON or is too large.
  const { statusCode = 500, message } = error as FastifyError;
  return statusCode < 500 ? new ApiError(statusCode, "invalid_request", message) : undefined;
}
