import { execSync } from "node:child_process";

/** One-time: build the schema in the throwaway DB and seed the owned tables. */
export default function setup() {
  execSync("npx prisma migrate deploy", { stdio: "inherit" });
  execSync("npx prisma db seed", { stdio: "inherit" });
}
