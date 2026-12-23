import { lstatSync } from "node:fs";
import { join } from "node:path";
import { git } from "./repo.ts";

export const inNodeModules = (path: string) => path.split("/").includes("node_modules");

export function indexInputModes(root: string, ...pathspecs: string[]) {
  const modes = new Map<string, number>();
  const entries = git(["ls-files", "--stage", "-z", "--", ...pathspecs], root).toString();
  for (const entry of entries.split("\0")) {
    const header = /^100([67][0-7]{2}) [0-9a-f]+ 0\t/.exec(entry);
    if (!header) continue;
    const path = entry.slice(header[0].length);
    if (!inNodeModules(path)) modes.set(path, Number.parseInt(header[1], 8));
  }
  return modes;
}

export const indexInputs = (root: string, ...pathspecs: string[]) => [
  ...indexInputModes(root, ...pathspecs).keys(),
];

export const trackedInputs = (root: string, ...pathspecs: string[]) =>
  indexInputs(root, ...pathspecs).filter((path) => regularInput(root, path));

export function treeInputs(root: string, ref: string): string[] {
  return git(["ls-tree", "-rz", ref], root)
    .toString()
    .split("\0")
    .filter((entry) => /^100[67][0-7]{2} blob /.test(entry))
    .map((entry) => entry.slice(entry.indexOf("\t") + 1))
    .filter((path) => !inNodeModules(path));
}

export function regularInput(root: string, path: string): boolean {
  const parts = path.split("/");
  const leaf = parts.pop();
  if (leaf === undefined) return false;
  let directory = root;
  for (const part of parts) {
    directory = join(directory, part);
    if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) return false;
  }
  return lstatSync(join(directory, leaf), { throwIfNoEntry: false })?.isFile() === true;
}
