import {
  cloneLocation,
  duplicateMinimum,
  scanClones,
  type Clone,
  type CloneSide,
} from "./clones.ts";

type SimilarMatch =
  | { kind: "copied"; sides: CloneSide[] }
  | { kind: "similar"; sides: [CloneSide, CloneSide]; similarity: number; lines: number };

function copiedGroups(exact: Clone[]): SimilarMatch[] {
  const links = new Map<string, CloneSide[]>();
  for (const { first, second } of exact) {
    for (const [from, to] of [
      [first, second],
      [second, first],
    ]) {
      const key = cloneLocation(from);
      const neighbors = links.get(key);
      if (neighbors) neighbors.push(to);
      else links.set(key, [to]);
    }
  }

  const groups: SimilarMatch[] = [];
  for (const { first } of exact) {
    if (!links.has(cloneLocation(first))) continue;
    const queue = [first];
    const sides: CloneSide[] = [];
    for (const side of queue) {
      const key = cloneLocation(side);
      const neighbors = links.get(key);
      if (!neighbors) continue;
      links.delete(key);
      sides.push(side);
      for (const neighbor of neighbors) queue.push(neighbor);
    }
    groups.push({ kind: "copied", sides });
  }
  return groups;
}

export function similarFunctions(root: string, files: string[]) {
  if (!files.length) return { matches: [], analyzed: 0, warnings: [] };
  const { clones, analyzed, warnings } = scanClones(root, files, [
    "--similarity=0.8",
    "--min-nodes",
    "60",
    "--min-lines",
    "1",
    "--min-tokens",
    "20",
    "--max-size",
    "10mb",
  ]);
  const exact: Clone[] = [];
  const similar: Extract<SimilarMatch, { kind: "similar" }>[] = [];
  for (const clone of clones) {
    if (clone.kind === "exact") {
      if (clone.tokens >= duplicateMinimum.tokens) exact.push(clone);
    } else {
      if (typeof clone.similarity !== "number")
        throw new Error("jscpd returned a similar pair without its similarity");
      similar.push({
        kind: "similar",
        sides: [clone.first, clone.second],
        similarity: clone.similarity,
        lines: clone.lines,
      });
    }
  }
  exact.sort((a, b) => b.lines - a.lines);
  similar.sort((a, b) => b.similarity - a.similarity || b.lines - a.lines);
  return { matches: [...copiedGroups(exact), ...similar], analyzed, warnings };
}
