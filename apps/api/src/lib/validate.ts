import type { RequestHandler } from "express";
import type { ZodType } from "zod";
import { ValidationError } from "./errors.js";

export function validateBody<T>(schema: ZodType<T>): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      const fields: Record<string, string[]> = {};
      for (const issue of result.error.issues) {
        const key = issue.path.join(".") || "_form";
        const messages = fields[key] ?? [];
        messages.push(issue.message);
        fields[key] = messages;
      }
      return next(new ValidationError(fields));
    }
    req.body = result.data;
    next();
  };
}
