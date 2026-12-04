import { defineConfig } from "prisma/config";

/**
 * Prisma 7 reads its settings here instead of package.json and schema.prisma,
 * and no longer loads backend/.env by itself, so it is loaded here as in
 * src/index.ts. An address already set (dev-local, the embedded-Postgres test
 * wrapper, the shell) wins over the file. `prisma generate` needs no
 * database, so an unset address is fine until a command connects.
 */
try {
  process.loadEnvFile();
} catch {
  // no .env: rely on an already-exported DATABASE_URL
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    url: process.env.DATABASE_URL ?? "",
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});
