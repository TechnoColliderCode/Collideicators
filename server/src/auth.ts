import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import type { ScryptOptions } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { createId, now, queryOne, run } from "./db.js";

const scryptAsync = (
  password: string,
  salt: Buffer,
  keylen: number,
  options: ScryptOptions,
): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, options, (error, derivedKey) => {
      if (error) {
        reject(error);
      } else {
        resolve(derivedKey);
      }
    });
  });

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;
const SESSION_TTL_DAYS = 30;

export interface UserRow {
  id: string;
  full_name: string;
  email: string;
  status: string;
  activity: string;
  password_hash: string;
  created_at: string;
}

export const hashPassword = async (password: string): Promise<string> => {
  const salt = randomBytes(16);
  const derived = await scryptAsync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("base64url")}$${derived.toString("base64url")}`;
};

export const verifyPassword = async (password: string, stored: string): Promise<boolean> => {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") {
    return false;
  }
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (n !== SCRYPT_N || r !== SCRYPT_R || p !== SCRYPT_P) {
    return false;
  }
  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(parts[4], "base64url");
    expected = Buffer.from(parts[5], "base64url");
  } catch {
    return false;
  }
  const actual = await scryptAsync(password, salt, expected.length, {
    N: n,
    r,
    p,
    maxmem: SCRYPT_MAXMEM,
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
};

/** Burn the same work as a real check so a missing account is not faster to probe. */
export const dummyPasswordCheck = async (password: string): Promise<void> => {
  await scryptAsync(password, randomBytes(16), SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  });
};

const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

export const createSession = (userId: string): string => {
  const token = `col_${randomBytes(32).toString("base64url")}`;
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();
  run(
    "INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
    [createId("session"), userId, hashToken(token), now(), expiresAt],
  );
  return token;
};

export const getUserByToken = (token: string): UserRow | null => {
  if (!token) {
    return null;
  }
  const row = queryOne<UserRow>(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
    [hashToken(token), now()],
  );
  return row ?? null;
};

export const deleteSession = (token: string): void => {
  run("DELETE FROM sessions WHERE token_hash = ?", [hashToken(token)]);
};

export const extractBearer = (req: Request): string | null => {
  const header = req.header("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
};

export const requireAuth = (req: Request, res: Response, next: NextFunction): void => {
  const token = extractBearer(req);
  const user = token ? getUserByToken(token) : null;
  if (!token || !user) {
    res.status(401).json({ error: "You need to sign in." });
    return;
  }
  res.locals.user = user;
  res.locals.token = token;
  next();
};

export const currentUser = (res: Response): UserRow => res.locals.user as UserRow;
export const currentToken = (res: Response): string => res.locals.token as string;
