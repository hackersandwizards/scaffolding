#!/bin/sh
// 2>/dev/null; exec bun --no-env-file "$0" "$@"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { pythonInput } from "../lib/extra-lint-inputs.ts";
import {
  lintChunks,
  lintEnvironment,
  relativeLintConfig,
  runTrackedLint,
} from "../lib/extra-lint.ts";
import { ruffPin } from "../lib/pinned-binary-assets.ts";
import { pinnedBinary, pinnedBinaryScratch, scaffoldingCache } from "../lib/pinned-binary.ts";
import { reader } from "../lib/repo.ts";
import { indexInputModes, regularInput, trackedInputs } from "../lib/tracked-inputs.ts";

const staged = process.argv[2] === "--staged";
const standaloneConfigs = [".ruff.toml", "ruff.toml"];
const projectConfig = "pyproject.toml";

function ruffTargetVersion(requiresPython: unknown) {
  if (typeof requiresPython !== "string") return "py39";
  let minor: number | undefined;
  for (const [, operator, bound, patch] of requiresPython.matchAll(
    /(?:^|,)\s*(>=?|~=|==)\s*3\.(\d+)\b(\.\d+)?/g,
  )) {
    const candidate = Number(bound) + (operator === ">" && !patch ? 1 : 0);
    if (minor === undefined || candidate > minor) minor = candidate;
  }
  const excluded = new Set(
    [...requiresPython.matchAll(/(?:^|,)\s*!=\s*3\.(\d+)\.\*\s*(?=,|$)/g)].map(([, bound]) =>
      Number(bound),
    ),
  );
  let target = minor ?? 9;
  while (excluded.has(target)) target++;
  return `py3${target}`;
}

function ruffConfig(root: string) {
  const standalone = relativeLintConfig(root, standaloneConfigs);
  if (standalone) return ["--config", standalone];
  const pyproject = join(root, projectConfig);
  let requiresPython: unknown;
  if (regularInput(root, projectConfig)) {
    const parsed = Bun.TOML.parse(readFileSync(pyproject, "utf8")) as {
      tool?: { ruff?: unknown };
      project?: { "requires-python"?: unknown };
    };
    if (parsed.tool?.ruff !== undefined) return ["--config", pyproject];
    if (staged || trackedInputs(root, projectConfig).length) {
      requiresPython = parsed.project?.["requires-python"];
    }
  }
  return ["--isolated", "--target-version", ruffTargetVersion(requiresPython)];
}

async function lintPython(root: string, files: string[], cwd = root) {
  const config = ruffConfig(cwd);
  const binary = await pinnedBinary(root, "ruff", ruffPin);
  const env = lintEnvironment(root);
  const flags = [
    ...config,
    "--force-exclude",
    "--cache-dir",
    scaffoldingCache(root, ["ruff-cache"], "Ruff"),
  ];
  const fix = process.argv[2] === "--fix";
  const command = { binary, cwd, env };
  const lint = lintChunks(
    command,
    [
      "check",
      "--output-format",
      "concise",
      "--no-fix-only",
      fix ? "--fix" : "--no-fix",
      ...flags,
      "--",
    ],
    { files, guide: "ruff" },
  );
  const format = lintChunks(command, ["format", ...(fix ? [] : ["--check"]), ...flags, "--"], {
    files,
    guide: "ruff",
  });
  return lint || format;
}

function snapshotPythonInputs(root: string, snapshot: string, files: string[]) {
  const tracked = indexInputModes(root);
  const read = reader(root, true);
  const copy = (path: string) => {
    const content = read(path);
    const target = join(snapshot, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, { mode: tracked.get(path) });
    return content;
  };

  for (const file of files) copy(file);

  let config = standaloneConfigs.find((path) => tracked.has(path)) ?? projectConfig;
  while (tracked.has(config)) {
    const parsed = Bun.TOML.parse(copy(config).toString()) as {
      extend?: string;
      tool?: { ruff?: { extend?: string } };
    };
    tracked.delete(config);
    const extend = config === projectConfig ? parsed.tool?.ruff?.extend : parsed.extend;
    if (typeof extend !== "string" || isAbsolute(extend)) break;
    config = join(dirname(config), extend);
  }
}

async function checkPythonInputs(root: string, files: string[]) {
  if (!staged) return lintPython(root, files);

  const snapshot = pinnedBinaryScratch(
    scaffoldingCache(root, ["ruff", ruffPin.release], "Ruff"),
    "staged",
  );
  try {
    snapshotPythonInputs(root, snapshot, files);
    return await lintPython(root, files, snapshot);
  } finally {
    rmSync(snapshot, { recursive: true, force: true });
  }
}

process.exit(
  await runTrackedLint(
    { step: "python", input: pythonInput, description: "Python files", staged },
    checkPythonInputs,
  ),
);
