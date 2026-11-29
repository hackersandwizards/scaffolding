#!/bin/sh
// 2>/dev/null; exec bun --no-env-file "$0" "$@"
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
  if (arg === "--commit" || arg === "--reset") continue;
  const value = args[at + 1];
  if (arg === "--trailer" && value !== undefined && !value.startsWith("--")) {
    trailerArgs.push(arg, value);
    at++;
    continue;
  }
  console.error("usage: raise-pins [--commit] [--reset] [--trailer <line>]...");
  process.exit(2);
}
const root = repoRoot();
process.chdir(root);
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
      .map((entry) => entry.slice(3)),
  );
// A path git lists may be a directory: a submodule or an untracked nested repository.
const read = (path: string) =>
  statSync(path, { throwIfNoEntry: false })?.isFile() ? readFileSync(path, "utf8") : undefined;
const MANIFESTS = ["package.json", "bun.lock"] as const;
if (!existsSync("bun.lock")) {
  say("no bun.lock: run bun install and commit it first");
  process.exit(1);
}
if (MANIFESTS.some((path) => changed().has(path))) {
  say("package.json or bun.lock holds an uncommitted change: commit or revert it first");
  process.exit(1);
}

const PIN = /^(git\+[^#]+)#v(\d+\.\d+\.\d+)$/;
const FIELDS = ["dependencies", "devDependencies", "optionalDependencies"];
const pkg = readPackage(root);
const pins = FIELDS.flatMap((field) =>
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
const paths = new Set<string>(MANIFESTS);
// A pin kept at its version leaves the others' raise whole. A skeleton half written, a file of
// someone else's that --fix rewrote, or node_modules not put back blocks the commit.
let failed = false;
let blocked = false;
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
  if (name !== "@hackersandwizards/scaffolding") continue;
  const before = new Map([...changed()].map((path) => [path, read(path)]));
  if (!succeeds(["bun", "run", "check-structure", "--fix"])) blocked = failed = true;
  for (const path of changed())
    if (!before.has(path)) paths.add(path);
    else if (before.get(path) !== read(path)) {
      say(`check-structure --fix rewrote ${path}, which held an uncommitted change`);
      blocked = failed = true;
    }
}

if (!raised.length) {
  say("nothing raised, so the gate did not run");
  process.exit(failed ? 1 : 0);
}
const list = [...paths];
const commit = args.includes("--commit") && !blocked;
const branch = git(["branch", "--show-current"], root).toString().trim();
const depth = gateDepth({
  deploy: (pkg.scaffolding?.deploy ?? []).includes(branch),
  paths: list,
  before: readPackage(root, "HEAD"),
  after: readPackage(root),
  skeleton: skeletonPaths(join(import.meta.dir, "..")),
});
// Staged first, so the gate passes the tree the commit holds and the hooks skip what it ran.
const staged = commit && succeeds(["git", "add", "--", ...list]);
const green = succeeds(["bun", "run", "check", ...depthArgs(depth)]);
say(`gate ${green ? "green" : "red (above)"} (${depth}) with ${raised.join(", ")}`);
const message = `pins: raise ${raised.join(", ")}`;
if (staged && green && succeeds(["git", "commit", "-qm", message, ...trailerArgs, "--", ...list]))
  say(`committed "${message}"`);
else if (args.includes("--commit") || !green) {
  // Staged paths left behind would go into another session's next commit.
  if (staged) succeeds(["git", "restore", "--staged", "--", ...list]);
  if (args.includes("--reset")) {
    // Back to HEAD by content: `git checkout` would install what another session staged.
    for (const path of list) {
      const listed = git(["ls-tree", "HEAD", "--", path], root).length > 0;
      if (listed) writeFileSync(path, git(["show", `HEAD:${path}`], root));
      else if (existsSync(path)) unlinkSync(path);
    }
    const back = succeeds(["bun", "install", "--frozen-lockfile"]);
    say(back ? "reset to HEAD" : "reset to HEAD, but node_modules not put back (above)");
  } else if (args.includes("--commit"))
    say(
      green && !blocked
        ? "the commit failed (above): the raise stays uncommitted"
        : "nothing committed: package.json and bun.lock keep the raise until committed or reverted",
    );
  failed = true;
}
process.exit(green && !failed ? 0 : 1);
