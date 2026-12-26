#!/bin/sh
// 2>/dev/null; exec bun --no-env-file "$0" "$@"
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  changedSpecs,
  findHolds,
  frozenInstall,
  keepHeldReleases,
  lockfileOf,
  managerOf,
  ownChecks,
  raiseExternal,
  redLine,
} from "../lib/external-raise.ts";
import { depthArgs, gateDepth, skeletonPaths } from "../lib/gate-depth.ts";
import { help } from "../lib/help.ts";
import {
  git,
  newestTag,
  ourRepository,
  readPackage,
  repoRoot,
  underLock,
  withoutEnvFile,
} from "../lib/repo.ts";

help("raise-pins");
withoutEnvFile("raise-pins");
const args = process.argv.slice(2).filter((arg) => arg !== "--locked");
const trailerArgs: string[] = [];
for (let at = 0; at < args.length; at++) {
  const arg = args[at];
  if (arg === "--commit" || arg === "--reset" || arg === "--external") continue;
  const value = args[at + 1];
  if (arg === "--trailer" && value !== undefined && !value.startsWith("--")) {
    trailerArgs.push(arg, value);
    at++;
    continue;
  }
  console.error("usage: raise-pins [--external] [--commit] [--reset] [--trailer <line>]...");
  process.exit(2);
}
const external = args.includes("--external");
// The external raise takes the package folder it starts in, the repository's root otherwise.
const root = external && managerOf(process.cwd()) ? process.cwd() : repoRoot();
process.chdir(root);
// Where root stands in the repository, "" or "<folder>/": git status prints paths from the top.
const prefix = git(["rev-parse", "--show-prefix"], root).toString().trim();
// No gate or build reads node_modules while an install rewrites it; the gate run below takes the
// lock at once.
await underLock(root, args);

const say = (line: string) => console.log(`[raise-pins] ${line}`);
const succeeds = ([command, ...commandArgs]: [string, ...string[]]) =>
  spawnSync(command, commandArgs, { stdio: "inherit" }).status === 0;
const changed = () =>
  new Set(
    git(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"], root)
      .toString()
      .split("\0")
      .filter(Boolean)
      .map((entry) => entry.slice(3))
      .filter((path) => path.startsWith(prefix))
      .map((path) => path.slice(prefix.length)),
  );
// A path git lists may be a directory: a submodule or an untracked nested repository.
const read = (path: string) =>
  statSync(path, { throwIfNoEntry: false })?.isFile() ? readFileSync(path, "utf8") : undefined;
// Our own pins install with bun; the external raise also takes a checkout npm installs.
const detected = external ? managerOf(root) : existsSync("bun.lock") ? "bun" : undefined;
if (!detected) {
  say(`no ${external ? "bun.lock or package-lock.json" : "bun.lock"}: install and commit it first`);
  process.exit(1);
}
const manager = detected;
const MANIFESTS = ["package.json", lockfileOf(manager)] as const;
if (MANIFESTS.some((path) => changed().has(path))) {
  say(`${MANIFESTS.join(" or ")} holds an uncommitted change: commit or revert it first`);
  process.exit(1);
}

const PIN = /^(git\+[^#]+)#v(\d+\.\d+\.\d+)$/;
// Only scaffolding's own gate takes the depth flags; a check script of the repository's own runs whole.
const ownGate = (manifest: typeof pkg) =>
  /\bscaffolding(?:\.ts)? check\b/.test(manifest.scripts?.check ?? "");
const FIELDS = ["dependencies", "devDependencies", "optionalDependencies"];
const pkg = readPackage(root);
const pins = (external ? [] : FIELDS).flatMap((field) =>
  Object.entries((pkg[field] ?? {}) as Record<string, string>).flatMap(([name, spec]) => {
    const pin = PIN.exec(spec);
    const url = pin?.[1];
    return url && ourRepository(url) ? [{ name, spec, url, from: `v${pin[2]}` }] : [];
  }),
);

// A package goes after the pinned packages its installed version depends on, so each install
// resolves it against what is already raised.
const needs = (name: string) => {
  const own = readPackage(join(root, "node_modules", name));
  return Object.keys({ ...own.dependencies, ...(own.peerDependencies as object) });
};
const ordered: typeof pins = [];
for (let rest = pins; rest.length;) {
  const ready = rest.filter((pin) =>
    needs(pin.name).every((dep) => !rest.some((other) => other !== pin && other.name === dep)),
  );
  // A cycle takes the rest in the order package.json lists them.
  const next = ready.length ? ready : rest;
  ordered.push(...next);
  rest = rest.filter((pin) => !next.includes(pin));
}

// Read side by side: each read may wait its full bound.
const newest = await Promise.all(ordered.map(({ url }) => newestTag(url.slice("git+".length))));
const raised: string[] = [];
const raisedNames = new Set<string>();
const paths = new Set<string>(MANIFESTS);
// A pin kept at its version leaves the others' raise whole. A skeleton half written, a file of
// someone else's that --fix rewrote, or node_modules not put back blocks the commit.
let failed = false;
let blocked = false;

/** Runs a command that writes into the tree and adds what it wrote to the raise. */
function writing(command: [string, ...string[]]) {
  const before = new Map([...changed()].map((path) => [path, read(path)]));
  if (!succeeds(command)) blocked = failed = true;
  for (const path of changed())
    if (!before.has(path)) paths.add(path);
    else if (before.get(path) !== read(path)) {
      say(`${command.slice(2).join(" ")} rewrote ${path}, which held an uncommitted change`);
      blocked = failed = true;
    }
}
for (const [at, { name, spec, url, from }] of ordered.entries()) {
  const to = newest[at];
  if (!to) {
    say(`${name}: no v<version> tag read from ${url} (above), kept ${from}`);
    failed = true;
    continue;
  }
  if (Bun.semver.order(to.slice(1), from.slice(1)) <= 0) {
    say(`${name}: ${from}, the newest`);
    continue;
  }
  const kept = MANIFESTS.map((path) => [path, readFileSync(path)] as const);
  const text = readFileSync(MANIFESTS[0], "utf8");
  const pinned = `${JSON.stringify(name)}: ${JSON.stringify(spec)}`;
  if (!text.includes(pinned)) {
    say(`${name}: package.json does not hold ${pinned} as written, kept ${from}`);
    failed = true;
    continue;
  }
  writeFileSync(
    "package.json",
    text.replace(pinned, () => `${JSON.stringify(name)}: ${JSON.stringify(`${url}#${to}`)}`),
  );
  if (!succeeds(["bun", "install"])) {
    for (const [path, bytes] of kept) writeFileSync(path, bytes);
    if (!succeeds(["bun", "install", "--frozen-lockfile"])) {
      say("node_modules not put back (above): run bun install --frozen-lockfile");
      blocked = true;
    }
    say(`${name}: ${to} did not install (above), kept ${from}`);
    failed = true;
    continue;
  }
  say(`${name}: ${from} -> ${to}`);
  raised.push(`${name.replace(/^@hackersandwizards\//, "")} ${to}`);
  raisedNames.add(name);
  if (name === "@hackersandwizards/scaffolding") {
    const { packageManager } = readPackage(join(root, "node_modules", name));
    const manifest = readPackage(root);
    if (packageManager && manifest.packageManager !== packageManager) {
      manifest.packageManager = packageManager;
      writeFileSync("package.json", `${JSON.stringify(manifest, null, 2)}\n`);
    }
    writing(["bun", "run", "check-structure", "--fix"]);
  }
}

let advisory = false;
/** Raises the outside packages but `held` and adds what rose to the raise. */
function raiseOutside(held: string[]) {
  const result = raiseExternal({ root, manager, held }, succeeds);
  advisory = result.advisory;
  if (!result.ok) failed = true;
  const raisedPkg = readPackage(root);
  const kept = keepHeldReleases(pkg, raisedPkg);
  for (const line of kept) say(line);
  if (kept.length) {
    writeFileSync("package.json", `${JSON.stringify(raisedPkg, null, 2)}\n`);
    if (!succeeds([manager, "install"])) failed = true;
  }
  const specs = changedSpecs(pkg, readPackage(root));
  for (const spec of specs) raisedNames.add(spec.split(" ")[0] ?? "");
  raised.push(...specs);
  if (!specs.length && MANIFESTS.some((path) => changed().has(path)))
    raised.push(`the ${MANIFESTS[1]} resolutions`);
  if (advisory) say("a high advisory is still open (above)");
}

// A script the repository names for a raised package writes what the package's new version
// changes, such as pages rendered with it, and its files join the raise.
const afterRaise = () => {
  for (const [script, names] of Object.entries(pkg.scaffolding?.afterRaise ?? {}))
    if (names.some((name) => raisedNames.has(name))) writing(["bun", "run", script]);
};
/** Writes each path back from HEAD by content: `git checkout` would install what another session
 * staged. A path HEAD lacks is removed. */
const restore = () => {
  // A trial's gate staged its raise: the index goes back too, or a path HEAD lacks still shows.
  if (args.includes("--commit")) git(["reset", "-q", "--", ...paths], root);
  for (const path of paths) {
    const listed = git(["ls-tree", "HEAD", "--", path], root).length > 0;
    if (listed) writeFileSync(path, git(["show", `HEAD:./${path}`], root));
    else if (existsSync(path)) unlinkSync(path);
  }
};

if (external) raiseOutside([]);
afterRaise();

if (!raised.length) {
  say("nothing raised, so the gate did not run");
  process.exit(failed ? 1 : advisory ? 3 : 0);
}
// A path a trial wrote and the kept raise does not hold is no longer there to stage.
const list = () =>
  [...paths].filter(
    (path) => existsSync(path) || git(["ls-tree", "HEAD", "--", path], root).length,
  );
const commit = args.includes("--commit") && !blocked;
const branch =
  git(["branch", "--show-current"], root).toString().trim() ||
  process.env.SCAFFOLDING_RAISE_BRANCH ||
  "";
const depth = gateDepth({
  deploy: (pkg.scaffolding?.deploy ?? []).includes(branch),
  paths: list(),
  before: readPackage(root, "HEAD"),
  after: readPackage(root),
  skeleton: skeletonPaths(join(import.meta.dir, "..")),
});
/** Runs a command whose output shows as it comes and is kept for the red line. */
const teed = ([command, ...commandArgs]: [string, ...string[]]) =>
  new Promise<{ green: boolean; out: string }>((done) => {
    const child = spawn(command, commandArgs, { stdio: ["inherit", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk: Buffer) => ((out += chunk), process.stdout.write(chunk)));
    child.stderr.on("data", (chunk: Buffer) => ((out += chunk), process.stderr.write(chunk)));
    child.on("error", (error) => done({ green: false, out: String(error) }));
    child.on("close", (code) => done({ green: code === 0, out }));
  });
// scaffolding's gate checks the repository's root, so a nested package's own scripts check it.
const checksItself = external && (!pkg.scripts?.check || (prefix !== "" && ownGate(pkg)));
const NO_CHECK = "package.json names no check, lint, typecheck, test or build script: add one";
const gate = async () => {
  // Staged first, so the gate passes the tree the commit holds and the hooks skip what it ran.
  if (commit) succeeds(["git", "add", "--", ...list()]);
  if (checksItself) {
    const checks = ownChecks(pkg, manager);
    if (!checks.length) {
      say(NO_CHECK);
      return { green: false, out: NO_CHECK };
    }
    for (const command of checks) {
      const result = await teed(command);
      if (!result.green) return result;
    }
    return { green: true, out: "" };
  }
  return teed(["bun", "run", "check", ...(ownGate(pkg) ? depthArgs(depth) : [])]);
};
let outcome = await gate();
let green = outcome.green;
say(`gate ${green ? "green" : "red (above)"} (${depth}) with ${raised.join(", ")}`);
// A red outside raise holds each package that breaks the gate at the version HEAD installs and
// keeps the rest; the next run tries each held package's newest release again.
const rise = new Map(
  changedSpecs(pkg, readPackage(root)).map((spec) => [spec.split(" ")[0] ?? "", spec]),
);
const held: string[] = [];
if (!green && external && !blocked && rise.size) {
  let tree = "";
  const raiseHolding = (holding: string[]) => {
    restore();
    raised.length = 0;
    raisedNames.clear();
    raiseOutside(holding);
    afterRaise();
    tree = [...holding].sort().join(" ");
  };
  const found = await findHolds([...rise.keys()], redLine(outcome.out), async (holding) => {
    raiseHolding(holding);
    say(`gate with ${holding.join(", ")} held`);
    outcome = await gate();
    return outcome.green ? undefined : redLine(outcome.out);
  });
  if (found) {
    if (tree !== [...found.keys()].sort().join(" ")) raiseHolding([...found.keys()]);
    for (const [name, line] of found) {
      say(`held ${rise.get(name)}: ${line}`);
      held.push(rise.get(name)?.replace(/ -> .*/, "") ?? name);
    }
    green = true;
    say(`gate green with ${raised.join(", ") || "nothing raised"}`);
  } else if (tree) raiseHolding([]);
}
if (!raised.length) {
  say("nothing raised but the held packages, so nothing to commit");
  // The index still holds a trial's raise.
  if (commit) succeeds(["git", "add", "--", ...list()]);
  process.exit(advisory ? 3 : 0);
}
const kind = external ? "deps" : "pins";
const place = prefix && ` in ${prefix.slice(0, -1)}`;
const message = `${kind}: raise ${raised.join(", ")}${held.length ? `; hold ${held.join(", ")}` : ""}${place}`;
const staged = commit && succeeds(["git", "add", "--", ...list()]);
if (staged && green && succeeds(["git", "commit", "-qm", message, ...trailerArgs, "--", ...list()]))
  say(`committed "${message}"`);
else if (args.includes("--commit") || !green) {
  // Staged paths left behind would go into another session's next commit.
  if (staged) succeeds(["git", "restore", "--staged", "--", ...list()]);
  if (args.includes("--reset")) {
    restore();
    const back = succeeds(frozenInstall(manager));
    say(back ? "reset to HEAD" : "reset to HEAD, but node_modules not put back (above)");
  } else if (args.includes("--commit"))
    say(
      green && !blocked
        ? "the commit failed (above): the raise stays uncommitted"
        : "nothing committed: package.json and bun.lock keep the raise until committed or reverted",
    );
  failed = true;
}
// 3: committed, with a high advisory left for an agent.
process.exit(green && !failed ? (advisory ? 3 : 0) : 1);
