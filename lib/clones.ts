import { runJscpd } from "jscpd";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { scaffoldingCache } from "./pinned-binary.ts";
import { isObject, jsonObject } from "./repo.ts";

type CloneSide = { path: string; start: number; end: number };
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

function readClones(directory: string): Clone[] {
  const { duplicates } = jsonObject(readFileSync(join(directory, "jscpd-report.json"), "utf8"));
  if (!Array.isArray(duplicates)) throw new Error("jscpd did not return a clone list");
  return (duplicates as unknown[]).map((clone) => {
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
}

/** Runs jscpd over copies of the files, so that neither ignore files nor its own configuration in
 * the repository change what it reads. */
export function scanClones(root: string, files: string[], flags: string[]) {
  const directory = mkdtempSync(join(scaffoldingCache(root, [], "Duplicates"), "duplicates-"));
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
    for (const line of run.stderr.split("\n"))
      if (/^warning: (?!jscpd analyzed no files)/i.test(line)) console.error(line);
    if (run.status === null) throw new Error(`jscpd terminated by ${run.signal}`);
    if (run.status !== 0)
      throw new Error(run.stderr || run.stdout || `jscpd exited with status ${run.status}`);
    return readClones(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
