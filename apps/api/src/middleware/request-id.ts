import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";

export const addRequestId: RequestHandler = (req, res, next) => {
  req.id = randomUUID();
  res.setHeader("X-Request-Id", req.id);
  next();
};
