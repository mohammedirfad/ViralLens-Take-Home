import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import { AppError, ValidationError } from "./errors.js";
import { logger } from "./logger.js";

export const errorHandler: ErrorRequestHandler = (
  error: unknown,
  req,
  res,
  next,
) => {
  if (res.headersSent) return next(error);

  let appError = error instanceof AppError ? error : undefined;
  const parseError = error as { type?: string; status?: number };
  if (!appError && parseError?.type === "entity.parse.failed")
    appError = new AppError(
      400,
      "Invalid request",
      "We couldn't read this request. Check its format and try again.",
      "INVALID_JSON",
    );
  if (!appError && parseError?.type === "entity.too.large")
    appError = new AppError(
      413,
      "Request is too large",
      "This request is too large. Reduce its size and try again.",
      "REQUEST_TOO_LARGE",
    );
  if (error instanceof ZodError) {
    const fields: Record<string, string[]> = {};
    for (const issue of error.issues) {
      const key = issue.path.join(".") || "_form";
      const messages = fields[key] ?? [];
      messages.push(issue.message);
      fields[key] = messages;
    }
    appError = new ValidationError(fields);
  }

  if (appError) {
    if (appError.status >= 500)
      logger.error({ err: error, requestId: req.id }, "Request failed");
    res
      .status(appError.status)
      .type("application/problem+json")
      .json({
        type: `https://virallens.app/problems/${appError.code.toLowerCase()}`,
        title: appError.title,
        status: appError.status,
        detail: appError.message,
        instance: req.path,
        requestId: req.id,
        ...(appError.fields ? { errors: appError.fields } : {}),
      });
    return;
  }

  logger.error(
    { err: error, requestId: req.id, path: req.path },
    "Unhandled request error",
  );
  res.status(500).type("application/problem+json").json({
    type: "https://virallens.app/problems/internal-error",
    title: "Something went wrong",
    status: 500,
    detail:
      "We couldn't complete that request. Please try again. If it keeps happening, contact support with the reference below.",
    instance: req.path,
    requestId: req.id,
  });
};
