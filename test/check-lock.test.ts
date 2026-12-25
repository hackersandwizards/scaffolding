import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, assert, describe, expect, it, vi } from "vitest";
import { defined } from "../lib/defined.js";
import { listenLock, lockPort } from "../template/.githooks/check-lock-record.ts";
import { limit } from "@hackersandwizards/scaffolding/test-timeout";
import { fileReady, until, untilHeld } from "./wait.ts";

const SCRIPT = resolve(import.meta.dirname, "../template/.githooks/check-lock.ts");

function probeBuildProcess(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "ESRCH") throw error;
    return false;
  }
}

it("unexpected build liveness failure surfaces", () => {
  using kill = vi.spyOn(process, "kill").mockImplementation(() => {
    throw new Error("build liveness fault");
  });
  expect(() => probeBuildProcess(process.pid)).toThrow("build liveness fault");
  expect(kill).toHaveBeenCalledWith(process.pid, 0);
});

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const lockPath = (): string => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "check-lock-")));
  roots.push(root);
  return join(root, "check.lock");
};

interface Run {
  status: number;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
}

const run = (lock: string, argv: string[], env: Record<string, string> = {}): Run => {
  const { status, signal, stdout, stderr } = spawnSync("bun", argv, {
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, CHECK_LOCK: lock, ...env },
    // A wait that never ends would otherwise hang the test past the runner's own timeout.
    timeout: 20_000,
  });
  return { status: status ?? -1, signal, stdout, stderr };
};

const HOLDING = resolve(import.meta.dirname, "../template/.githooks/check-lock-record.ts");

/** A holder of `lock` in a process of its own, since `run` blocks this one. */
async function heldBy(lock: string, command: string[] = ["other"]) {
  const source = `import { listenLock } from ${JSON.stringify(HOLDING)};
    if (await listenLock(${JSON.stringify(lock)}, { pid: process.pid, command: ${JSON.stringify(command)} })) console.log("held");`;
  const child = spawn("bun", ["-e", source], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((go) => child.stdout.once("data", go));
  return { pid: defined(child.pid, "the holder pid"), [Symbol.dispose]: () => void child.kill() };
}

const free = async (lock: string) => {
  const probe = await listenLock(lock, { pid: process.pid, command: [] });
  await probe?.release();
  return probe !== undefined;
};

describe("check-lock serialises the checks", () => {
  // `spawn`, not `execFileSync`: synchronous children would serialise themselves and the assertion
  // would hold with no lock at all.
  it(
    "never lets two runs overlap",
    async () => {
      const lock = lockPath();
      const [inside, breach] = [`${lock}.inside`, `${lock}.breach`];
      const body = `if [ -e ${inside} ]; then : > ${breach}; fi; : > ${inside}; sleep 0.3; rm -f ${inside}`;

      await Promise.all(
        Array.from(
          { length: 6 },
          () =>
            new Promise<void>((done, fail) => {
              const child = spawn("bun", [SCRIPT, "sh", "-c", body], {
                env: { ...process.env, CHECK_LOCK: lock },
                stdio: "ignore",
              });
              child.on("error", fail);
              child.on("close", () => done());
            }),
        ),
      );

      expect(existsSync(breach)).toBe(false);
      expect(existsSync(inside)).toBe(false);
    },
    limit(60_000),
  );

  it("releases the lock when the run finishes", async () => {
    const lock = lockPath();
    run(lock, [SCRIPT, "true"]);
    expect(await free(lock)).toBe(true);
  });

  it(
    "hands the lock on in the order the waiters came",
    async () => {
      const lock = lockPath();
      const order = `${lock}.order`;
      const start = (name: string) =>
        new Promise((done) =>
          spawn("bun", [SCRIPT, "sh", "-c", `echo ${name} >> ${order}; sleep 1`], {
            env: { ...process.env, CHECK_LOCK: lock },
            stdio: "ignore",
          }).on("close", done),
        );
      const first = start("first");
      await untilHeld(lock);
      const second = start("second");
      await delay(500);
      await Promise.all([first, second, start("third")]);
      expect(readFileSync(order, "utf8")).toBe("first\nsecond\nthird\n");
    },
    limit(30_000),
  );

  it.each([
    { how: "stays silent", stranger: () => createServer() },
    { how: "closes at once", stranger: () => createServer((socket) => socket.end()) },
  ])(
    "runs unserialised where the port is held by a program that $how",
    async ({ stranger: start }) => {
      const lock = lockPath();
      const stranger = start().listen(lockPort(lock), "127.0.0.1");
      try {
        const child = spawn("bun", [SCRIPT, "echo", "ran"], {
          env: { ...process.env, CHECK_LOCK: lock },
          stdio: ["ignore", "pipe", "pipe"],
        });
        let [stdout, stderr] = ["", ""];
        child.stdout.on("data", (chunk: Buffer) => (stdout += chunk));
        child.stderr.on("data", (chunk: Buffer) => (stderr += chunk));
        await new Promise((done) => child.on("close", done));
        expect(stdout).toBe("ran\n");
        expect(stderr).toMatch(/lock unusable .*no check-lock.*running "echo ran" unserialised/);
      } finally {
        stranger.close();
      }
    },
    limit(30_000),
  );

  // A gate's own test took a lock on the port of the gate running it, and waited for its parent.
  it("runs unserialised where another lock holds the port, instead of waiting for it", async () => {
    const lock = lockPath();
    let other = lockPath();
    for (let n = 0; lockPort(other) !== lockPort(lock); n++) other = `${lock}-${n}`;
    using _holder = await heldBy(other);
    const result = run(lock, [SCRIPT, "echo", "ran"]);
    expect(result.stdout).toBe("ran\n");
    expect(result.stderr).toContain(`serves another lock, ${other}`);
  });

  it("reports the command's exit code rather than its own, and names it on stdout", () => {
    const result = run(lockPath(), [SCRIPT, "sh", "-c", "exit 3"]);
    expect(result.status).toBe(3);
    expect(result.stdout).toContain("failed (exit 3)");
  });

  it("names the signal that killed the command, which reports no exit code of its own", () => {
    const result = run(lockPath(), [SCRIPT, "sh", "-c", "kill -9 $$"]);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("failed (killed by SIGKILL)");
  });

  it(
    "fails without running once the wait is exhausted, and leaves the live holder's lock alone",
    async () => {
      const lock = lockPath();
      using holder = await heldBy(lock);
      const result = run(lock, [SCRIPT, "echo", "ran"], { CHECK_LOCK_WAIT_MS: "1500" });
      expect(result.status).toBe(1);
      expect(result.stdout).not.toContain("ran");
      expect(result.stderr).toContain(`pid ${holder.pid} still holds`);
      expect(await free(lock)).toBe(false);
    },
    limit(30_000),
  );

  it(
    "gives up at once under a wait of 0, without a poll's sleep",
    async () => {
      const lock = lockPath();
      using holder = await heldBy(lock);
      const result = run(lock, [SCRIPT, "echo", "ran"], { CHECK_LOCK_WAIT_MS: "0" });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(`pid ${holder.pid} still holds ${lock} after 0s`);
    },
    limit(30_000),
  );

  it(
    "waits under a wait of 0 for a holder running the same command",
    async () => {
      const lock = lockPath();
      const first = spawn("bun", [SCRIPT, "sh", "-c", "sleep 2"], {
        env: { ...process.env, CHECK_LOCK: lock },
        stdio: "ignore",
      });
      const done = new Promise((resolve) => first.on("close", resolve));
      await untilHeld(lock);
      const same = run(lock, [SCRIPT, "sh", "-c", "sleep 2"], { CHECK_LOCK_WAIT_MS: "0" });
      await done;
      expect(same.status).toBe(0);
      expect(same.stderr).toBe("");
    },
    limit(30_000),
  );

  it(
    "starts the wait again whenever the lock passes on",
    async () => {
      const lock = lockPath();
      const start = (command: string) =>
        new Promise<number | null>((done) =>
          spawn("bun", [SCRIPT, "sh", "-c", command], {
            env: { ...process.env, CHECK_LOCK: lock },
            stdio: "ignore",
          }).on("close", done),
        );
      const first = start("sleep 2");
      await untilHeld(lock);
      const second = start("sleep 2");
      await delay(500);
      // Longer than either holder alone, shorter than both.
      const third = run(lock, [SCRIPT, "echo", "ran"], { CHECK_LOCK_WAIT_MS: "3500" });
      expect(third.stdout).toBe("ran\n");
      expect(await first).toBe(0);
      expect(await second).toBe(0);
    },
    limit(60_000),
  );

  it(
    "reads an empty wait as the default, not as a wait of 0",
    async () => {
      const lock = lockPath();
      using _holder = await heldBy(lock);
      const child = spawn("bun", [SCRIPT, "echo", "ran"], {
        env: { ...process.env, CHECK_LOCK: lock, CHECK_LOCK_WAIT_MS: "" },
        stdio: "ignore",
      });
      let exited = false;
      child.on("exit", () => (exited = true));
      await new Promise((go) => setTimeout(go, 3_000));
      expect(exited).toBe(false);
      child.kill("SIGKILL");
    },
    limit(30_000),
  );

  // An empty lock path was unusable, and the command ran unserialised.
  it("reads an empty CHECK_LOCK as unset, taking the checkout's lock", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "check-lock-")));
    roots.push(dir);
    using holder = await heldBy(join(dir, "node_modules/.check.lock"));
    const result = spawnSync("bun", [SCRIPT, "echo", "ran"], {
      cwd: dir,
      env: { ...process.env, CHECK_LOCK: "", CHECK_LOCK_WAIT_MS: "0" },
      encoding: "utf8",
    });
    expect(result.stdout).not.toContain("ran");
    expect(result.stderr).toContain(`pid ${holder.pid} still holds`);
  });

  it(
    "refuses a wait that is not a number instead of waiting forever",
    () => {
      const result = run(lockPath(), [SCRIPT, "echo", "ran"], { CHECK_LOCK_WAIT_MS: "15min" });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        "error: CHECK_LOCK_WAIT_MS is invalid, so check-lock cannot bound the wait for a lock. Set it to a finite number of milliseconds or unset it for the default.",
      );
      expect(result.stdout).not.toContain("ran");
    },
    limit(30_000),
  );

  it("refuses an invalid overall run limit", () => {
    const result = run(lockPath(), [SCRIPT, "true"], { CHECK_LOCK_RUN_S: "forever" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      "error: CHECK_LOCK_RUN_S is invalid, so check-lock cannot set the limit for the wait and command. Set it to a finite number of seconds or unset it to run without a limit.",
    );
  });

  it("shows how to supply the missing command", () => {
    const result = run(lockPath(), [SCRIPT]);
    expect(result.status).toBe(2);
    expect(result.stderr).toBe(
      "[check-lock] No command was supplied to run under the lock. Pass an executable and its arguments, or run check-lock --help for usage.\nusage: check-lock <command> [args...]\n",
    );
  });
});

describe("check-lock wraps a consumer's build", () => {
  it(
    "holds a build back until the running check has finished",
    async () => {
      const lock = lockPath();
      const done = `${lock}.check-done`;
      const check = spawn("bun", [SCRIPT, "sh", "-c", `sleep 1; : > ${done}`], {
        env: { ...process.env, CHECK_LOCK: lock },
        stdio: "ignore",
      });
      const finished = new Promise((go) => check.on("close", go));
      await untilHeld(lock);

      const build = run(lock, [SCRIPT, "sh", "-c", `test -e ${done} && echo built`]);
      await finished;
      expect(build.status).toBe(0);
      expect(build.stdout).toBe("built\n");
    },
    limit(30_000),
  );

  // The gate's own catalog step and a Playwright webServer inside it run the wrapped build.
  it(
    "runs a build nested inside a locked command at once",
    () => {
      const lock = lockPath();
      const result = run(lock, [SCRIPT, "bun", SCRIPT, "echo", "built"], {
        CHECK_LOCK_WAIT_MS: "1500",
      });
      expect(result.status).toBe(0);
      expect(result.stdout).toBe("built\n");
    },
    limit(30_000),
  );

  it(
    "still takes the lock a different checkout's command holds",
    async () => {
      const lock = lockPath();
      using _holder = await heldBy(lock);
      const result = run(lock, [SCRIPT, "echo", "built"], {
        CHECK_LOCK_WAIT_MS: "1500",
        SCAFFOLDING_LOCKED: `${lock}.other`,
      });
      expect(result.status).toBe(1);
      expect(result.stdout).not.toContain("built");
    },
    limit(30_000),
  );

  // Killing check-lock alone left the build running beside a lock whose dead holder read as stale,
  // and a terminal's Ctrl-C ended check-lock before a build still shutting down had exited.
  it.each([
    { how: "a kill of check-lock alone", signal: "SIGTERM", group: false, target: 1 },
    { how: "a Ctrl-C to the whole process group", signal: "SIGINT", group: true, target: -1 },
  ] as const)(
    "holds the lock until the build has exited after $how",
    async ({ signal, group, target }) => {
      const lock = lockPath();
      const pidFile = `${lock}.child`;
      // The build sits under a shell, as in `check-lock sh -c 'cd catalog && astro build'`, and
      // takes a second to shut down. The trailing `:` keeps a shell that execs its last command.
      const build = `trap 'sleep 1; exit 1' INT TERM; echo $$ > ${pidFile}; while :; do sleep 0.1; done`;
      const wrapped = ["sh", "-c", 'cd . && sh -c "$1"; :', "sh", build];
      const check = spawn("bun", [SCRIPT, ...wrapped], {
        env: { ...process.env, CHECK_LOCK: lock },
        stdio: "ignore",
        detached: group,
      });
      const finished = new Promise<NodeJS.Signals | null>((go) =>
        check.on("close", (_, how) => go(how)),
      );
      await until(
        () => fileReady(pidFile, (text) => text.endsWith("\n")),
        `the build's pid at ${pidFile}`,
      );
      const child = Number(readFileSync(pidFile, "utf8"));
      const holderPid = check.pid;
      assert(holderPid, "check-lock should have started");
      process.kill(target * holderPid, signal);
      // A regression must fail here, not hang the run or leave the build behind.
      const died = await Promise.race([finished, Bun.sleep(10_000).then(() => "hung")]);
      let alive: boolean;
      try {
        alive = probeBuildProcess(child);
      } finally {
        for (const pid of [holderPid, child]) {
          try {
            process.kill(pid, "SIGKILL");
          } catch (error) {
            assert(
              (error as NodeJS.ErrnoException).code === "ESRCH",
              `could not clean up pid ${pid}: ${String(error)}`,
            );
          }
        }
      }
      expect(alive).toBe(false);
      expect(died).toBe(signal);
      expect(await free(lock)).toBe(true);
    },
    limit(30_000),
  );

  // A CI cancel or a harness timeout SIGKILLs the caller's group, which the command's own group
  // escapes: the next run must wait for that command, not read the dead holder as stale.
  it(
    "holds a build back while the command of a SIGKILLed holder still runs",
    async () => {
      const lock = lockPath();
      const done = `${lock}.build-done`;
      const check = spawn("bun", [SCRIPT, "sh", "-c", `sleep 3; : > ${done}`], {
        env: { ...process.env, CHECK_LOCK: lock },
        stdio: "ignore",
        detached: true,
      });
      await untilHeld(lock);
      // Reaped first, so the next run meets a caller that is gone.
      const reaped = new Promise((go) => check.on("close", go));
      process.kill(-defined(check.pid, "the check-lock process pid"), "SIGKILL");
      await reaped;
      const next = run(lock, [SCRIPT, "sh", "-c", `test -e ${done} && echo built`], {
        CHECK_LOCK_WAIT_MS: "15000",
      });
      expect(next.status).toBe(0);
      expect(next.stdout).toBe("built\n");
    },
    limit(30_000),
  );

  // A command may leave a process behind on purpose: that group member holds nothing.
  it(
    "holds nothing for a process a finished command left behind",
    () => {
      const lock = lockPath();
      const pidFile = `${lock}.left`;
      run(lock, [SCRIPT, "sh", "-c", `sleep 30 >/dev/null 2>&1 & echo $! > ${pidFile}`]);
      try {
        const next = run(lock, [SCRIPT, "echo", "ran"], { CHECK_LOCK_WAIT_MS: "0" });
        expect(next.stdout).toBe("ran\n");
      } finally {
        process.kill(Number(readFileSync(pidFile, "utf8")), "SIGKILL");
      }
    },
    limit(30_000),
  );

  it(
    "ends the group of a command killed on its own before it lets the lock go",
    async () => {
      const lock = lockPath();
      const [pidFile, done] = [`${lock}.pid`, `${lock}.step-done`];
      const check = spawn(
        "bun",
        [SCRIPT, "sh", "-c", `(sleep 3; : > ${done}) & echo $$ > ${pidFile}; wait`],
        { env: { ...process.env, CHECK_LOCK: lock }, stdio: "ignore" },
      );
      const finished = new Promise((go) => check.on("close", go));
      await until(() => fileReady(pidFile, (text) => text.endsWith("\n")), `the pid at ${pidFile}`);
      process.kill(Number(readFileSync(pidFile, "utf8")), "SIGTERM");
      await finished;
      expect(await free(lock)).toBe(true);
      await Bun.sleep(4_000);
      expect(existsSync(done)).toBe(false);
    },
    limit(60_000),
  );

  it(
    "kills a group that outlives a lone signal, so the lock is not held for ever",
    async () => {
      const lock = lockPath();
      const pidFile = `${lock}.pid`;
      const check = spawn(
        "bun",
        [SCRIPT, "sh", "-c", `(trap '' TERM; sleep 60) & echo $$ > ${pidFile}; wait`],
        { env: { ...process.env, CHECK_LOCK: lock }, stdio: "ignore" },
      );
      const finished = new Promise((go) => check.on("close", go));
      await until(() => fileReady(pidFile, (text) => text.endsWith("\n")), `the pid at ${pidFile}`);
      const sent = Date.now();
      process.kill(Number(readFileSync(pidFile, "utf8")), "SIGTERM");
      await finished;
      expect(Date.now() - sent).toBeLessThan(30_000);
      expect(await free(lock)).toBe(true);
    },
    limit(90_000),
  );

  // A command that ignores the SIGTERM at the bound is killed 10 s later.
  it(
    "stops a command past CHECK_LOCK_RUN_S, kills it 10 s later, and releases the lock",
    async () => {
      const lock = lockPath();
      const started = Date.now();
      const result = spawnSync("bun", [SCRIPT, "sh", "-c", "trap '' TERM; sleep 60"], {
        encoding: "utf-8",
        env: { ...process.env, CHECK_LOCK: lock, CHECK_LOCK_RUN_S: "1" },
        timeout: 40_000,
      });
      expect(result.status).toBe(124);
      expect(result.stderr).toContain(
        "[check-lock] \"sh -c trap '' TERM; sleep 60\" did not finish within 1 s (CHECK_LOCK_RUN_S), so check-lock stopped the run. Increase CHECK_LOCK_RUN_S or unset it if the wait and command need more time.",
      );
      expect(Date.now() - started).toBeLessThan(30_000);
      expect(await free(lock)).toBe(true);
    },
    limit(60_000),
  );

  // A wait of 0 waits in full for a holder of the same command, which may be an unbounded install.
  it(
    "stops its wait for the lock past CHECK_LOCK_RUN_S, and leaves the holder's lock alone",
    async () => {
      const lock = lockPath();
      using _holder = await heldBy(lock, ["true"]);
      const started = Date.now();
      const result = spawnSync("bun", [SCRIPT, "true"], {
        encoding: "utf-8",
        env: { ...process.env, CHECK_LOCK: lock, CHECK_LOCK_WAIT_MS: "0", CHECK_LOCK_RUN_S: "1" },
        timeout: 20_000,
      });
      expect(result.status).toBe(124);
      expect(result.stderr).toContain(
        '[check-lock] "true" did not finish within 1 s (CHECK_LOCK_RUN_S), so check-lock stopped the run. Increase CHECK_LOCK_RUN_S or unset it if the wait and command need more time.',
      );
      expect(Date.now() - started).toBeLessThan(15_000);
      expect(await free(lock)).toBe(false);
    },
    limit(30_000),
  );

  it("reads a CHECK_LOCK_RUN_S past setTimeout's range as a long bound, not as none left", () => {
    const result = run(lockPath(), [SCRIPT, "sh", "-c", "sleep 1; echo ran"], {
      CHECK_LOCK_RUN_S: "2147484",
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("ran\n");
  });

  it("names a command that cannot start", () => {
    const result = run(lockPath(), [SCRIPT, "no-such-command-here"]);
    expect(result.status).toBe(1);
    expect(result.stdout).toMatch(
      /^\[check-lock\] no-such-command-here did not start \(.*not found.*\)\. Correct the executable path or its permissions and rerun check-lock\.\n$/,
    );
    expect(result.stdout).not.toContain("output above");
  });
});
