import { createServer } from "node:net";
import { describe, expect, it } from "vitest";
import {
  askHolder,
  listenLock,
  lockPort,
  running,
} from "../template/.githooks/check-lock-record.ts";
import { defined } from "../lib/defined.js";
import { rejection } from "../lib/rejection.js";

const lockName = () => `check-lock-record-${process.pid}-${Math.random()}`;
const holder = { pid: process.pid, command: ["echo", "two words"] };

describe("the lock's port", () => {
  it("gives one name one port below the ephemeral ranges", () => {
    expect(lockPort("a")).toBe(lockPort("a"));
    expect(lockPort("a")).toBeGreaterThanOrEqual(20_000);
    expect(lockPort("a")).toBeLessThan(30_000);
  });

  it("is taken by one holder at a time, which says who it is", async () => {
    const lock = lockName();
    const first = defined(await listenLock(lock, holder), "the free lock");
    expect(await listenLock(lock, holder)).toBeUndefined();
    const held = defined(await askHolder(lock, 1), "the holder");
    expect(held.holder).toEqual(holder);
    held.close();
    await first.release();
    const next = defined(await listenLock(lock, holder), "the released lock");
    await next.release();
  });

  it("tells each waiter its place in the order they arrived", async () => {
    const lock = lockName();
    const server = defined(await listenLock(lock, holder), "the free lock");
    const late = defined(await askHolder(lock, 2), "the holder");
    const early = defined(await askHolder(lock, 1), "the holder");
    // The arrivals are on their way until the holder has read them.
    await new Promise((go) => setTimeout(go, 100));
    await server.release();
    expect([await early.released, await late.released]).toEqual([0, 1]);
  });

  it("answers undefined where nobody holds it", async () => {
    expect(await askHolder(lockName(), 1)).toBeUndefined();
  });

  it("refuses a holder of another lock on the same port", async () => {
    const lock = lockName();
    let other = lockName();
    while (lockPort(other) !== lockPort(lock)) other = lockName();
    const server = defined(await listenLock(other, holder), "the free lock");
    expect(await rejection(askHolder(lock, 1))).toBe(
      `Error: port ${lockPort(lock)} serves another lock, ${other}`,
    );
    await server.release();
  });

  it("answers undefined where the port closes without a greeting", async () => {
    const lock = lockName();
    const stranger = createServer((socket) => socket.end()).listen(lockPort(lock), "127.0.0.1");
    try {
      expect(await askHolder(lock, 1)).toBeUndefined();
    } finally {
      stranger.close();
    }
  });
});

it("reads a live process as running and a gone one as not", () => {
  expect(running(process.pid)).toBe(true);
  expect(running(999_999_999)).toBe(false);
});
