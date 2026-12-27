#!/bin/sh
// 2>/dev/null; exec bun --no-env-file "$0" "$@"
import { realpathSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { eslintIgnorePatterns } from "../config/eslint-ignores.js";
import { ChangeHistory } from "../lib/change-history.ts";
import { cloneLocation } from "../lib/clones.ts";
import { comparedSource } from "../lib/production-code.ts";
import { git, repoRoot, withoutEnvFile } from "../lib/repo.ts";
import { similarFunctions } from "../lib/similar-functions.ts";
import { trackedInputs } from "../lib/tracked-inputs.ts";

const listed = 20;
const say = (line: string) => console.log(`[evidence] ${line}`);

/** The tracked files under each argument, read from the caller's folder, else from the root. */
function namedFiles(root: string, tracked: string[], args: string[]) {
  // `bun run` starts a package script at the root and keeps the caller's folder only here.
  const caller = process.env.npm_config_local_prefix ?? process.cwd();
  const start = relative(root, caller).startsWith("..") ? process.cwd() : caller;
  return new Set(
    args.flatMap((arg) => {
      for (const base of [start, root]) {
        const path = relative(root, resolve(base, arg)).split(sep).join("/");
        const files = tracked.filter(
          (file) => path === "" || file === path || file.startsWith(`${path}/`),
        );
        if (files.length) return files;
      }
      throw new Error(`${arg} names no tracked file. Correct the path, or git add a new file.`);
    }),
  );
}

function sayTop<T>(items: T[], line: (item: T) => string) {
  for (const item of items.slice(0, listed)) say(line(item));
  if (items.length > listed) say(`${items.length - listed} more not listed: name a smaller path`);
}

function reportSimilar(root: string, sources: string[], named: Set<string> | undefined) {
  const wanted = similarFunctions(root, sources).filter(
    ({ first, second }) => !named || named.has(first.path) || named.has(second.path),
  );
  say(`similar functions: ${wanted.length}, among ${sources.length} source files`);
  sayTop(
    wanted,
    ({ first, second, similarity }) =>
      `  ${Math.round(similarity * 100)}% ${cloneLocation(first)} and ${cloneLocation(second)}`,
  );
  const left = [...(named ?? [])].filter((file) => !sources.includes(file));
  if (left.length)
    say(`  not compared, as tests, generated or no source jscpd parses: ${left.join(", ")}`);
}

function reportHistory(root: string, files: string[], tracked: Set<string>) {
  if (git(["rev-parse", "--is-shallow-repository"], root).toString().trim() === "true")
    say("this clone is shallow: the history below is incomplete");
  const history = new ChangeHistory(root);
  const partners = files
    .flatMap((file) => history.partners(file))
    .filter(({ partner }) => tracked.has(partner))
    .sort((a, b) => b.shared / b.commits - a.shared / a.commits || b.shared - a.shared);
  say(`files that change together, in the last year: ${partners.length}`);
  sayTop(
    partners,
    ({ path, partner, shared, commits }) =>
      `  ${shared} of ${commits} commits to ${path} also changed ${partner}`,
  );
  const active = files
    .map((file) => history.activity(file))
    .filter(({ recent, before }) => recent + before > 0)
    .sort((a, b) => b.recent - a.recent || b.before - a.before);
  say(`commits per file, in the last 90 days and the 90 before: ${active.length} files`);
  sayTop(active, ({ path, recent, before }) => `  ${recent} and ${before} ${path}`);
}

withoutEnvFile("evidence");
try {
  const root = realpathSync(repoRoot());
  const tracked = trackedInputs(root);
  const ignored = eslintIgnorePatterns(root).map((glob) => new Bun.Glob(glob));
  const sources = tracked.filter(
    (file) => comparedSource(file) && !ignored.some((glob) => glob.match(file)),
  );
  const args = process.argv.slice(2);
  const named = args.length ? namedFiles(root, tracked, args) : undefined;
  reportSimilar(root, sources, named);
  reportHistory(root, named ? [...named] : sources, new Set(named ? tracked : sources));
} catch (error) {
  console.error(`[evidence] ${(error as Error).message}`);
  process.exit(1);
}
