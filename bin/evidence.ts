#!/bin/sh
// 2>/dev/null; exec bun --no-env-file "$0" "$@"
import { lstatSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { eslintIgnorePatterns } from "../config/eslint-ignores.js";
import { ChangeHistory, historyWindows } from "../lib/change-history.ts";
import { cloneLocation } from "../lib/clones.ts";
import { help } from "../lib/help.ts";
import { comparedSource } from "../lib/production-code.ts";
import { repoRoot, withoutEnvFile } from "../lib/repo.ts";
import { similarFunctions } from "../lib/similar-functions.ts";
import { trackedInputs } from "../lib/tracked-inputs.ts";

const listed = 20;
const say = (line: string) => console.log(`[evidence] ${line}`);

function callerPathExists(path: string) {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOTDIR") return false;
    throw error;
  }
}

function namedFiles(root: string, tracked: string[], args: string[]) {
  // `bun run` starts a package script at the root and keeps the caller's folder only here.
  const caller = process.env.npm_config_local_prefix ?? process.cwd();
  const start = relative(root, caller).split(sep)[0] === ".." ? process.cwd() : caller;
  return new Set(
    args.flatMap((arg) => {
      const local = resolve(start, arg);
      const localOnly = isAbsolute(arg) || /^\.{1,2}(?:\/|$)/.test(arg) || callerPathExists(local);
      for (const candidate of localOnly ? [local] : [local, resolve(root, arg)]) {
        const path = relative(root, candidate).split(sep).join("/");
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

function showPathExamples(paths: string[]) {
  const limit = 5;
  return paths.length <= limit
    ? paths.join(", ")
    : `${paths.slice(0, limit).join(", ")} (${paths.length} total)`;
}

function reportSimilar(root: string, sources: string[], named: Set<string> | undefined) {
  const { matches, analyzed, warnings } = similarFunctions(root, sources);
  for (const warning of warnings) say(warning);
  const wanted = matches.filter(({ sides }) => !named || sides.some(({ path }) => named.has(path)));
  say(`copied blocks and similar functions: ${wanted.length}, ${analyzed} files analyzed`);
  sayTop(wanted, (match) => {
    const locations = match.sides.map(cloneLocation).join(" and ");
    return match.kind === "copied"
      ? `  copied block ${locations}`
      : `  similar function (${Math.round(match.similarity * 100)}%) ${locations}`;
  });
  const selected = new Set(sources);
  const left = [...(named ?? [])].filter((file) => !selected.has(file));
  if (left.length)
    say(`  not compared, as tests, generated or unsupported source: ${showPathExamples(left)}`);
}

function reportHistory(root: string, files: string[], tracked: Set<string>) {
  const history = new ChangeHistory(root);
  if (!history.hasHistory) {
    say("no commit history");
    return;
  }
  if (history.shallow) say("this clone is shallow: the history below is incomplete");
  const { year, activityDays, sweepSize, minimumShared } = historyWindows;
  say(
    `history uses current names and windows ending at HEAD (merges and commits over ${sweepSize} files excluded)`,
  );
  const partners = files
    .flatMap((file) => history.partners(file))
    .filter(({ partner }) => tracked.has(partner))
    .sort((a, b) => b.shared / b.commits - a.shared / a.commits || b.shared - a.shared);
  say(
    `files that change together in ${year} days (at least ${minimumShared} shared commits and at least half of the file’s commits): ${partners.length}`,
  );
  sayTop(
    partners,
    ({ path, partner, shared, commits }) =>
      `  ${shared} of ${commits} commits to ${path} also changed ${partner}`,
  );
  const activity = files.map((file) => history.activity(file));
  const active = activity
    .filter(({ recent, before }) => recent + before > 0)
    .sort((a, b) => b.recent - a.recent || b.before - a.before);
  say(
    `commits per file in the last ${activityDays} days and the ${activityDays} before: ${active.length} with activity`,
  );
  sayTop(active, ({ path, recent, before }) => `  ${recent} and ${before} ${path}`);
  const inactive = activity.filter(({ recent, before }) => recent + before === 0);
  if (inactive.length)
    say(`  no counted commits: ${showPathExamples(inactive.map(({ path }) => path))}`);
}

help("scaffolding evidence");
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
  reportHistory(root, named ? [...named] : tracked, new Set(tracked));
} catch (error) {
  console.error(`[evidence] ${(error as Error).message}`);
  process.exit(1);
}
