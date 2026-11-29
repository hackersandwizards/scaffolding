import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

/** The record of the steps that passed per Git tree, so the hooks skip what a gate already passed. */
const folder = (root: string) => join(root, "node_modules/.cache/scaffolding/green");

/** A merge conflict, or a submodule holding changes of its own, in `git status --porcelain=v2 -z`. */
function unrecorded(status: string): boolean {
  const entries = status.split("\0").filter(Boolean);
  for (let at = 0; at < entries.length; at++) {
    const [kind = "", , sub = ""] = (entries[at] ?? "").split(" ");
    if (kind === "u" || (sub.startsWith("S") && /[MU]/.test(sub.slice(2)))) return true;
    // A rename's source path follows as an entry of its own.
    if (kind === "2") at++;
  }
  return false;
}

/**
 * The tree a commit of the whole working tree would hold: every tracked file as it is on disk and
 * every untracked file that is not ignored, staged or not, written from a copy of the index so the
 * real one stays as it is. A gate checks those files, so a commit holding exactly them has passed;
 * one holding anything else, such as without another session's edit, has another tree. Undefined
 * during a merge conflict, or where a submodule holds changes of its own, which no tree records.
 */
export function workingTree(root: string): string | undefined {
  const git = (args: string[], env?: NodeJS.ProcessEnv) =>
    spawnSync("git", args, {
      cwd: root,
      encoding: "utf8",
      maxBuffer: Infinity,
      env: env && { ...process.env, ...env },
    });
  const status = git(["status", "--porcelain=v2", "-z", "--ignore-submodules=none"]);
  if (status.status !== 0 || unrecorded(status.stdout)) return undefined;
  const index = git(["rev-parse", "--path-format=absolute", "--git-path", "index"]).stdout.trim();
  // Beside the index, inside the Git directory: no `git add -A` takes it in.
  const scratch = `${index}.scaffolding-${process.pid}`;
  try {
    if (existsSync(index)) copyFileSync(index, scratch);
    const own = { GIT_INDEX_FILE: scratch };
    if (git(["add", "-A"], own).status !== 0) return undefined;
    const tree = git(["write-tree"], own);
    return tree.status === 0 ? tree.stdout.trim() : undefined;
  } finally {
    rmSync(scratch, { force: true });
  }
}

/** The tree the staged files make, the one the next commit holds. */
export function stagedTree(root: string): string | undefined {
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
  const tree = workingTree(root);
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
  return { memo, fresh, passed: [...passed] };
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
  if (workingTree(root) === tree) recordGreen(root, tree, passed);
}
