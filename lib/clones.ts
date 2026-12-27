import { runJscpd } from "jscpd";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, sep } from "node:path";
import { removeAbandonedScratch, scaffoldingCache } from "./pinned-binary.ts";
import { isObject, jsonObject } from "./repo.ts";

export const duplicateMinimum = { lines: 5, tokens: 50 };

const staleScratchAge = 60 * 60 * 1_000;

export type CloneSide = { path: string; start: number; end: number };
export type Clone = {
  first: CloneSide;
  second: CloneSide;
  lines: number;
  tokens: number;
  kind: unknown;
  similarity: unknown;
};

export const cloneLocation = ({ path, start, end }: CloneSide) => `${path}:${start}-${end}`;

function cloneSide(file: unknown): CloneSide {
  if (
    !isObject(file) ||
    typeof file.name !== "string" ||
    typeof file.start !== "number" ||
    typeof file.end !== "number"
  )
    throw new Error("jscpd returned a clone without a source location");
  return { path: file.name, start: file.start, end: file.end };
}

function readClones(directory: string) {
  const { duplicates, statistics } = jsonObject(
    readFileSync(join(directory, "jscpd-report.json"), "utf8"),
  );
  const total = isObject(statistics) ? statistics.total : undefined;
  if (!isObject(total) || typeof total.sources !== "number")
    throw new Error("jscpd did not return a source count");
  if (!Array.isArray(duplicates)) throw new Error("jscpd did not return a clone list");
  const clones = (duplicates as unknown[]).map((clone): Clone => {
    if (!isObject(clone) || typeof clone.lines !== "number" || typeof clone.tokens !== "number")
      throw new Error("jscpd returned a clone without a line or token count");
    return {
      first: cloneSide(clone.firstFile),
      second: cloneSide(clone.secondFile),
      lines: clone.lines,
      tokens: clone.tokens,
      kind: clone.kind,
      similarity: clone.similarity,
    };
  });
  return { clones, analyzed: total.sources };
}

function refreshCloneScratch(directory: string) {
  const now = new Date();
  utimesSync(join(directory, ".jscpd.json"), now, now);
  utimesSync(directory, now, now);
}

function copyCloneInputs(root: string, directory: string, files: string[]) {
  const sources = join(directory, "sources");
  const folders = new Set([sources]);
  mkdirSync(sources);
  for (const file of files) {
    refreshCloneScratch(directory);
    const target = join(sources, file);
    if (!target.startsWith(sources + sep))
      throw new Error(`Clone input escapes the scratch sources: ${file}`);
    const parents = [];
    for (let parent = dirname(target); !folders.has(parent); parent = dirname(parent))
      parents.push(parent);
    for (const parent of parents.reverse()) {
      mkdirSync(parent);
      folders.add(parent);
    }
    copyFileSync(join(root, file), target);
  }
}

/** Runs jscpd over copies of the files, so that neither ignore files nor its own configuration in
 * the repository change what it reads. */
export function scanClones(root: string, files: string[], flags: string[]) {
  const cache = scaffoldingCache(root, [], "Duplicates");
  removeAbandonedScratch(cache, ["duplicates"], staleScratchAge);
  const directory = mkdtempSync(join(cache, `duplicates-${process.pid}-`));
  const config = join(directory, ".jscpd.json");
  try {
    writeFileSync(config, "{}");
    copyCloneInputs(root, directory, files);
    refreshCloneScratch(directory);
    const run = runJscpd(
      [
        ...["--config", config, "--reporters", "json", "--output", directory],
        ...["--no-colors", "--no-gitignore", "--no-tips", ...flags, "sources"],
      ],
      { cwd: directory, encoding: "utf8", timeout: staleScratchAge / 2, killSignal: "SIGKILL" },
    );
    refreshCloneScratch(directory);
    if (run.error) throw run.error;
    if (run.status === null) throw new Error(`jscpd terminated by ${run.signal}`);
    if (run.status !== 0)
      throw new Error(run.stderr || run.stdout || `jscpd exited with status ${run.status}`);
    const warnings = run.stderr.split("\n").filter((line) => /^warning: /i.test(line));
    return { ...readClones(directory), warnings };
  } catch (error) {
    if (!existsSync(config))
      throw new Error(
        "Clone scan scratch directory disappeared or could not be created. Rerun the scan.",
        { cause: error },
      );
    throw error;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
