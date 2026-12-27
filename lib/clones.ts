import { runJscpd } from "jscpd";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { removeAbandonedScratch, scaffoldingCache } from "./pinned-binary.ts";
import { isObject, jsonObject } from "./repo.ts";

export const duplicateMinimum = { lines: 5, tokens: 50 };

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

/** Runs jscpd over copies of the files, so that neither ignore files nor its own configuration in
 * the repository change what it reads. */
export function scanClones(root: string, files: string[], flags: string[]) {
  const cache = scaffoldingCache(root, [], "Duplicates");
  removeAbandonedScratch(cache, ["duplicates"]);
  const directory = mkdtempSync(join(cache, `duplicates-${process.pid}-`));
  try {
    for (const file of files) {
      const target = join(directory, "sources", file);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(join(root, file), target);
    }
    const config = join(directory, ".jscpd.json");
    writeFileSync(config, "{}");
    const run = runJscpd(
      [
        ...["--config", config, "--reporters", "json", "--output", directory],
        ...["--no-colors", "--no-gitignore", "--no-tips", ...flags, "sources"],
      ],
      { cwd: directory, encoding: "utf8" },
    );
    if (run.error) throw run.error;
    if (run.status === null) throw new Error(`jscpd terminated by ${run.signal}`);
    if (run.status !== 0)
      throw new Error(run.stderr || run.stdout || `jscpd exited with status ${run.status}`);
    const warnings = run.stderr.split("\n").filter((line) => /^warning: /i.test(line));
    return { ...readClones(directory), warnings };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
