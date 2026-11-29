import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { readPackage, type Package } from "./repo.ts";

/** The package manager a checkout installs with: npm where it keeps only package-lock.json. */
export type Manager = "bun" | "npm";
export const managerOf = (root: string): Manager | undefined =>
  existsSync(join(root, "bun.lock"))
    ? "bun"
    : existsSync(join(root, "package-lock.json"))
      ? "npm"
      : undefined;
export const lockfileOf = (manager: Manager) =>
  manager === "bun" ? "bun.lock" : "package-lock.json";
/** The install that puts node_modules back on the committed lockfile. */
export const frozenInstall = (manager: Manager): [string, ...string[]] =>
  manager === "bun" ? ["bun", "install", "--frozen-lockfile"] : ["npm", "ci"];

const FIELDS = ["dependencies", "devDependencies", "optionalDependencies"] as const;

/** Each dependency whose spec differs between two manifests, as "name from -> to". */
export function changedSpecs(before: Package, after: Package): string[] {
  return FIELDS.flatMap((field) =>
    Object.entries((after[field] ?? {}) as Record<string, string>).flatMap(([name, spec]) => {
      const was = ((before[field] ?? {}) as Record<string, string>)[name];
      return was !== undefined && was !== spec ? [`${name} ${was} -> ${spec}`] : [];
    }),
  );
}

type Run = (command: [string, ...string[]]) => boolean;

/** npm's newest release of each outdated direct dependency, a prerelease left out, by field. */
function npmLatest(root: string, pkg: Package) {
  const outdated = spawnSync("npm", ["outdated", "--json"], { cwd: root, encoding: "utf8" });
  const rows = JSON.parse(outdated.stdout || "{}") as Record<string, { latest?: string }>;
  const picks = { dependencies: [] as string[], devDependencies: [] as string[] };
  for (const [name, { latest }] of Object.entries(rows)) {
    if (!latest || latest.includes("-")) continue;
    for (const field of ["dependencies", "devDependencies"] as const) {
      const spec = (pkg[field] as Record<string, string> | undefined)?.[name];
      // An alias or a git, file or URL spec is no registry version to raise.
      if (spec && /^[\^~]?\d/.test(spec)) picks[field].push(`${name}@${latest}`);
    }
  }
  return picks;
}

/**
 * Raises every external dependency to its newest release, majors included, and fixes the
 * advisories a release fixes. Our own Git pins stay: neither manager raises a Git spec. Returns
 * whether every call succeeded, then whether a high advisory is still open.
 */
export function raiseExternal(root: string, manager: Manager, run: Run) {
  let ok = true;
  // An audit fix exits 1 where a dependent's range blocks the fix: the audit below decides.
  if (manager === "bun") {
    ok = run(["bun", "update", "--latest"]);
    run(["bun", "audit", "fix"]);
  } else {
    const picks = npmLatest(root, readPackage(root));
    if (picks.dependencies.length)
      ok = run(["npm", "install", "--save-exact", ...picks.dependencies]);
    if (picks.devDependencies.length)
      ok = run(["npm", "install", "--save-exact", "--save-dev", ...picks.devDependencies]) && ok;
    run(["npm", "audit", "fix"]);
  }
  // A failed registry call exits 1 like a finding: either way an agent reads the output.
  const advisory = !run([manager, "audit", "--audit-level=high"]);
  return { ok, advisory };
}

/** The checks a checkout without a `check` script names for itself, each that it defines. */
export function ownChecks(pkg: Package, manager: Manager): [string, ...string[]][] {
  const scripts = pkg.scripts ?? {};
  return ["lint", "typecheck", "test", "build"]
    .filter((name) => scripts[name])
    .map((name) => [manager, "run", name]);
}
