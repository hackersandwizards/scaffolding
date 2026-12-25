// A skeleton file of @hackersandwizards/scaffolding at the version package.json pins: check-structure
// --fix writes it, and the gate fails a copy that differs unless `skip.structure` is set.

// The lock is a port of its own on the loopback interface, derived from the lock's name: listening
// on it takes the lock, and the OS frees it when the holder's process ends, so no file records a
// holder and none is ever left behind. A waiter connects to the holder, which answers who it is, and
// at its release tells each waiter its place in the order they arrived. Two locks can fall on one
// port: the answer names its lock, and a waiter for another one finds its own lock unusable.

import { createHash } from "node:crypto";
import { connect, createServer, type Server, type Socket } from "node:net";

export interface Holder {
  pid: number;
  /** The command it runs, read by a waiter for the same one. */
  command: string[];
}

/** What one wait on a held lock ended with: the holder's answer, and whether it has let go since. */
export interface Held {
  holder: Holder;
  released: Promise<number>;
  close: () => void;
}

// Below the ephemeral ranges of Linux and macOS.
export const lockPort = (lock: string): number =>
  20_000 + (createHash("sha256").update(`check-lock:${lock}`).digest().readUInt16BE(0) % 10_000);

// A holder answers within its first tick; a port that gives no answer for this long is some other
// program's.
export const GREET_MS = 10_000;

const jsonLine = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
};

const readLines = (socket: Socket, read: (value: unknown) => void) => {
  let buffered = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => {
    const lines = (buffered + chunk).split("\n");
    buffered = lines.pop() ?? "";
    for (const line of lines) read(jsonLine(line));
  });
};

/** The lock, or undefined while another process holds its port. */
export function listenLock(lock: string, holder: Holder): Promise<LockServer | undefined> {
  const waiting = new Map<Socket, number>();
  const server = createServer((socket) => {
    socket.on("error", () => waiting.delete(socket));
    socket.on("close", () => waiting.delete(socket));
    readLines(socket, (value) => {
      const { arrived } = (value ?? {}) as { arrived?: number };
      if (typeof arrived === "number") waiting.set(socket, arrived);
    });
    socket.write(`${JSON.stringify({ ...holder, lock })}\n`);
  });
  return new Promise((done, fail) => {
    server.once("error", (error: NodeJS.ErrnoException) =>
      error.code === "EADDRINUSE" ? done(undefined) : fail(error),
    );
    server.listen(lockPort(lock), "127.0.0.1", () => done(new LockServer(server, waiting)));
  });
}

export class LockServer {
  private readonly server: Server;
  private readonly waiting: Map<Socket, number>;

  constructor(server: Server, waiting: Map<Socket, number>) {
    this.server = server;
    this.waiting = waiting;
  }

  /** Frees the port, then gives each waiter its place: the longest waiting one tries first. */
  async release(): Promise<void> {
    this.server.close();
    const order = [...this.waiting].sort(([, one], [, other]) => one - other);
    await Promise.all(
      order.map(
        ([socket], place) =>
          new Promise<void>((done) => socket.end(`${JSON.stringify({ place })}\n`, () => done())),
      ),
    );
  }
}

/** Asks the holder who it is. Undefined where the port closes without an answer, as it does when the
 * holder let go first; throws where the port stays silent or serves another lock. */
export function askHolder(lock: string, arrived: number): Promise<Held | undefined> {
  return new Promise((done, fail) => {
    const socket = connect(lockPort(lock), "127.0.0.1");
    let release: (place: number) => void = () => {};
    const released = new Promise<number>((go) => (release = go));
    let greeted = false;
    const silent = setTimeout(() => {
      socket.destroy();
      fail(new Error(`port ${lockPort(lock)} is held by a program that is no check-lock`));
    }, GREET_MS);
    socket.on("error", () => {});
    socket.on("close", () => {
      clearTimeout(silent);
      release(0);
      if (!greeted) done(undefined);
    });
    readLines(socket, (value) => {
      const answer = (value ?? {}) as Partial<Holder> & { place?: number; lock?: string };
      if (typeof answer.place === "number") return release(answer.place);
      if (typeof answer.pid !== "number" || !Array.isArray(answer.command)) return;
      greeted = true;
      clearTimeout(silent);
      if (answer.lock !== undefined && answer.lock !== lock) {
        socket.destroy();
        return fail(new Error(`port ${lockPort(lock)} serves another lock, ${answer.lock}`));
      }
      socket.write(`${JSON.stringify({ arrived })}\n`);
      done({
        holder: { pid: answer.pid, command: answer.command },
        released,
        close: () => socket.destroy(),
      });
    });
  });
}

export function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Alive, under another user.
    return (error as { code?: string }).code === "EPERM";
  }
}
