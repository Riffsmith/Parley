import { eq } from "drizzle-orm";
import type { AuthUser } from "@parley/shared";
import type { Database } from "../db/client.ts";
import { sessions, users } from "../db/schema.ts";
import { hashPassword, verifyPassword } from "./password.ts";
import { generateSessionToken, hashSessionToken } from "./tokens.ts";
import type { LoginInput, RegistrationInput } from "./validation.ts";

// Accepted authentication decision: seven-day absolute session expiry.
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export class DuplicateEmailError extends Error {
  constructor() {
    super("Email is already registered");
    this.name = "DuplicateEmailError";
  }
}

type UserRow = {
  id: string;
  email: string;
  displayName: string;
  createdAt: Date;
};

function toAuthUser(row: UserRow): AuthUser {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    createdAt: row.createdAt.toISOString(),
  };
}

function hasPgErrorCode(error: unknown, code: string): boolean {
  let current: unknown = error;
  for (
    let depth = 0;
    depth < 4 && typeof current === "object" && current !== null;
    depth += 1
  ) {
    const candidate = current as { code?: unknown; cause?: unknown };
    if (candidate.code === code) {
      return true;
    }
    current = candidate.cause;
  }
  return false;
}

/**
 * Inserts a user with a hashed password. The database unique constraint on
 * normalized email is the authority for duplicates, so concurrent registrations
 * for the same address cannot both succeed.
 */
export async function registerUser(
  database: Database,
  input: RegistrationInput,
): Promise<AuthUser> {
  const passwordHash = await hashPassword(input.password);
  try {
    const [row] = await database
      .insert(users)
      .values({
        email: input.email,
        displayName: input.displayName,
        passwordHash,
      })
      .returning({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        createdAt: users.createdAt,
      });
    if (!row) {
      throw new Error("User insert returned no row");
    }
    return toAuthUser(row);
  } catch (error) {
    if (hasPgErrorCode(error, "23505")) {
      throw new DuplicateEmailError();
    }
    throw error;
  }
}

let dummyHashPromise: Promise<string> | null = null;

// Unknown emails still perform one scrypt verification so login timing does not
// trivially reveal whether an address is registered.
function getDummyHash(): Promise<string> {
  dummyHashPromise ??= hashPassword("parley-timing-equalizer");
  return dummyHashPromise;
}

export async function verifyCredentials(
  database: Database,
  input: LoginInput,
): Promise<AuthUser | null> {
  const [row] = await database
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      createdAt: users.createdAt,
      passwordHash: users.passwordHash,
    })
    .from(users)
    .where(eq(users.email, input.email))
    .limit(1);
  if (!row) {
    await verifyPassword(input.password, await getDummyHash());
    return null;
  }
  const valid = await verifyPassword(input.password, row.passwordHash);
  if (!valid) {
    return null;
  }
  return toAuthUser(row);
}

export async function createSession(
  database: Database,
  userId: string,
): Promise<{ token: string; expiresAt: Date }> {
  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await database.insert(sessions).values({
    userId,
    tokenHash: hashSessionToken(token),
    expiresAt,
  });
  return { token, expiresAt };
}

/**
 * Resolves a raw bearer token to an authenticated user. Expired sessions are
 * deleted and rejected rather than merely filtered out.
 */
export async function findSessionUser(
  database: Database,
  token: string,
): Promise<AuthUser | null> {
  const tokenHash = hashSessionToken(token);
  const [row] = await database
    .select({
      sessionId: sessions.id,
      expiresAt: sessions.expiresAt,
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      createdAt: users.createdAt,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(eq(sessions.tokenHash, tokenHash))
    .limit(1);
  if (!row) {
    return null;
  }
  if (row.expiresAt.getTime() <= Date.now()) {
    await database.delete(sessions).where(eq(sessions.id, row.sessionId));
    return null;
  }
  return toAuthUser(row);
}

export async function deleteSessionByToken(
  database: Database,
  token: string,
): Promise<void> {
  await database
    .delete(sessions)
    .where(eq(sessions.tokenHash, hashSessionToken(token)));
}
