#!/bin/sh
// 2>/dev/null; exec bun --no-env-file "$0" "$@"
import { relative, resolve, sep } from "node:path";
import { eslintIgnorePatterns } from "../config/eslint-ignores.js";
import { cloneLocation, scanClones } from "../lib/clones.ts";
import { runTrackedLint } from "../lib/extra-lint.ts";
import { comparedSource } from "../lib/production-code.ts";

const wanted = process.argv.slice(2);

function wantedPaths(root: string, files: string[]) {
  return wanted.map((path) => {
    const inside = relative(root, resolve(path)).split(sep).join("/");
    const matches = (file: string) =>
      inside === "" || file === inside || file.startsWith(`${inside}/`);
    // A path the scan never reads would otherwise look like one without a similar function.
    if (!files.some(matches))
      console.error(
        `[similar] ${path} is no source file this command compares: git add a new file first`,
      );
    return matches;
  });
}

function listSimilarFunctions(root: string, tracked: string[]) {
  const ignored = eslintIgnorePatterns(root).map((glob) => new Bun.Glob(glob));
  const files = tracked.filter((file) => !ignored.some((glob) => glob.match(file)));
  const paths = wantedPaths(root, files);
  // Below 60 syntax nodes, functions of one shape match without sharing a rule.
  const flags = ["--similarity=0.8", "--min-nodes", "60", "--min-tokens", "20", "--kind", "ast"];
  const pairs = scanClones(root, files, flags)
    .filter(
      ({ first, second }) =>
        !wanted.length || paths.some((matches) => matches(first.path) || matches(second.path)),
    )
    .map((pair) => ({ ...pair, similarity: Number(pair.similarity) }))
    .sort((a, b) => b.similarity - a.similarity || b.lines - a.lines);
  for (const { first, second, similarity } of pairs)
    console.log(
      `[similar] ${Math.round(similarity * 100)}% ${cloneLocation(first)} and ${cloneLocation(second)}`,
    );
  console.log(
    `[similar] ${pairs.length} pair${pairs.length === 1 ? "" : "s"} of similar functions, ${files.length} files compared`,
  );
  return Promise.resolve(0);
}

process.exit(
  await runTrackedLint(
    { step: "similar", input: comparedSource, description: "source files to compare" },
    listSimilarFunctions,
  ),
);
