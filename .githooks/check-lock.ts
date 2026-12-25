#!/bin/sh
// 2>/dev/null; exec bun --no-env-file "$0" "$@"
// A skeleton file of @hackersandwizards/scaffolding at the version package.json pins: check-structure
// --fix writes it, and the gate fails a copy that differs unless `skip.structure` is set.

import { type ChildProcess, spawn } from "node:child_process";
import { constants } from "node:os";
import { resolve } from "node:path";
import {
  askHolder,
  GREET_MS,
  type Held,
  listenLock,
  lockPort,
  type LockServer,
  running,
} from "./check-lock-record.ts";

// Concurrent `bun run check` runs in one checkout corrupt each other: vitest workers spawn `bun`
// subprocesses whose module resolution reads files a parallel run is rewriting, and the spawned
// script dies part-way through its output. Serialising the runs removes the overlap. A broken lock
// falls through to running the checks, since it must never be the thing that stops work. A live
// holder past the wait fails instead: running beside it is the corruption this lock exists to stop.
// A consumer wraps its build in it too (`check-lock astro build`), since a build rewriting dist/
// while a gate step reads it fails that step. SCAFFOLDING_LOCKED names the lock the command's
// process tree holds, so a build the gate starts runs at once instead of waiting for its own gate,
// while one it starts in another checkout still takes that checkout's lock.
// The lock is held by a second check-lock in a process group of its own, which runs the command: a
// SIGKILL to the caller's group, a CI cancel or a harness timeout, leaves it holding the lock until
// the command has exited.

// `bun run` starts this from the repository root, for the gate and a wrapped build alike.
const LOCK = process.env.CHECK_LOCK || resolve("node_modules", ".check.lock");

// The longest one holder may keep a waiter waiting; the wait starts again whenever the lock passes
// on, so a queue of slow gates never runs it out, a hung holder does. Overridable so the test can
// prove the timeout without waiting it out.
const FULL_WAIT_MS = 15 * 60 * 1000;
// Empty is unset: Number("") is 0, which gives up at once.
const WAIT_MS = Number(process.env.CHECK_LOCK_WAIT_MS || FULL_WAIT_MS);
// NaN would never compare greater, and the wait would never end.
if (!Number.isFinite(WAIT_MS))
  throw new Error(
    "CHECK_LOCK_WAIT_MS is invalid, so check-lock cannot bound the wait for a lock. Set it to a finite number of milliseconds or unset it for the default.",
  );
// The whole run, the wait for the lock included, in seconds; unset or 0 is unbounded.
const RUN_S = Number(process.env.CHECK_LOCK_RUN_S || 0);
if (!Number.isFinite(RUN_S))
  throw new Error(
    "CHECK_LOCK_RUN_S is invalid, so check-lock cannot set the limit for the wait and command. Set it to a finite number of seconds or unset it to run without a limit.",
  );
// From a signal the command took alone, or the end of RUN_S, to the SIGKILL of its group.
const KILL_MS = 10_000;
const SPEAK_MS = 30_000;
const POLL_MS = 2_000;
// Between two waiters trying a freed lock, in the order they arrived.
const PLACE_MS = 100;

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

const command = process.argv.slice(2);
function lockWarning(phase: string, error: unknown, consequence: string): void {
  const detail = String(error).replace(/\s*\r?\n\s*/g, " ");
  console.warn(`[check-lock] ${phase} (${detail}); ${consequence}`);
}

// A skeleton file runs without the package beside it, so its help names where the rest stands.
const USAGE = "usage: check-lock <command> [args...]";
if (command[0] === "--help") {
  console.log(
    `${USAGE}\nRuns the command under the checkout's lock: docs/commands.md of @hackersandwizards/scaffolding.`,
  );
  process.exit(0);
}
if (command.length === 0) {
  console.error(
    "[check-lock] No command was supplied to run under the lock. Pass an executable and its arguments, or run check-lock --help for usage.",
  );
  console.error(USAGE);
  process.exit(2);
}

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"] as const;

// The first of the two processes: it starts the holder, passes every signal on and ends as it did.
const holderFor = process.env.CHECK_LOCK_HOLDER;
if (!holderFor && process.env.SCAFFOLDING_LOCKED !== LOCK) {
  const holder = spawn(process.execPath, ["--no-env-file", import.meta.path, ...command], {
    stdio: "inherit",
    env: { ...process.env, CHECK_LOCK_HOLDER: String(process.pid) },
    detached: true,
  });
  const forward = (signal: NodeJS.Signals) => holder.kill(signal);
  for (const signal of SIGNALS) process.on(signal, forward);
  const ended = await new Promise<[number | null, NodeJS.Signals | null]>((done) =>
    holder.on("exit", (status, signal) => done([status, signal])),
  );
  const [status, signal] = ended;
  // Dying by the signal tells the calling shell it was an interrupt, so a loop of builds stops.
  if (signal) {
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);
    await sleep(1_000);
  }
  process.exit(status ?? 1);
}
delete process.env.CHECK_LOCK_HOLDER;
const caller = Number(holderFor);

/** A wait shorter than the full one gives up on another command only. One held by this same command,
 * such as the two installs a session's start begins at once, is waited for in full, since that run
 * leaves this one little to do. */
function expired(held: Held, waited: number): boolean {
  const same = held.holder.command.join("\0") === command.join("\0");
  return waited >= Math.max(WAIT_MS, FULL_WAIT_MS) || (waited >= WAIT_MS && !same);
}

/** Speaks every SPEAK_MS, and ends the run where the wait is exhausted. */
function report(held: Held, waited: number, spokeAt: number): number {
  if (expired(held, waited)) {
    console.error(
      `[check-lock] pid ${held.holder.pid} still holds ${LOCK} after ${Math.round(waited / 1000)}s; not running "${command.join(" ")}" beside it. Retry once it finishes.`,
    );
    process.exit(1);
  }
  if (waited - spokeAt < SPEAK_MS) return spokeAt;
  console.warn(
    `[check-lock] waiting ${Math.round(waited / 1000)}s for pid ${held.holder.pid} to finish`,
  );
  return waited;
}

/** Waits out one holder for a poll at most; answers its place once the holder lets go. */
async function pollHolder(held: Held): Promise<number | undefined> {
  const stop = new AbortController();
  const tick = new Promise<undefined>((done) => {
    const timer = setTimeout(done, POLL_MS);
    stop.signal.addEventListener("abort", () => clearTimeout(timer));
  });
  const place = await Promise.race([held.released, tick]);
  stop.abort();
  return place;
}

async function waitForLock(): Promise<LockServer> {
  const arrived = Date.now();
  let started = arrived;
  let spokeAt = 0;
  let holderPid: number | undefined;
  let held: Held | undefined;
  let unanswered = arrived;
  for (;;) {
    // A caller that was killed wants its command no longer.
    if (!running(caller)) process.exit(1);
    if (!held) {
      const lock = await listenLock(LOCK, { pid: process.pid, command });
      if (lock) return lock;
      held = await askHolder(LOCK, arrived);
      if (!held) {
        // A freed port is taken within a few places, so one that keeps closing is no check-lock's.
        if (Date.now() - unanswered > GREET_MS)
          throw new Error(`port ${lockPort(LOCK)} is held by a program that is no check-lock`);
        await sleep(PLACE_MS);
        continue;
      }
    }
    if (held.holder.pid !== holderPid)
      [holderPid, started, spokeAt] = [held.holder.pid, Date.now(), 0];

    spokeAt = report(held, Date.now() - started, spokeAt);
    const place = await pollHolder(held);
    if (place !== undefined) {
      held.close();
      held = undefined;
      unanswered = Date.now();
      await sleep(place * PLACE_MS);
    }
  }
}

// One handler serves the wait and the run: while waiting a signal ends this process, and the OS
// takes its connection with it; while running it passes the signal to the command, and a second one
// kills it.
let child: ChildProcess | undefined = undefined;
const killGroup = (signal: NodeJS.Signals) => {
  const pid = child?.pid;
  if (!pid) return;
  try {
    process.kill(-pid, signal);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== "ESRCH" && code !== "EPERM") throw error;
  }
};
let received: NodeJS.Signals | undefined;
function onSignal(signal: NodeJS.Signals): void {
  if (!child) process.exit(128 + constants.signals[signal]);
  killGroup(received ? "SIGKILL" : signal);
  received ??= signal;
}
for (const signal of SIGNALS) process.on(signal, onSignal);
// Past RUN_S the run stops as on SIGTERM, and its command is killed KILL_MS later; it exits 124,
// as timeout(1) does, since no interrupt reached it. A signal that came first keeps its own course.
let timedOut = false;
function stop(): void {
  if (received) return;
  console.error(
    `[check-lock] "${command.join(" ")}" did not finish within ${RUN_S} s (CHECK_LOCK_RUN_S), so check-lock stopped the run. Increase CHECK_LOCK_RUN_S or unset it if the wait and command need more time.`,
  );
  if (!child) process.exit(124);
  timedOut = true;
  onSignal("SIGTERM");
  setTimeout(() => killGroup("SIGKILL"), KILL_MS);
}
// setTimeout runs a delay past 2^31 - 1 ms (about 24.8 days) at once.
const bound = RUN_S > 0 ? setTimeout(stop, Math.min(RUN_S * 1000, 2 ** 31 - 1)) : undefined;
let held: LockServer | undefined;
try {
  if (process.env.SCAFFOLDING_LOCKED !== LOCK) held = await waitForLock();
} catch (error) {
  lockWarning("lock unusable", error, `running "${command.join(" ")}" unserialised`);
}

// Passing the signal to the command alone was not enough: `sh -c 'cd catalog && astro build'` died
// and left the build running. So the command runs in its own process group (detached, which also
// gives up the terminal: opening /dev/tty fails), the handler signals that group, and after a
// signal the lock is released once the group is empty.
child = spawn(command[0], command.slice(1), {
  stdio: "inherit",
  env: { ...process.env, SCAFFOLDING_LOCKED: LOCK },
  detached: true,
});
const result = await new Promise<{
  status: number | null;
  signal: NodeJS.Signals | null;
  error?: Error;
}>((done) => {
  child.on("error", (error) => done({ status: null, signal: null, error }));
  child.on("exit", (status, signal) => done({ status, signal }));
});
clearTimeout(bound);
// A command killed by a signal sent to it alone, not to check-lock, left its steps running in its
// group while the lock was released; so the rest of the group gets the same signal. Only after a
// signal: a command that exits on its own may leave a process behind on purpose.
if (result.signal && !received) {
  killGroup(result.signal);
}
const stoppedAt = Date.now();
while (child.pid && (received || result.signal) && running(-child.pid)) {
  // After a signal the command took alone, nobody sends the second one that kills: KILL_MS do.
  if (!received && Date.now() - stoppedAt > KILL_MS) killGroup("SIGKILL");
  await sleep(100);
}
await held?.release();
if (result.error)
  console.log(
    `[check-lock] ${command.join(" ")} did not start (${result.error.message}). Correct the executable path or its permissions and rerun check-lock.`,
  );
else if (result.status !== 0) {
  const cause = result.signal ? `killed by ${result.signal}` : `exit ${result.status}`;
  console.log(
    `[check-lock] ${command.join(" ")} failed (${cause}). Its own output above says why.`,
  );
}
if (timedOut) process.exit(124);
if (received) {
  process.removeAllListeners(received);
  process.kill(process.pid, received);
}
// A signalled child reports a null status, and exiting 0 there would hide a killed gate.
process.exit(result.status ?? 1);
