import { appendFileSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import type { GateStepRunner } from "./gate-runner.ts";

const tenths = (value: number) => Math.round(value * 10) / 10;

/**
 * Prints the gate's verdict line, naming the red steps in `order` and the ones a quick step's
 * failure stopped, and appends one line per run to node_modules/.cache/scaffolding/gate-times.jsonl,
 * so the gate's own times answer where its minutes go: mode, load at the start, verdict, and each
 * step's seconds and exit code.
 */
export function reportGate(
  root: string,
  runner: Pick<GateStepRunner, "results" | "stopped">,
  run: {
    order: readonly string[];
    mode: string;
    load: number;
    cores: number;
    ok: boolean;
    ms: number;
    passedOnTree: string[];
  },
) {
  const failed = (name: string) => runner.results.some((r) => r.name === name && r.code);
  const red = run.order.filter((name) => !runner.stopped.has(name) && failed(name));
  const stopped = run.order.filter((name) => runner.stopped.has(name));
  const seconds = tenths(run.ms / 1000);
  console.error(
    `[scaffolding] ${run.ok ? "passed" : "failed"} in ${seconds.toFixed(1)} s${red.length ? `: ${red.join(", ")}` : ""}${stopped.length ? ` (stopped: ${stopped.join(", ")})` : ""}`,
  );
  const folder = join(root, "node_modules/.cache/scaffolding");
  mkdirSync(folder, { recursive: true });
  const line = {
    at: new Date().toISOString(),
    repo: basename(root),
    mode: run.mode,
    hook: process.env.SCAFFOLDING_GIT_HOOK === "1",
    load: tenths(run.load),
    cores: run.cores,
    verdict: run.ok ? "passed" : "failed",
    seconds,
    steps: Object.fromEntries(runner.results.map((r) => [r.name, [tenths(r.ms / 1000), r.code]])),
    passedOnTree: run.passedOnTree,
    stopped,
  };
  appendFileSync(join(folder, "gate-times.jsonl"), `${JSON.stringify(line)}\n`);
}
