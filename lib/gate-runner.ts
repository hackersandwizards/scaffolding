import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { SIGNALS } from "./repo.ts";

export type StepResult = { name: string; code: number; ms: number };
export type GateStep = [string, string];

export function formatStepLine(result: StepResult): string {
  const duration = `${(result.ms / 1000).toFixed(1)} s`;
  const step = `${result.name} ${duration}`;
  return result.code
    ? `[scaffolding] FAIL ${step}. Review the output above or look up the step in package.json and scaffolding's docs/gate.md, then fix the failure and rerun the same scaffolding check.`
    : `[scaffolding] ok   ${step}`;
}

export function stepConcurrencyLimit(load: number, cores: number): number {
  // Above one waiting process per core, the tests and the build run one after another once the quick
  // shared checks have run side by side: started all at once on a loaded machine, they starved each
  // other past every fixed limit inside them, and a correct tree went red. The repository's steps then
  // run `width` at a time: the cores times the share of a core each waiting process gets, at least 2.
  return load > cores ? Math.max(2, Math.floor((cores * cores) / load)) : Infinity;
}

/**
 * Whether nobody watches this run: a T3 hand-over to a delegate thread, or, outside T3, a session
 * Claude Code marks unattended. T3 starts every session, the person's own included, with
 * CLAUDE_CODE_SESSION_ATTENDED=0, so inside T3 only the thread says it.
 */
export function unattendedRun(env: NodeJS.ProcessEnv): boolean {
  const thread = env.T3CODE_THREAD_ID;
  if (thread !== undefined) return thread.startsWith("thread:delegated-task:");
  return env.CLAUDE_CODE_SESSION_ATTENDED === "0";
}

/** Signals a process and every process below it, deepest first, so none is left to run on. */
export function stopTree(pid: number): void {
  const table = spawnSync("ps", ["-A", "-o", "pid=", "-o", "ppid="], { encoding: "utf8" }).stdout;
  const children = new Map<number, number[]>();
  for (const line of table.split("\n")) {
    const [child, parent] = line.trim().split(/\s+/).map(Number);
    if (child && parent) children.set(parent, [...(children.get(parent) ?? []), child]);
  }
  const tree: number[] = [];
  const walk = (at: number) => {
    for (const child of children.get(at) ?? []) walk(child);
    tree.push(at);
  };
  walk(pid);
  for (const each of tree)
    try {
      process.kill(each, "SIGTERM");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
}

export function reportStoppedStep(name: string, out: string, signal: NodeJS.Signals): void {
  process.stderr.write(out);
  console.error(
    `[scaffolding] stopped ${name} by ${signal} because the gate was interrupted. Check any step output above, then rerun the same scaffolding check once the interruption is resolved.`,
  );
}

export const stoppedLine = (name: string, failed: string) =>
  `[scaffolding] stopped ${name}: ${failed} failed first. Fix ${failed}, then rerun the same scaffolding check, which runs ${name} again.`;

export class GateStepRunner {
  readonly results: StepResult[] = [];
  private readonly running = new Map<string, { out: string; child?: ChildProcess }>();
  /** The quick step whose failure stopped the slow ones, once one has, and the steps it stopped. */
  private halted: string | undefined;
  readonly stopped = new Set<string>();
  private readonly root: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly width: number;

  constructor(root: string, env: NodeJS.ProcessEnv, width: number) {
    this.root = root;
    this.env = env;
    this.width = width;
  }

  installSignalHandlers(): void {
    // A signal ends the steps through check-lock, which signals the whole group; this prints what the
    // running ones said so far and names them, then dies by the same signal.
    for (const signal of SIGNALS)
      process.on(signal, () => {
        for (const [name, step] of this.running) reportStoppedStep(name, step.out, signal);
        process.removeAllListeners(signal);
        process.kill(process.pid, signal);
      });
  }

  // A step is reported the moment it ends, its output ahead of its line, so a red step shows at once
  // rather than after its slowest sibling, and a gate cut off still shows every step that ended.
  runStep(name: string, command: string, buffered: boolean): Promise<StepResult> {
    const begun = performance.now();
    const step: { out: string; child?: ChildProcess } = { out: "" };
    this.running.set(name, step);
    return new Promise((done) => {
      // Unattended on macOS, a step and its tools run under the utility clamp: an attended
      // session keeps the cores, and the step slows about threefold under load.
      const clamp = process.platform === "darwin" && unattendedRun(this.env);
      const [file, ...args] = [
        ...(clamp ? ["taskpolicy", "-c", "utility"] : []),
        "sh",
        "-c",
        command,
      ];
      const child = spawn(file ?? "sh", args, {
        cwd: this.root,
        env: this.env,
        stdio: buffered ? ["ignore", "pipe", "pipe"] : "inherit",
      });
      step.child = child;
      child.stdout?.on("data", (d) => (step.out += d));
      child.stderr?.on("data", (d) => (step.out += d));
      child.on("close", (code, signal) => {
        const result = { name, code: code ?? 1, ms: performance.now() - begun };
        const finish = () => {
          this.running.delete(name);
          process.stderr.write(step.out);
          console.error(
            this.halted && this.stopped.has(name) && result.code
              ? stoppedLine(name, this.halted)
              : formatStepLine(result),
          );
          this.results.push(result);
          done(result);
        };
        // A group interrupt can close the child before this process handles the same signal.
        // Keep the step visible to the handler for one turn before treating its exit as a failure.
        if (signal && SIGNALS.some((interrupt) => interrupt === signal)) setImmediate(finish);
        else finish();
      });
    });
  }

  async runParallel(steps: readonly GateStep[]): Promise<boolean> {
    if (!Number.isFinite(this.width)) {
      const settled = await Promise.all(
        steps.map(([name, cmd]) => this.runStep(name, cmd, steps.length > 1)),
      );
      return settled.every((r) => r.code === 0);
    }
    const queue = [...steps];
    const settled: StepResult[] = [];
    // One at a time, a step writes straight to the terminal.
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [name, cmd] = next;
        settled.push(await this.runStep(name, cmd, this.width > 1 && steps.length > 1));
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.width, queue.length) }, worker));
    return settled.every((r) => r.code === 0);
  }

  /** Ends every running step outside `quick` and keeps the ones not yet started from starting. */
  private halt(failed: string, quick: ReadonlySet<string>) {
    if (this.halted) return;
    this.halted = failed;
    for (const [name, step] of this.running)
      if (!quick.has(name) && step.child?.pid) {
        this.stopped.add(name);
        stopTree(step.child.pid);
      }
  }

  // A step named in `after` starts once the step it names, listed before it, has finished, passed
  // or failed. Under load the steps named in `quick` still run side by side, and the others then run
  // one at a time. A quick step that fails stops the others: the slow ones would only add minutes
  // to a run that is red already.
  async runOrdered(
    steps: readonly GateStep[],
    after: Record<string, string>,
    quick: ReadonlySet<string>,
  ): Promise<boolean> {
    const runs = new Map<string, Promise<StepResult>>();
    const begin = (name: string, cmd: string, buffered: boolean): Promise<StepResult> => {
      if (this.halted && !quick.has(name)) {
        this.stopped.add(name);
        console.error(stoppedLine(name, this.halted));
        return Promise.resolve({ name, code: 1, ms: 0 });
      }
      return this.runStep(name, cmd, buffered).then((result) => {
        if (result.code && quick.has(name)) this.halt(name, quick);
        return result;
      });
    };
    const start = (name: string, cmd: string, buffered: boolean) => {
      const first = runs.get(after[name] ?? "");
      runs.set(
        name,
        first ? first.then(() => begin(name, cmd, buffered)) : begin(name, cmd, buffered),
      );
    };
    const loaded = Number.isFinite(this.width);
    const queue = loaded ? steps.filter(([name]) => !quick.has(name)) : [];
    const beside = steps.filter((step) => !queue.includes(step));
    for (const [name, cmd] of beside) start(name, cmd, steps.length > 1);
    if (queue.length) await Promise.all(runs.values());
    for (const [name, cmd] of queue) {
      start(name, cmd, false);
      await runs.get(name);
    }
    return (await Promise.all(runs.values())).every((r) => r.code === 0);
  }
}
