import type { GateStepRunner } from "./gate-runner.ts";

const tenths = (value: number) => Math.round(value * 10) / 10;

/**
 * Prints the gate's verdict line, naming the red steps in `order` and the ones a quick step's
 * failure stopped.
 */
export function reportGate(
  runner: Pick<GateStepRunner, "results" | "stopped">,
  run: { order: readonly string[]; ok: boolean; ms: number },
) {
  const failed = (name: string) => runner.results.some((r) => r.name === name && r.code);
  const red = run.order.filter((name) => !runner.stopped.has(name) && failed(name));
  const stopped = run.order.filter((name) => runner.stopped.has(name));
  const seconds = tenths(run.ms / 1000);
  console.error(
    `[scaffolding] ${run.ok ? "passed" : "failed"} in ${seconds.toFixed(1)} s${red.length ? `: ${red.join(", ")}` : ""}${stopped.length ? ` (stopped: ${stopped.join(", ")})` : ""}`,
  );
}
