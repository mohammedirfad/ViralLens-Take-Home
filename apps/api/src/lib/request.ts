import type { Request } from "express";
import type { User } from "../modules/auth/auth.types.js";

declare global {
  namespace Express {
    interface Request {
      id: string;
      user?: User;
    }
  }
}

export function requestId(req: Request): string {
  return String(req.id);
}
