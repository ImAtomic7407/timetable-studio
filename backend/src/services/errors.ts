import { Prisma } from "@prisma/client";

/**
 * Domain-level errors, independent of HTTP. The HTTP layer maps `status` onto
 * a response code; the services never import express. Every error a caller
 * should handle differently gets its own class so `instanceof` works.
 */
export class ServiceError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    /** Extra facts the caller needs to act on the error, sent alongside the message. */
    readonly details?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

/** The row you asked for isn't there. */
export class NotFoundError extends ServiceError {
  constructor(entity: string, id: string) {
    super(`${entity} ${id} not found`, 404, "not_found");
  }
}

/** The input broke a domain rule the schema itself cannot express. */
export class ValidationError extends ServiceError {
  constructor(message: string) {
    super(message, 422, "validation_failed");
  }
}

/** The write can't happen given other rows: duplicate key, or a row still referenced. */
export class ConflictError extends ServiceError {
  constructor(message: string) {
    super(message, 409, "conflict");
  }
}

/** No valid credentials: not logged in, or the token is missing/expired/revoked. */
export class UnauthorizedError extends ServiceError {
  constructor(message = "Authentication required") {
    super(message, 401, "unauthorized");
  }
}

/**
 * A sign-in card was refused. Each reason has its own code so the person at the
 * door learns what to do next — a replaced card and a broken system looked the
 * same before. Only the genuine holder of a card ever sees "replaced": finding
 * the card needs its full secret, so a guess learns nothing.
 */
export class CardRefusedError extends ServiceError {
  constructor(code: "card_unknown" | "card_replaced" | "account_off", message: string) {
    super(message, 401, code);
  }
}

/** Logged in, but this account's role does not hold the required permission. */
export class ForbiddenError extends ServiceError {
  constructor(message = "You do not have permission to do that") {
    super(message, 403, "forbidden");
  }
}

/** Signed in, but still on a password somebody else saw: nothing else until it is changed. */
export class MustChangePasswordError extends ServiceError {
  constructor() {
    super("Choose your own password before you go on", 403, "must_change_password");
  }
}

/**
 * Translate the Prisma errors we expect into our own, so callers and the HTTP
 * layer never pattern-match on Prisma's `P20xx` codes. Anything unrecognised is
 * re-thrown untouched — an unexpected error should surface, not be swallowed.
 */
export function mapPrismaError(e: unknown): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    if (e.code === "P2002") {
      const target = (e.meta?.target as string[] | string | undefined) ?? "field";
      const fields = Array.isArray(target) ? target.join(", ") : String(target);
      throw new ConflictError(`A record with the same ${fields} already exists`);
    }
    if (e.code === "P2025") {
      throw new NotFoundError("Record", "(referenced)");
    }
    if (e.code === "P2003") {
      throw new ConflictError("This record is still referenced by other records, or points at one that doesn't exist");
    }
  }
  throw e;
}
