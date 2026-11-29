import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The record of the steps that passed per Git tree, so the hooks skip what a gate already passed. */
const folder = (root: string) => join(root, "node_modules/.cache/scaffolding/green");

/**
 * The tree the next commit holds, where the working tree holds exactly that: every change staged,
 * no untracked file. Undefined otherwise, for then a step that passed checked files no commit
 * holds, such as another session's unstaged edit.
 */
export function committedTree(root: string): string | undefined {
  const status = spawnSync(
    "git",
    ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=none"],
    { cwd: root, encoding: "utf8", maxBuffer: Infinity },
  );
  if (status.status !== 0) return undefined;
  const entries = status.stdout.split("\0").filter(Boolean);
  // A rename's second NUL-separated field is its source path, which carries no status columns.
  for (let at = 0; at < entries.length; at++) {
    const entry = entries[at] ?? "";
    if (entry[1] !== " " || entry.startsWith("??")) return undefined;
    if (/^[RC]/.test(entry)) at++;
  }
  const tree = spawnSync("git", ["write-tree"], { cwd: root, encoding: "utf8" });
  return tree.status === 0 ? tree.stdout.trim() : undefined;
}

/** One step's identity: the same command in the same mode on the same tree passes the same way. */
export const stepKey = (name: string, command: string, env: NodeJS.ProcessEnv) =>
  Bun.hash(
    JSON.stringify([
      name,
      command,
      env.SCAFFOLDING_CHANGED ?? "",
      env.SCAFFOLDING_CHANGED_PATHS ?? "",
    ]),
  ).toString(36);

/** A gate that passed with every step it selects, as the pre-commit hook asks. */
export const WHOLE_GATE = "whole-gate";

export function greenSteps(root: string, tree: string | undefined): Set<string> {
  if (!tree) return new Set();
  try {
    return new Set(
      JSON.parse(readFileSync(join(folder(root), `${tree}.json`), "utf8")) as string[],
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Set();
    throw error;
  }
}

export function recordGreen(root: string, tree: string | undefined, keys: Iterable<string>) {
  if (!tree) return;
  const all = greenSteps(root, tree);
  for (const key of keys) all.add(key);
  mkdirSync(folder(root), { recursive: true });
  const file = join(folder(root), `${tree}.json`);
  // Renamed into place: a hook reading the file meanwhile sees the old list or the new one.
  writeFileSync(`${file}.${process.pid}`, JSON.stringify([...all]));
  renameSync(`${file}.${process.pid}`, file);
}

type Step = [string, string];
type Memo = { root: string; tree?: string; commands: Map<string, string>; env: NodeJS.ProcessEnv };

/**
 * Drops from each group the steps that passed on the committed tree in the same mode with the same
 * command, saying so. Astro's sync, which the typecheck runs, writes the types lint and the catalog
 * build read: a typecheck runs again where one of those runs.
 */
export function passedOnTree(
  root: string,
  groups: Step[][],
  { env, sync }: { env: NodeJS.ProcessEnv; sync: boolean },
) {
  const tree = committedTree(root);
  const green = greenSteps(root, tree);
  const commands = new Map(groups.flat());
  // A full gate's pass covers the changed gate's run of the same command: the pre-push hook of a
  // repository off its deploy branch runs the changed gate over a tree the release gate passed.
  const full = { ...env, SCAFFOLDING_CHANGED: "0", SCAFFOLDING_CHANGED_PATHS: undefined };
  const passed = new Set(
    [...commands]
      .filter(([name, cmd]) => [env, full].some((mode) => green.has(stepKey(name, cmd, mode))))
      .map(([name]) => name),
  );
  const readers = ["catalog", "lint", "oxlint"];
  if (sync && readers.some((name) => commands.has(name) && !passed.has(name)))
    passed.delete("typecheck");
  const fresh = groups.map((steps) =>
    steps.filter(([name]) => {
      if (passed.has(name))
        console.error(`[scaffolding] skipped ${name}: passed on this tree (${tree?.slice(0, 12)})`);
      return !passed.has(name);
    }),
  );
  const memo: Memo = { root, tree, commands, env };
  return { memo, fresh };
}

/** Records the steps that passed, and with `whole` the whole gate, where the tree is unchanged. */
export function recordPassed(
  { root, tree, commands, env }: Memo,
  results: readonly { name: string; code: number }[],
  whole: boolean,
) {
  const passed = results
    .filter(({ name, code }) => !code && commands.has(name))
    .map(({ name }) => stepKey(name, commands.get(name) ?? "", env));
  if (whole) passed.push(WHOLE_GATE);
  // A step that wrote into the tree passed on a tree no longer there.
  if (committedTree(root) === tree) recordGreen(root, tree, passed);
}
