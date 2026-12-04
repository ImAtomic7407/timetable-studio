import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

/**
 * A new PrismaClient on DATABASE_URL. Since Prisma 7 the client talks to
 * Postgres through the `pg` driver (an "adapter") instead of its own engine,
 * and the address no longer lives in schema.prisma. Read at call time, so
 * whatever sets DATABASE_URL (a .env loaded in index.ts, dev-local, the
 * embedded-Postgres wrapper around the tests) must run first.
 */
export function newPrismaClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set, so there is no database to connect to.");
  // Give up on a connection after 5 s, as Prisma's own engine did, instead of waiting forever.
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, connectionTimeoutMillis: 5_000 }) });
}
