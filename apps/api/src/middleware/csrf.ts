import type { RequestHandler } from "express";
import { env } from "../config/env.js";
import { ForbiddenError } from "../lib/errors.js";

const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);
export const csrfProtection: RequestHandler = (req, _res, next) => {
  if (safeMethods.has(req.method)) return next();
  if (
    req.get("origin") !== env.WEB_ORIGIN ||
    req.get("x-csrf-protection") !== "1"
  ) {
    return next(
      new ForbiddenError(
        "This request could not be verified. Refresh the page and try again.",
      ),
    );
  }
  next();
};
