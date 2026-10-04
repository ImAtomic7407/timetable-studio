import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { loadCsSchoolConfig } from "../../shared/timetable-core/src/csSchool.ts";
import { buildSolverInput } from "../../shared/timetable-core/src/solverInput.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const config = loadCsSchoolConfig();
const input = buildSolverInput(config, {}, { timeLimitSeconds: 60 });

const targetDir = path.resolve(__dirname, "../../solver/tests/v2/fixtures");
fs.mkdirSync(targetDir, { recursive: true });

const targetPath = path.join(targetDir, "cs_school.json");
fs.writeFileSync(targetPath, JSON.stringify(input, null, 2), "utf-8");

console.log(`Exported CS school solver fixture to ${targetPath}`);
