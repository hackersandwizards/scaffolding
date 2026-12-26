#!/bin/sh
// 2>/dev/null; exec bun --no-env-file "$0" "$@"
import { spawn, spawnSync } from "node:child_process";
import { availableParallelism, loadavg } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { changedSpecs, frozenInstall, managerOf } from "../lib/external-raise.ts";
import { gateDepth, skeletonPaths, type GateDepth } from "../lib/gate-depth.ts";
import { help } from "../lib/help.ts";
import { ourPins } from "../lib/pin-floors.ts";
import { ourCheckouts, packageFolders } from "../lib/our-checkouts.ts";
import { pushFreshRaise, pushOwn, withDetached } from "../lib/push-own.ts";
import { summarizeRaise, type RaiseResult } from "../lib/raise-result.ts";
import { newestTag, readPackage, repoRoot, withoutEnvFile, type Package } from "../lib/repo.ts";

help("raise-all");
withoutEnvFile("raise-all");
const usage = "usage: raise-all [--external] [--root <dir>] [--jobs <n>]";
const external = process.argv.includes("--external");
const argv = process.argv.slice(2).filter((arg) => arg !== "--external");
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
const run = (
  cwd: string,
  [command, ...args]: string[],
  print?: (line: string) => void,
): Promise<Run> =>
  new Promise((done) => {
    const child = spawn(command ?? "", args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    const take = (chunk: Buffer) => {
      out += chunk;
      print?.(String(chunk));
    };
    child.stdout?.on("data", take);
    child.stderr?.on("data", take);
    child.on("error", (error) => done({ status: 1, out: String(error) }));
    child.on("close", (status) => done({ status: status ?? 1, out }));
  });
const gitOut = (cwd: string, args: string[]) =>
  spawnSync("git", args, { cwd, env, encoding: "utf8" }).stdout?.trim() ?? "";

type Row = {
  repo: string;
  verdict: "green" | "red" | "blocked" | "current" | "advisory";
  depth?: GateDepth;
  seconds: number;
  note: string;
};

const found = ourCheckouts(gitOut, root, 3);
const pinsOf = new Map(found.map((dir) => [dir, ourPins(readPackage(dir))]));
const urlOf = new Map<string, string>();
for (const dir of found) {
  const pkg = readPackage(dir);
  for (const field of ["dependencies", "devDependencies", "optionalDependencies"])
    for (const [name, spec] of Object.entries((pkg[field] ?? {}) as Record<string, string>))
      if (pinsOf.get(dir)?.has(name))
        urlOf.set(name, spec.replace(/^git\+/, "").replace(/#.*/, ""));
}
// The external raise takes every checkout, the pin raise each one pinning a package of ours.
const consumers = external ? found : found.filter((dir) => pinsOf.get(dir)?.size);
announce(
  `${consumers.length} ${external ? "checkouts" : "consumers"} under ${root}, ${jobs} at a time, browser gates one at a time`,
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

// Lines of a failed consumer's output, enough for a gate's last red step and what it names.
const TAIL = 80;
const RAISE_KEY = "Scaffolding-Raise-All";
const RAISE_TRAILER = `${RAISE_KEY}: yes`;

type DefaultPlan = { main: string; base: string; pending: string[] };
async function prepareDefault(dir: string): Promise<DefaultPlan | { blocked: string }> {
  const branch = gitOut(dir, ["branch", "--show-current"]);
  const head = gitOut(dir, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  const main = head.replace(/^origin\//, "") || "main";
  if (branch !== main) return { blocked: `on branch ${branch || "(detached)"}, not ${main}` };
  const dirty = await run(dir, ["git", "status", "--porcelain"]);
  if (dirty.status || dirty.out)
    return { blocked: "checkout holds uncommitted changes or status is unreadable" };
  if ((await run(dir, ["git", "fetch", "-q", "origin"])).status)
    return { blocked: "git fetch failed" };
  const base = gitOut(dir, ["rev-parse", "--verify", `origin/${main}`]);
  if (!base) return { blocked: `cannot read origin/${main}` };
  const history = await run(dir, [
    "git",
    "log",
    "--no-merges",
    `--format=%H%x09%(trailers:key=${RAISE_KEY},valueonly,unfold=true,separator=%x2c)`,
    `${base}..HEAD`,
    "--",
  ]);
  if (history.status) return { blocked: `cannot read commits ahead of origin/${main}` };
  const pending = history.out
    .split("\n")
    .flatMap((line) => (line.endsWith("\tyes") ? [line.split("\t", 1)[0] ?? ""] : []));
  return { main, base, pending };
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

/** What an outside raise lifts shows once it ran; on a deployment branch it needs the full gate. */
function prepareExternal(main: string, pkg: Package) {
  const depth: GateDepth = (pkg.scaffolding?.deploy ?? []).includes(main) ? "full" : "changed";
  return { main, tags: ["external"], depth, release: "", before: pkg };
}

/** The pins a raise lifts in a package folder of the merged checkout and the gate it then needs. */
async function prepare(dir: string, folder: string) {
  const ready = await prepareDefault(dir);
  if ("blocked" in ready) return ready;
  const pkg = readPackage(join(dir, folder), ready.base);
  if (external) return { ...ready, ...prepareExternal(ready.main, pkg) };
  const after = structuredClone(pkg);
  const raised = [...ourPins(pkg)]
    .filter(([name, version]) => Bun.semver.order(newest.get(name) ?? "0.0.0", version) > 0)
    .map(([name]) => name);
  for (const name of raised)
    for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
      const deps = after[field] as Record<string, string> | undefined;
      if (deps?.[name]) deps[name] = deps[name].replace(/#v.*$/, `#v${newest.get(name)}`);
    }
  const deploy = (pkg.scaffolding?.deploy ?? []).includes(ready.main);
  const paths = ["package.json", "bun.lock", ...skeleton];
  const depth = gateDepth({ deploy, paths, before: pkg, after, skeleton });
  const tags = raised.map(
    (name) => `${name.replace(/^@hackersandwizards\//, "")} v${newest.get(name)}`,
  );
  return { ...ready, tags, depth, release: releaseNote(pkg, raised), before: pkg };
}

/** Installs the committed lockfiles, then raises and gates the package folder under raise-pins. */
async function raiseIn(
  { checkout, folder }: { checkout: string; folder: string },
  main: string,
  print: (line: string) => void,
): Promise<RaiseResult> {
  const dir = join(checkout, folder);
  if (!managerOf(dir)) return { red: "no bun.lock or package-lock.json" };
  // The commit hooks run from the checkout's root packages.
  for (const at of new Set([checkout, dir])) {
    const manager = managerOf(at);
    if (!manager) continue;
    const install = frozenInstall(manager);
    if ((await run(at, install, print)).status)
      return { red: `${install.join(" ")} failed before the raise` };
  }
  const raisePins = [
    "env",
    `SCAFFOLDING_RAISE_BRANCH=${main}`,
    process.execPath,
    "--no-env-file",
    join(home, "bin/raise-pins.ts"),
  ];
  const mode = external ? ["--external"] : [];
  const raised = await run(
    dir,
    [...raisePins, ...mode, "--commit", "--reset", "--trailer", RAISE_TRAILER],
    print,
  );
  // 3: committed, with a high advisory left for an agent.
  if (raised.status && raised.status !== 3) return { red: "reset to HEAD" };
  return { advisory: raised.status === 3 };
}

type RaisePlan = Awaited<ReturnType<typeof prepare>>;
async function raise(dir: string, folder: string, plan: RaisePlan): Promise<Row> {
  const started = performance.now();
  const repo = relative(root, join(dir, folder));
  const row = (verdict: Row["verdict"], note: string, depth?: GateDepth): Row => ({
    repo,
    verdict,
    depth,
    seconds: Math.round((performance.now() - started) / 1000),
    note,
  });
  if ("blocked" in plan) return row("blocked", plan.blocked);
  const { main, base, pending, tags, depth } = plan;
  if (!tags.length && !pending.length) return row("current", "");
  let output = "";
  const at = { dir, print: (line: string) => void (output += line) };
  // A row that needs a person brings the end of its output with it.
  const failed = (verdict: Row["verdict"], note: string, depth?: GateDepth) => {
    announce(`${repo} output:\n${output.trimEnd().split("\n").slice(-TAIL).join("\n")}`);
    return row(verdict, note, depth);
  };
  try {
    if (pending.length) {
      await pushOwn(at, pending);
      return row("green", "pushed pending raise", depth);
    }
    const result = await withDetached(at, base, async (isolated) => ({
      raised: await raiseIn({ checkout: isolated, folder }, main, at.print),
      commit: gitOut(isolated, ["rev-parse", "HEAD"]),
    }));
    const pushed = result.commit !== base;
    if (pushed) await pushFreshRaise(at, result.commit);
    const summary = summarizeRaise({
      result: result.raised,
      pushed,
      log: output,
      publishedNote: () => publishedRaise(join(dir, folder), plan),
    });
    const done = ["green", "current"].includes(summary.verdict) ? row : failed;
    return done(summary.verdict, summary.note, summary.showDepth ? depth : undefined);
  } catch (error) {
    return failed("blocked", error instanceof Error ? error.message : String(error), depth);
  }
}

function publishedRaise(dir: string, plan: Exclude<RaisePlan, { blocked: string }>) {
  if (!external) return [plan.tags.join(", "), plan.release];
  const specs = changedSpecs(plan.before, readPackage(dir, `origin/${plan.main}`));
  const names = specs.map((spec) => spec.split(" ")[0] ?? "");
  return [specs.join(", ") || "lockfile resolutions", releaseNote(plan.before, names)];
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
let running = 0;
type Plan = { dir: string; folders: string[]; plan: RaisePlan };
async function lane(queue: Plan[], width: number, rows: Row[]) {
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      // Above one waiting process per core a new gate waits, while at least one runs.
      while (running > 0 && loadavg()[0] > cores) await pause(5000);
      running++;
      // One folder after the other: each raise starts from the commit the one before it pushed.
      for (const [at, folder] of next.folders.entries()) {
        const plan = at ? await prepare(next.dir, folder) : next.plan;
        const row = await raise(next.dir, folder, plan);
        const depth = row.depth ? ` (${row.depth})` : "";
        announce(
          `${row.repo}: ${row.verdict}${depth} in ${row.seconds} s${row.note ? `, ${row.note}` : ""}`,
        );
        rows.push(row);
        if (row.verdict === "blocked") break;
      }
      running--;
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, queue.length) }, worker));
}

const started = performance.now();
const plans = await Promise.all(
  consumers.map(async (dir) => {
    // Our pins stand in a root manifest alone.
    const folders = external ? packageFolders(gitOut, dir) : [""];
    return { dir, folders, plan: await prepare(dir, folders[0] ?? "") };
  }),
);
// A full gate in a deployment repository runs its browser tests, one such gate at a time.
const full = ({ plan }: Plan) =>
  "depth" in plan && plan.depth === "full" && (plan.tags.length > 0 || plan.pending.length > 0);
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
process.exit(rows.some((row) => !["green", "current"].includes(row.verdict)) ? 1 : 0);
