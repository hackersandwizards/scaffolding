import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ourRepository, readPackage, type Package } from "./repo.ts";

/** The packages that check a repository rather than ship in it: their raise reaches no built page. */
export const TOOL_PACKAGES = new Set([
  "@hackersandwizards/scaffolding",
  "@hackersandwizards/admin",
]);

export type GateDepth = "changed" | "no-browser" | "full";

/** The arguments `bun run check` takes for a depth. */
export const depthArgs = (depth: GateDepth): string[] =>
  depth === "changed" ? ["--changed"] : depth === "no-browser" ? ["--no-browser"] : [];

const FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
const PIN = /^git\+[^#]+#v\d+\.\d+\.\d+$/;

/** The names of our Git pins whose spec differs between the two manifests, or undefined where
 * anything else in package.json differs as well. */
export function raisedPins(before: Package, after: Package): string[] | undefined {
  const raised: string[] = [];
  const rest = structuredClone(after);
  for (const field of FIELDS) {
    const was = (before[field] ?? {}) as Record<string, string>;
    const now = (rest[field] ?? {}) as Record<string, string>;
    for (const [name, spec] of Object.entries(now)) {
      const old = was[name];
      if (old === undefined || old === spec) continue;
      if (![old, spec].every((value) => PIN.test(value) && ourRepository(value))) return undefined;
      raised.push(name);
      now[name] = old;
    }
  }
  return JSON.stringify(rest) === JSON.stringify(before) ? raised : undefined;
}

/** The skeleton files a raise of scaffolding rewrites, from the installed package's skeleton.json. */
export function skeletonPaths(home: string): Set<string> {
  const skeleton = JSON.parse(readFileSync(join(home, "skeleton.json"), "utf8")) as {
    same?: string[];
    owned?: string[];
  };
  return new Set([...(skeleton.same ?? []), ...(skeleton.owned ?? [])]);
}

/**
 * How deep a gate a change needs before it reaches a branch. Off a deployment branch, or where only
 * `.claude/` and `.agents/` change, the changed gate. A raise of tool pins alone (package.json
 * differing only in the specs of TOOL_PACKAGES, plus bun.lock and skeleton files) needs the full
 * gate without the steps that start a browser. Anything else on a deployment branch, a raise of a
 * package that ships included, needs the full gate.
 */
export function gateDepth(change: {
  deploy: boolean;
  paths: Iterable<string>;
  before: Package;
  after: Package;
  skeleton: ReadonlySet<string>;
}): GateDepth {
  if (!change.deploy) return "changed";
  const paths = [...change.paths];
  if (paths.every((path) => /^\.(?:claude|agents)\//.test(path))) return "changed";
  const manifests = paths.every(
    (path) => path === "package.json" || path === "bun.lock" || change.skeleton.has(path),
  );
  const raised = manifests ? raisedPins(change.before, change.after) : undefined;
  return raised?.length && raised.every((name) => TOOL_PACKAGES.has(name)) ? "no-browser" : "full";
}

const DEPTHS: GateDepth[] = ["changed", "no-browser", "full"];
export const deepest = (depths: GateDepth[]): GateDepth =>
  DEPTHS[Math.max(0, ...depths.map((depth) => DEPTHS.indexOf(depth)))] ?? "changed";

/** The gate a push needs, the deepest over its `<branch> <from>..<to>` updates. */
export function pushDepth(root: string, updates: string[], skeleton: ReadonlySet<string>) {
  const deploy = readPackage(root).scaffolding?.deploy ?? [];
  const depthOf = (update: string): GateDepth => {
    const [branch = "", range = ""] = update.split(" ");
    if (!deploy.includes(branch)) return "changed";
    const [from = "", to = ""] = range.split("..");
    const diff = spawnSync(
      "git",
      [
        "diff",
        "--name-only",
        "-z",
        "--no-ext-diff",
        "--no-renames",
        "--ignore-submodules=none",
        range,
      ],
      { cwd: root, encoding: "utf8", maxBuffer: Infinity },
    );
    // A new branch or an unreadable range has no diff to grade: it gets the full gate.
    if (/^0+$/.test(from) || diff.status !== 0) return "full";
    const [before, after] = [readPackage(root, from), readPackage(root, to)];
    const paths = diff.stdout.split("\0").filter(Boolean);
    return gateDepth({ deploy: true, paths, before, after, skeleton });
  };
  return deepest(updates.map(depthOf));
}
