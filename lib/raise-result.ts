import { readFileSync } from "node:fs";

export type RaiseResult = { red: string } | { advisory: boolean };

export function summarizeRaise(at: {
  result: RaiseResult;
  pushed: boolean;
  logPath: string;
  publishedNote: () => string[];
}) {
  const { result, pushed, logPath } = at;
  if ("red" in result) {
    const what = pushed ? "committed and pushed" : result.red;
    return { verdict: "red" as const, note: `${what}; log ${logPath}`, showDepth: true };
  }
  const advisory = result.advisory ? `a high advisory is open; log ${logPath}` : "";
  const verdict = advisory ? "advisory" : pushed ? "green" : "current";
  const held = readFileSync(logPath, "utf8")
    .split("\n")
    .filter((line) => line.startsWith("[raise-pins] held "))
    .map((line) => line.slice("[raise-pins] ".length));
  const published = pushed ? at.publishedNote() : [];
  return {
    verdict,
    note: [...published, ...held, advisory].filter(Boolean).join("; "),
    showDepth: pushed,
  } as const;
}
