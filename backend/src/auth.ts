import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import type { CookieOptions } from "express";
import { jwtVerify, SignJWT } from "jose";

// ---------- Passwords ----------

// scrypt is slow on purpose and needs a lot of memory, so guessing passwords from a stolen
// hash is expensive. N is the cost: 2^16 needs 64 MB and takes about a tenth of a second.
const SCRYPT = { N: 2 ** 16, r: 8, p: 1 };
const KEY_LENGTH = 64;

function deriveKey(password: string, salt: Buffer, params: typeof SCRYPT): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // maxmem must be above the memory scrypt needs (128 * N * r bytes).
    const options = { ...params, maxmem: 256 * params.N * params.r };
    scrypt(password, salt, KEY_LENGTH, options, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

/**
 * Hashes a password with a new random salt. The result holds everything needed to check it
 * later: "scrypt$N$r$p$salt$hash". Keeping the settings in it means they can be raised later
 * without breaking older hashes.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt, SCRYPT);
  const { N, r, p } = SCRYPT;
  return ["scrypt", N, r, p, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, N, r, p, salt, hash] = stored.split("$");
  if (kind !== "scrypt" || !salt || !hash) {
    return false;
  }
  const expected = Buffer.from(hash, "base64");
  const key = await deriveKey(password, Buffer.from(salt, "base64"), {
    N: Number(N),
    r: Number(r),
    p: Number(p),
  });
  // Compares in constant time, so the time taken does not reveal how much of it matched.
  return key.length === expected.length && timingSafeEqual(key, expected);
}

// ---------- Session tokens (JWT) ----------

function loadSecret(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("JWT_SECRET must be set and at least 32 characters long");
  }
  return new TextEncoder().encode(secret);
}

// Read once at start-up, so a missing secret stops the server straight away.
const secret = loadSecret();

const SESSION_HOURS = 24;

/** A signed token that says which user this is. Anyone can read it, but nobody can change it. */
export function createToken(userId: number): Promise<string> {
  return new SignJWT()
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(userId))
    .setIssuedAt()
    .setExpirationTime(`${SESSION_HOURS}h`)
    .sign(secret);
}

/** The user id in a token, or null if the token is forged, changed or expired. */
export async function readToken(token: string): Promise<number | null> {
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ["HS256"] });
    const userId = Number(payload.sub);
    return Number.isInteger(userId) && userId > 0 ? userId : null;
  } catch {
    return null;
  }
}

// ---------- Cookie ----------

export const SESSION_COOKIE = "session";

export const sessionCookie: CookieOptions = {
  httpOnly: true, // page scripts cannot read it, so an injected script cannot steal it
  sameSite: "strict", // not sent with requests that start on another site
  secure: process.env.NODE_ENV === "production", // HTTPS only once deployed
  path: "/api",
};

export const SESSION_MAX_AGE_MS = SESSION_HOURS * 60 * 60 * 1000;