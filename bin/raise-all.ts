#!/bin/sh
// 2>/dev/null; exec bun --no-env-file "$0" "$@"
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, readdirSync, statSync } from "node:fs";
import { availableParallelism, loadavg } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { gateDepth, skeletonPaths, type GateDepth } from "../lib/gate-depth.ts";
import { help } from "../lib/help.ts";
import { ourPins } from "../lib/pin-floors.ts";
import {
  newestTag,
  ourRepository,
  readPackage,
  repoRoot,
  withoutEnvFile,
  type Package,
} from "../lib/repo.ts";

help("raise-all");
withoutEnvFile("raise-all");
const usage = "usage: raise-all [--root <dir>] [--jobs <n>]";
const argv = process.argv.slice(2);
const flagValue = (flag: string) => {
  const at = argv.indexOf(flag);
  return at === -1 ? undefined : argv[at + 1];
};
const jobsArg = flagValue("--jobs");
if (
  argv.length !== argv.filter((arg) => arg === "--root" || arg === "--jobs").length * 2 ||
  (jobsArg !== undefined && !/^[1-9]\d*$/.test(jobsArg))
) {
  console.error(usage);
  process.exit(2);
}
const announce = (line: string) => console.log(`[raise-all] ${line}`);
const home = join(import.meta.dir, "..");
// The checkouts sit side by side two levels up: <root>/<area>/<repository>.
const root = resolve(flagValue("--root") ?? dirname(dirname(repoRoot())));
const cores = availableParallelism();
const jobs = Number(jobsArg ?? Math.max(2, Math.floor(cores / 4)));
// A hook's GIT_DIR or GIT_INDEX_FILE would point every consumer's git at the caller's repository.
const local = new Set(
  spawnSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).stdout.split("\n"),
);
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !local.has(key)));

type Run = { status: number; out: string };
const run = (cwd: string, [command, ...args]: string[], log?: number): Promise<Run> =>
  new Promise((done) => {
    const child = spawn(command ?? "", args, {
      cwd,
      env,
      stdio: ["ignore", log ?? "pipe", log ?? "pipe"],
    });
    let out = "";
    child.stdout?.on("data", (chunk) => (out += chunk));
    child.stderr?.on("data", (chunk) => (out += chunk));
    child.on("error", (error) => done({ status: 1, out: String(error) }));
    child.on("close", (status) => done({ status: status ?? 1, out }));
  });
const gitOut = (cwd: string, args: string[]) =>
  spawnSync("git", args, { cwd, env, encoding: "utf8" }).stdout?.trim() ?? "";

/** Every checkout under root whose origin is one of our repositories and that has a package.json:
 * a directory holding .git as a directory, so a linked worktree is left to its session. */
function checkouts(dir: string, depth: number): string[] {
  if (existsSync(join(dir, ".git")) && statSync(join(dir, ".git")).isDirectory())
    return existsSync(join(dir, "package.json")) &&
      ourRepository(gitOut(dir, ["remote", "get-url", "origin"]))
      ? [dir]
      : [];
  if (!depth) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() && entry.name !== "node_modules" && !entry.name.startsWith("."),
    )
    .flatMap((entry) => checkouts(join(dir, entry.name), depth - 1));
}

type Row = {
  repo: string;
  verdict: "green" | "red" | "blocked" | "current";
  depth?: GateDepth;
  seconds: number;
  note: string;
};

const found = checkouts(root, 3);
const pinsOf = new Map(found.map((dir) => [dir, ourPins(readPackage(dir))]));
const urlOf = new Map<string, string>();
for (const dir of found) {
  const pkg = readPackage(dir);
  for (const field of ["dependencies", "devDependencies", "optionalDependencies"])
    for (const [name, spec] of Object.entries((pkg[field] ?? {}) as Record<string, string>))
      if (pinsOf.get(dir)?.has(name))
        urlOf.set(name, spec.replace(/^git\+/, "").replace(/#.*/, ""));
}
const consumers = found.filter((dir) => pinsOf.get(dir)?.size);
announce(
  `${consumers.length} consumers under ${root}, ${jobs} at a time, browser gates one at a time`,
);
const names = [...urlOf.keys()];
const newest = new Map(
  (await Promise.all(names.map((name) => newestTag(urlOf.get(name) ?? "")))).map((tag, at) => [
    names[at],
    tag?.slice(1),
  ]),
);
const skeleton = skeletonPaths(home);
const pinnedByOthers = new Set([...pinsOf.values()].flatMap((pins) => [...pins.keys()]));

/** Merges origin's default branch into a checkout that stands on it, else names why it is blocked. */
async function mergeDefault(dir: string): Promise<{ main: string } | { blocked: string }> {
  const branch = gitOut(dir, ["branch", "--show-current"]);
  const head = gitOut(dir, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  const main = head.replace(/^origin\//, "") || "main";
  if (branch !== main) return { blocked: `on branch ${branch || "(detached)"}, not ${main}` };
  if (gitOut(dir, ["status", "--porcelain", "--", "package.json", "bun.lock"]))
    return { blocked: "package.json or bun.lock holds an uncommitted change" };
  if ((await run(dir, ["git", "fetch", "-q", "origin"])).status)
    return { blocked: "git fetch failed" };
  if (!(await run(dir, ["git", "merge", "-q", "--no-edit", `origin/${main}`])).status)
    return { main };
  await run(dir, ["git", "merge", "--abort"]);
  return { blocked: `merging origin/${main} failed` };
}

/** A package other consumers pin ships a release only where a pin it installs with rose: a peer
 * range is the consumer's to fill, so a dev pin rising inside it ships nothing. */
function releaseNote(pkg: Package, raised: string[]) {
  if (!pkg.name || !pinnedByOthers.has(pkg.name)) return "";
  const shipped = { ...pkg.dependencies, ...pkg.optionalDependencies };
  return raised.some((name) => Object.hasOwn(shipped, name))
    ? "release due"
    : "no release: dev pins only";
}

/** The pins a raise lifts in the merged checkout and the gate it then needs. */
async function prepare(dir: string) {
  const merged = await mergeDefault(dir);
  if ("blocked" in merged) return merged;
  const pkg = readPackage(dir);
  const after = structuredClone(pkg);
  const raised = [...ourPins(pkg)]
    .filter(([name, version]) => Bun.semver.order(newest.get(name) ?? "0.0.0", version) > 0)
    .map(([name]) => name);
  for (const name of raised)
    for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
      const deps = after[field] as Record<string, string> | undefined;
      if (deps?.[name]) deps[name] = deps[name].replace(/#v.*$/, `#v${newest.get(name)}`);
    }
  const deploy = (pkg.scaffolding?.deploy ?? []).includes(merged.main);
  const paths = ["package.json", "bun.lock", ...skeleton];
  const depth = gateDepth({ deploy, paths, before: pkg, after, skeleton });
  const tags = raised.map(
    (name) => `${name.replace(/^@hackersandwizards\//, "")} v${newest.get(name)}`,
  );
  return { main: merged.main, tags, depth, release: releaseNote(pkg, raised) };
}

/** Pushes the raise; a push the remote turns away takes the newer commits in and goes once more. */
async function pushRaise(dir: string, main: string, log: number) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (!(await run(dir, ["git", "push", "-q", "origin", `HEAD:refs/heads/${main}`], log)).status)
      return true;
    if (attempt === 2 || (await run(dir, ["git", "fetch", "-q", "origin"], log)).status) break;
    if ((await run(dir, ["git", "merge", "-q", "--no-edit", `origin/${main}`], log)).status) break;
  }
  return false;
}

async function raise(dir: string, plan: Awaited<ReturnType<typeof prepare>>): Promise<Row> {
  const started = performance.now();
  const row = (verdict: Row["verdict"], note: string, depth?: GateDepth): Row => ({
    repo: relative(root, dir),
    verdict,
    depth,
    seconds: Math.round((performance.now() - started) / 1000),
    note,
  });
  if ("blocked" in plan) return row("blocked", plan.blocked);
  const { main, tags, depth, release } = plan;
  if (!tags.length) return row("current", "");
  mkdirSync(join(dir, "node_modules/.cache/scaffolding"), { recursive: true });
  const logPath = join(dir, "node_modules/.cache/scaffolding/raise-all.log");
  const log = openSync(logPath, "w");
  const raisePins = [process.execPath, "--no-env-file", join(home, "bin/raise-pins.ts")];
  if ((await run(dir, ["bun", "install", "--frozen-lockfile"], log)).status)
    return row(
      "red",
      `bun install --frozen-lockfile failed before the raise; log ${logPath}`,
      depth,
    );
  if ((await run(dir, [...raisePins, "--commit", "--reset"], log)).status)
    return row("red", `reset to HEAD; log ${logPath}`, depth);
  if (!(await pushRaise(dir, main, log)))
    return row("blocked", `committed, push refused (log ${logPath})`, depth);
  return row("green", [tags.join(", "), release].filter(Boolean).join("; "), depth);
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
let running = 0;
type Plan = { dir: string; plan: Awaited<ReturnType<typeof prepare>> };
async function lane(queue: Plan[], width: number, rows: Row[]) {
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      // Above one waiting process per core a new gate waits, while at least one runs.
      while (running > 0 && loadavg()[0] > cores) await pause(5000);
      running++;
      const row = await raise(next.dir, next.plan);
      running--;
      const depth = row.depth ? ` (${row.depth})` : "";
      announce(
        `${row.repo}: ${row.verdict}${depth} in ${row.seconds} s${row.note ? `, ${row.note}` : ""}`,
      );
      rows.push(row);
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, queue.length) }, worker));
}

const started = performance.now();
const plans = await Promise.all(consumers.map(async (dir) => ({ dir, plan: await prepare(dir) })));
// A full gate in a deployment repository runs its browser tests, one such gate at a time.
const full = ({ plan }: Plan) => "depth" in plan && plan.depth === "full" && plan.tags.length > 0;
const rows: Row[] = [];
await Promise.all([
  lane(plans.filter(full), 1, rows),
  lane(
    plans.filter((plan) => !full(plan)),
    jobs,
    rows,
  ),
]);
rows.sort((a, b) => a.repo.localeCompare(b.repo));
const width = Math.max(...rows.map((row) => row.repo.length), 4);
console.log(`\n${"repo".padEnd(width)}  verdict  depth          s  note`);
for (const row of rows)
  console.log(
    `${row.repo.padEnd(width)}  ${row.verdict.padEnd(7)}  ${(row.depth ?? "-").padEnd(10)}  ${String(row.seconds).padStart(5)}  ${row.note}`,
  );
announce(`done in ${Math.round((performance.now() - started) / 1000)} s`);
process.exit(rows.some((row) => row.verdict === "red" || row.verdict === "blocked") ? 1 : 0);
