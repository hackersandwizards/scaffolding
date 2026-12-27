import { scanClones, type Clone } from "./clones.ts";

export type SimilarPair = Clone & { similarity: number };

/** Pairs of functions with the same structure under other names, and copied blocks as the
 * `duplicates` step counts them. A copied function is no similar one to jscpd. */
export function similarFunctions(root: string, files: string[]) {
  if (!files.length) return [];
  const clones = scanClones(root, files, [
    "--similarity=0.8",
    // Smaller functions of one shape match without sharing a rule.
    ...["--min-nodes", "60"],
    // jscpd skips a file below or above these limits, and two lines can hold a rule.
    ...["--min-lines", "1", "--min-tokens", "20", "--max-size", "10mb"],
  ]);
  const pairs = clones.flatMap((clone): SimilarPair[] => {
    if (clone.kind === "exact")
      return clone.lines >= 5 && clone.tokens >= 50 ? [{ ...clone, similarity: 1 }] : [];
    if (typeof clone.similarity !== "number")
      throw new Error("jscpd returned a similar pair without its similarity");
    return [{ ...clone, similarity: clone.similarity }];
  });
  return pairs.sort((a, b) => b.similarity - a.similarity || b.lines - a.lines);
}
