import type { Request, RequestHandler } from "express";
import { pool } from "../../db/pool.js";
import { UnauthorizedError } from "../../lib/errors.js";
import { hashSessionToken } from "./session.js";

export const requireAuth: RequestHandler = async (req, _res, next) => {
  try {
    const raw = req.cookies?.vl_session as string | undefined;
    if (!raw) throw new UnauthorizedError();
    const tokenHash = hashSessionToken(raw);
    const result = await pool.query<{ id: string; email: string }>(
      `SELECT u.id, u.email FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at > now()`,
      [tokenHash],
    );
    const user = result.rows[0];
    if (!user)
      throw new UnauthorizedError(
        "Your session expired. Sign in again to continue.",
      );
    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
};

export function authenticatedUserId(req: Request): string {
  if (!req.user) throw new UnauthorizedError();
  return req.user.id;
}
