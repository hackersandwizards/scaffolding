import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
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
 * advisories a release fixes, each held package left at the version the checkout installs. Our own
 * Git pins stay: neither manager raises a Git spec. Returns whether every call succeeded, then
 * whether a high advisory is still open.
 */
export function raiseExternal(
  { root, manager, held = [] }: { root: string; manager: Manager; held?: string[] },
  run: Run,
) {
  let ok = true;
  const pkg = readPackage(root);
  // An audit fix exits 1 where a dependent's range blocks the fix: the audit below decides.
  if (manager === "bun") {
    // Named, bun raises only those: every registry dependency but the held ones.
    const names = held.length
      ? FIELDS.flatMap((field) =>
          Object.entries((pkg[field] ?? {}) as Record<string, string>)
            .filter(([name, spec]) => /^[\^~]?\d/.test(spec) && !held.includes(name))
            .map(([name]) => name),
        )
      : [];
    ok = !held.length || names.length ? run(["bun", "update", "--latest", ...names]) : true;
    run(["bun", "audit", "fix"]);
  } else {
    const picks = npmLatest(root, pkg);
    for (const field of ["dependencies", "devDependencies"] as const)
      picks[field] = picks[field].filter((pick) => !held.includes(pick.replace(/@[^@]*$/, "")));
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

/**
 * The raised packages to hold so the gate goes green, each with the red line of the gate that
 * showed it breaks; undefined where holding every one of them still leaves the gate red.
 * `gate(held)` raises all but `held` and answers the red line, or undefined where green; the gate
 * with nothing held was red with `firstRed`. Each search raises a prefix of the rest and halves it
 * until one package turns the gate red: about log2(n) gates per held package.
 */
export async function findHolds(
  names: string[],
  firstRed: string,
  gate: (held: string[]) => Promise<string | undefined>,
): Promise<Map<string, string> | undefined> {
  const seen = new Map<string, string | undefined>([["", firstRed]]);
  const gated = async (held: string[]) => {
    const key = [...held].sort().join(" ");
    if (!seen.has(key)) seen.set(key, await gate(held));
    return seen.get(key);
  };
  const holds = new Map<string, string>();
  // Each round holds one more package, so a gate that answers inconsistently ends too.
  for (let round = 0; round < names.length; round++) {
    const rest = names.filter((name) => !holds.has(name));
    // Raising rest[0, k) is red at k = hi and taken as green at k = lo.
    const raising = (k: number) => [...holds.keys(), ...rest.slice(k)];
    let [lo, hi] = [0, rest.length];
    let red = (await gated(raising(hi))) ?? "";
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      const line = await gated(raising(mid));
      if (line === undefined) lo = mid;
      else [hi, red] = [mid, line];
    }
    // Red with every package held is no raise's doing.
    if (lo === 0 && (await gated(raising(0))) !== undefined) return undefined;
    holds.set(rest[hi - 1] ?? "", red);
    if ((await gated([...holds.keys()])) === undefined) return holds;
  }
  return undefined;
}

/** The line of a gate's output that names its failure, else its last line. */
export function redLine(out: string) {
  const lines = stripVTControlCharacters(out)
    .split("\n")
    .map((line) => line.trim())
    // `$ <script>` is bun echoing the command it runs.
    .filter((line) => line && !line.startsWith("$ "));
  // The cause a test runner names, then an error with its message, then any line naming an error.
  const first = (pattern: RegExp) => lines.find((line) => pattern.test(line));
  return (
    first(/^Caused by: /) ??
    first(/\b[A-Za-z]*Error: \S/) ??
    first(/\b[A-Za-z]*Error\b|\berror\b/) ??
    lines.at(-1) ??
    "no output"
  ).slice(0, 200);
}

/**
 * Puts each package `scaffolding.hold` names back on its spec where the raise took it to the
 * release the hold names: the raise skips that one and takes the next. Returns the names put back.
 */
export function keepHeldReleases(before: Package, raised: Package) {
  const kept: string[] = [];
  for (const [name, release] of Object.entries(before.scaffolding?.hold ?? {}))
    for (const field of FIELDS) {
      const was = (before[field] as Record<string, string> | undefined)?.[name];
      const now = (raised[field] as Record<string, string> | undefined)?.[name];
      if (was === undefined || now?.replace(/^[\^~]/, "") !== release) continue;
      (raised[field] as Record<string, string>)[name] = was;
      kept.push(`${name}: ${release} held (scaffolding.hold), kept ${was}`);
    }
  return kept;
}
