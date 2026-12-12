import { randomBytes } from "node:crypto";
import { signInSchema, signUpSchema } from "@virallens/shared";
import argon2 from "argon2";
import { Router } from "express";
import type { QueryResult } from "pg";
import { env } from "../../config/env.js";
import { pool } from "../../db/pool.js";
import { ConflictError, UnauthorizedError } from "../../lib/errors.js";
import { validateBody } from "../../lib/validate.js";
import { requireAuth } from "./auth.middleware.js";
import { hashSessionToken } from "./session.js";

export const authRouter = Router();
const cookieOptions = {
  httpOnly: true,
  secure: env.COOKIE_SECURE,
  sameSite: "strict" as const,
  path: "/",
  maxAge: 1000 * 60 * 60 * 24 * 14,
};

async function createSession(userId: string, res: import("express").Response) {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashSessionToken(token);
  await pool.query(
    "INSERT INTO sessions(user_id, token_hash, expires_at) VALUES($1,$2,now()+interval '14 days')",
    [userId, tokenHash],
  );
  res.cookie("vl_session", token, cookieOptions);
}

authRouter.post("/signup", validateBody(signUpSchema), async (req, res) => {
  const { email, password } = signUpSchema.parse(req.body);
  const passwordHash = await argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
  let result: QueryResult<{ id: string; email: string }>;
  try {
    result = await pool.query<{ id: string; email: string }>(
      "INSERT INTO users(email,password_hash) VALUES($1,$2) RETURNING id,email",
      [email, passwordHash],
    );
  } catch (error) {
    if ((error as { code?: string }).code === "23505")
      throw new ConflictError(
        "An account with this email already exists. Sign in or use a different email.",
      );
    throw error;
  }
  const user = result.rows[0];
  if (!user)
    throw new Error("Account creation completed without returning an account.");
  await createSession(user.id, res);
  res.status(201).json({ user });
});

authRouter.post("/signin", validateBody(signInSchema), async (req, res) => {
  const { email, password } = signInSchema.parse(req.body);
  const result = await pool.query<{
    id: string;
    email: string;
    password_hash: string;
  }>("SELECT id,email,password_hash FROM users WHERE email=$1", [email]);
  const user = result.rows[0];
  if (!user || !(await argon2.verify(user.password_hash, password)))
    throw new UnauthorizedError("Email or password is incorrect.");
  await createSession(user.id, res);
  res.json({ user: { id: user.id, email: user.email } });
});

authRouter.post("/signout", requireAuth, async (req, res) => {
  const raw = req.cookies?.vl_session as string | undefined;
  if (raw)
    await pool.query("DELETE FROM sessions WHERE token_hash=$1", [
      hashSessionToken(raw),
    ]);
  res.clearCookie("vl_session", { ...cookieOptions, maxAge: undefined });
  res.status(204).end();
});

authRouter.get("/me", requireAuth, (req, res) => res.json({ user: req.user }));
