import { cloneLocation, scanClones, type CloneSide } from "./clones.ts";

const copiedMinimumTokens = 30;

type Pair = { sides: [CloneSide, CloneSide]; lines: number };
type Match = Pair & ({ kind: "copied" } | { kind: "similar"; similarity: number });

function* overlappingMatches(side: CloneSide, sameFile: Set<Match>, visited: Set<Match>) {
  for (const other of sameFile) {
    if (
      !other.sides.some(
        (to) => side.path === to.path && side.start <= to.end && to.start <= side.end,
      )
    )
      continue;
    sameFile.delete(other);
    if (visited.has(other)) continue;
    visited.add(other);
    yield other;
  }
}

export function connectedMatches(matches: Match[], starts: Match[]) {
  const byPath = new Map<string, Set<Match>>();
  for (const match of matches)
    for (const { path } of match.sides) {
      const sameFile = byPath.get(path) ?? new Set<Match>();
      sameFile.add(match);
      byPath.set(path, sameFile);
    }

  const groups: Match[][] = [];
  const visited = new Set<Match>();
  for (const start of starts) {
    if (visited.has(start)) continue;
    const group = [start];
    visited.add(start);
    for (const match of group)
      for (const side of match.sides) {
        const sameFile = byPath.get(side.path);
        if (!sameFile) continue;
        sameFile.delete(match);
        for (const other of overlappingMatches(side, sameFile, visited)) group.push(other);
      }
    groups.push(group);
  }
  return groups;
}

export function matchLocations(matches: Match[]) {
  return [...new Set(matches.flatMap(({ sides }) => sides.map(cloneLocation)))];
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
  const matches: Match[] = [];
  for (const { first, second, kind, tokens, similarity, lines } of clones) {
    const sides: Match["sides"] = [first, second];
    if (kind === "exact") {
      if (tokens >= copiedMinimumTokens) matches.push({ kind: "copied", sides, lines });
    } else {
      if (typeof similarity !== "number")
        throw new Error("jscpd returned a similar pair without its similarity");
      matches.push({ kind: "similar", sides, similarity, lines });
    }
  }
  const score = (match: Match) => (match.kind === "copied" ? 1 : match.similarity);
  matches.sort((a, b) => score(b) - score(a) || b.lines - a.lines);
  return { matches, analyzed, warnings };
}
