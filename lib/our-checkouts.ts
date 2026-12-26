import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { ourRepository } from "./repo.ts";

/** Git's output in a folder, "" where the command fails. */
type GitOut = (cwd: string, args: string[]) => string;

// A fixture's or a template's lockfile pins what a test or a new repository starts from.
const HELD_AS_WRITTEN = /(^|\/)(__fixtures__|fixtures?|templates?)(\/|$)/;

/** The folders of a checkout that install packages of their own: the root ("") where it has a
 * package.json, then each folder that tracks a package.json beside its own lockfile. */
export function packageFolders(gitOut: GitOut, dir: string): string[] {
  const tracked = new Set(gitOut(dir, ["ls-files", "-z"]).split("\0"));
  const nested = [...tracked]
    .filter((path) => path.endsWith("/package.json"))
    .map((path) => dirname(path))
    .filter((folder) => !HELD_AS_WRITTEN.test(folder))
    .filter((folder) =>
      ["bun.lock", "package-lock.json"].some((lock) => tracked.has(`${folder}/${lock}`)),
    );
  return [...(existsSync(join(dir, "package.json")) ? [""] : []), ...nested.sort()];
}

/** Every checkout under root whose origin is one of our repositories and that has a package folder:
 * a directory holding .git as a directory, so a linked worktree is left to its session. */
export function ourCheckouts(gitOut: GitOut, dir: string, depth: number): string[] {
  if (existsSync(join(dir, ".git")) && statSync(join(dir, ".git")).isDirectory())
    return ourRepository(gitOut(dir, ["remote", "get-url", "origin"])) &&
      packageFolders(gitOut, dir).length
      ? [dir]
      : [];
  if (!depth) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() && entry.name !== "node_modules" && !entry.name.startsWith("."),
    )
    .flatMap((entry) => ourCheckouts(gitOut, join(dir, entry.name), depth - 1));
}
