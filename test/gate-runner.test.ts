import { spawn } from "node:child_process";
import { expect, test, vi } from "vitest";
import { defined } from "../lib/defined.js";
import {
  formatStepLine,
  GateStepRunner,
  reportStoppedStep,
  stepConcurrencyLimit,
} from "../lib/gate-runner.ts";

test.each([
  { result: { name: "lint", code: 0, ms: 1250 }, expected: "[scaffolding] ok   lint 1.3 s" },
  {
    result: { name: "test", code: 1, ms: 400 },
    expected:
      "[scaffolding] FAIL test 0.4 s. Review the output above or look up the step in package.json and scaffolding's docs/gate.md, then fix the failure and rerun the same scaffolding check.",
  },
])("formatStepLine formats $result.name", ({ result, expected }) => {
  expect(formatStepLine(result)).toBe(expected);
});

test.each([
  { load: 8, cores: 16, expected: Infinity },
  { load: 16, cores: 16, expected: Infinity },
  { load: 20, cores: 16, expected: 12 },
  { load: 200, cores: 16, expected: 2 },
])("stepConcurrencyLimit($load, $cores) is $expected", ({ load, cores, expected }) => {
  expect(stepConcurrencyLimit(load, cores)).toBe(expected);
});

test("reportStoppedStep flushes buffered output before printing the stopped line", () => {
  const writes: string[] = [];
  const writeSpy = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    writes.push(String(chunk));
    return true;
  });
  const errorSpy = vi.spyOn(console, "error").mockImplementation((line: string) => {
    writes.push(line);
  });
  try {
    reportStoppedStep("test", "partial\n", "SIGTERM");
    expect(writes).toEqual([
      "partial\n",
      "[scaffolding] stopped test by SIGTERM because the gate was interrupted. Check any step output above, then rerun the same scaffolding check once the interruption is resolved.",
    ]);
  } finally {
    writeSpy.mockRestore();
    errorSpy.mockRestore();
  }
});

test("GateStepRunner.runParallel runs steps and records failing exit code", async () => {
  const writeSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const runner = new GateStepRunner(process.cwd(), process.env, 2);
    const ok = await runner.runParallel([
      ["pass", "true"],
      ["fail", "exit 2"],
    ]);
    expect(ok).toBe(false);
    expect(runner.results.map((r) => r.name).sort()).toEqual(["fail", "pass"]);
  } finally {
    writeSpy.mockRestore();
    errorSpy.mockRestore();
  }
});

test("GateStepRunner.runOrdered enforces after dependencies and runs slow steps after quick ones under load", async () => {
  const writeSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const runner = new GateStepRunner(process.cwd(), process.env, 2);
    const ok = await runner.runOrdered(
      [
        ["first", "sleep 0.05"],
        ["second", "true"],
        ["slow", "true"],
      ],
      { second: "first" },
      new Set(["first", "second"]),
    );
    expect(ok).toBe(true);
    const names = runner.results.map((r) => r.name);
    expect(names.indexOf("first")).toBeLessThan(names.indexOf("second"));
    expect(names.indexOf("second")).toBeLessThan(names.indexOf("slow"));
  } finally {
    writeSpy.mockRestore();
    errorSpy.mockRestore();
  }
});

test("GateStepRunner.runStep flushes buffered output ahead of its status line and turns signal exit into code 1", async () => {
  const writes: string[] = [];
  const writeSpy = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    writes.push(String(chunk));
    return true;
  });
  const errorSpy = vi.spyOn(console, "error").mockImplementation((line: string) => {
    writes.push(line);
  });
  try {
    const runner = new GateStepRunner(process.cwd(), process.env, Infinity);
    const ok = await runner.runStep("echo", "echo hello", true);
    expect(ok.code).toBe(0);
    expect(writes.slice(0, 2)).toEqual([
      "hello\n",
      expect.stringContaining("[scaffolding] ok   echo"),
    ]);

    const killed = await runner.runStep("sig", "kill -TERM $$", true);
    expect(killed.code).toBe(1);
    expect(writes[3]).toContain(
      ". Review the output above or look up the step in package.json and scaffolding's docs/gate.md, then fix the failure and rerun the same scaffolding check.",
    );
    expect(runner.results.map((r) => r.name)).toEqual(["echo", "sig"]);
  } finally {
    writeSpy.mockRestore();
    errorSpy.mockRestore();
  }
});

function terminateProcessGroup(pid: number): void {
  try {
    process.kill(-pid, "SIGTERM");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

test("GateStepRunner.installSignalHandlers reports running steps and re-raises SIGTERM", async () => {
  const script = [
    'import { GateStepRunner } from "./lib/gate-runner.ts";',
    "const runner = new GateStepRunner(process.cwd(), process.env, Infinity);",
    "runner.installSignalHandlers();",
    'void runner.runStep("nap", "echo started; sleep 10", true);',
    'process.stdout.write("READY\\n");',
  ].join("\n");
  const child = spawn(process.execPath, ["-e", script], {
    cwd: process.cwd(),
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  const pid = defined(child.pid, "child pid");
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  try {
    await new Promise<void>((ready) => {
      child.stdout.once("data", () => ready());
    });
    child.kill("SIGTERM");
    const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (done) => {
        child.on("close", (code, signal) => done({ code, signal }));
      },
    );
    expect(exit.signal).toBe("SIGTERM");
    expect(stderr).toContain(
      "[scaffolding] stopped nap by SIGTERM because the gate was interrupted. Check any step output above, then rerun the same scaffolding check once the interruption is resolved.",
    );
  } finally {
    terminateProcessGroup(pid);
  }
});

test("GateStepRunner.runOrdered stops the slow steps once a quick step fails, and starts none after it", async () => {
  const lines: string[] = [];
  const writeSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  const errorSpy = vi.spyOn(console, "error").mockImplementation((line: string) => {
    lines.push(line);
  });
  try {
    const runner = new GateStepRunner(process.cwd(), process.env, Infinity);
    const begun = performance.now();
    const ok = await runner.runOrdered(
      [
        ["quick", "sleep 0.2; exit 1"],
        ["other", "sleep 0.4"],
        ["slow", "sleep 30"],
        ["later", "true"],
      ],
      { later: "quick" },
      new Set(["quick", "other"]),
    );
    expect(ok).toBe(false);
    expect(performance.now() - begun).toBeLessThan(10_000);
    expect([...runner.stopped].sort()).toEqual(["later", "slow"]);
    expect(runner.results.find((r) => r.name === "other")?.code).toBe(0);
    expect(lines).toContain(
      "[scaffolding] stopped slow: quick failed first. Fix quick, then rerun the same scaffolding check, which runs slow again.",
    );
  } finally {
    writeSpy.mockRestore();
    errorSpy.mockRestore();
  }
});
