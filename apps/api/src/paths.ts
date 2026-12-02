import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The repository root (the Forge site folder in production): the nearest folder above this file with
 * pnpm-workspace.yaml. Works from src/ under tsx and from the bundled dist/ under plain node (D30).
 */
function findRoot(): string {
  for (const start of [dirname(fileURLToPath(import.meta.url)), process.cwd()]) {
    let dir = resolve(start);
    for (;;) {
      if (existsSync(join(dir, "pnpm-workspace.yaml"))) return dir;
      const up = dirname(dir);
      if (up === dir) break;
      dir = up;
    }
  }
  throw new Error("Cannot find the repository root (no pnpm-workspace.yaml above the API or the working directory)");
}

const ROOT = findRoot();

/** A path inside the repository. */
export const repoPath = (p: string) => join(ROOT, p);

/** Load the repository's .env when it exists. Variables already in the environment win (Node never overwrites them). */
export function loadDotEnv(): void {
  const file = repoPath(".env");
  if (existsSync(file)) process.loadEnvFile(file);
}
