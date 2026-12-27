#!/bin/sh
// 2>/dev/null; exec bun --no-env-file "$0" "$@"
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eslintIgnorePatterns } from "../config/eslint-ignores.js";
import { cloneLocation, duplicateMinimum, scanClones } from "../lib/clones.ts";
import { runTrackedLint } from "../lib/extra-lint.ts";
import { renderGuides } from "../lib/guides.ts";
import { lintPathExemptions } from "../lib/lint-path-exemptions.ts";
import { oxlintConfig, parseOxlintConfig } from "../lib/oxlint-restrictions.ts";
import { productionCode } from "../lib/production-code.ts";
import { printCheckFindings, type Finding } from "../lib/repo.ts";
import { regularInput } from "../lib/tracked-inputs.ts";

function reportDuplicateBlocks(root: string, files: string[]) {
  const { lines, tokens } = duplicateMinimum;
  // jscpd compares end - start. The JSON report counts both endpoints.
  const scan = scanClones(root, files, [
    "--min-lines",
    String(lines - 1),
    "--min-tokens",
    String(tokens),
  ]);
  for (const warning of scan.warnings)
    if (!/^warning: jscpd analyzed no files/i.test(warning)) console.error(warning);
  const clones = scan.clones.filter((clone) => clone.lines >= lines && clone.tokens >= tokens);
  for (const { first, second } of clones)
    console.error(`[duplicates] ${cloneLocation(first)} duplicates ${cloneLocation(second)}`);
  if (clones.length) process.stderr.write(renderGuides(["duplicated-block"]));
  else console.log("[duplicates] no duplicated blocks");
  return Number(clones.length > 0);
}

async function checkDuplicateInputs(root: string, files: string[]) {
  const started = performance.now();
  const config = regularInput(root, oxlintConfig)
    ? parseOxlintConfig(readFileSync(join(root, oxlintConfig), "utf8"))
    : {};
  const findings: Finding[] = [];
  const exemptions = lintPathExemptions("duplicates", config.settings, findings);
  if (findings.length) {
    printCheckFindings("duplicates", findings, started);
    return 1;
  }
  const ignored = [...eslintIgnorePatterns(root).map((glob) => new Bun.Glob(glob)), ...exemptions];
  const included = files.filter((file) => !ignored.some((glob) => glob.match(file)));
  if (!included.length) {
    console.log(
      "[duplicates] no tracked production JavaScript or TypeScript files after ignores and exemptions",
    );
    return 0;
  }
  return reportDuplicateBlocks(root, included);
}

process.exit(
  await runTrackedLint(
    {
      step: "duplicates",
      input: productionCode,
      description: "production JavaScript or TypeScript files",
    },
    checkDuplicateInputs,
  ),
);
